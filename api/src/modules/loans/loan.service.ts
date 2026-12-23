import { config } from '../../config';
import { db } from '../../db/knex';
import { inTransaction } from '../../db/transaction';
import { checkKarma } from '../../integrations/adjutor/karma.client';
import { BusinessRuleError, ConflictError, ForbiddenError, NotFoundError } from '../../lib/errors';
import { generateReference } from '../../lib/ids';
import { roundMoney } from '../../lib/money';
import type { AuthenticatedUser } from '../auth/auth.types';
import { presentAutoRepay } from '../auto-repay/auto-repay.service';
import { insertLedgerEntries } from '../wallets/ledger.repository';
import { creditWallet, lockWalletById } from '../wallets/wallet.repository';
import type { ApplyForLoanInput } from './loan.schemas';
import { presentLoanDetail, presentLoanSummary } from './loan.presenter';
import type { LoanRow } from './loan.types';
import { buildLoanTerms, nextDueDate } from './schedule';
import { clock } from '../../lib/clock';

export async function listLoans(user: AuthenticatedUser) {
  const loans = await db<LoanRow>('loans').where('user_id', user.id).orderBy('created_at', 'desc');
  const now = clock.now();
  return loans.map((loan) => presentLoanSummary(loan, now));
}

export async function getLoan(user: AuthenticatedUser, loanId: number) {
  const loan = await db<LoanRow>('loans').where({ id: loanId, user_id: user.id }).first();
  if (!loan) {
    throw new NotFoundError('Loan');
  }
  const now = clock.now();
  return { ...presentLoanDetail(loan, now), ...presentAutoRepay(loan, now) };
}

export async function applyForLoan(user: AuthenticatedUser, input: ApplyForLoanInput) {
  const borrower = await db('users').where({ id: user.id }).first<{ email: string; phone: string } | undefined>('email', 'phone');
  if (!borrower) {
    throw new NotFoundError('User');
  }
  const checks = await Promise.all([checkKarma(borrower.email), checkKarma(borrower.phone)]);
  if (checks.some((karma) => karma.blacklisted)) {
    throw new ForbiddenError('We are unable to offer you a loan at this time');
  }

  const loanId = await inTransaction(async (trx) => {
    // Locking the wallet first makes applications from one borrower queue up. The check below then runs on a snapshot
    // taken after the lock, so it sees a loan that a simultaneous application has just created.
    const wallet = await lockWalletById(user.walletId, trx);

    const openLoan = await trx<LoanRow>('loans')
      .where('user_id', user.id)
      .where((owing) => owing.whereNot('status', 'closed').orWhereRaw('late_fees > late_fees_paid'))
      .first('id');
    if (openLoan) {
      throw new ConflictError('ACTIVE_LOAN_EXISTS', 'You already have a loan that is not fully repaid');
    }

    if (!wallet || wallet.status !== 'active') {
      throw new BusinessRuleError('WALLET_UNAVAILABLE', 'Your wallet cannot receive a disbursement right now');
    }

    const disbursedAt = clock.now();
    const terms = buildLoanTerms({
      principal: input.principal,
      tenureMonths: input.tenureMonths,
      monthlyInterestRate: config.loans.monthlyInterestRate,
      startDate: disbursedAt,
    });
    const reference = generateReference('LN');

    const [id] = await trx('loans').insert({
      reference,
      user_id: user.id,
      wallet_id: wallet.id,
      principal: terms.principal,
      interest_rate: terms.interestRate,
      interest: terms.interest,
      total_repayable: terms.totalRepayable,
      tenure_months: input.tenureMonths,
      status: 'active',
      schedule: JSON.stringify(terms.schedule),
      next_due_date: nextDueDate(terms.schedule),
      disbursed_at: disbursedAt,
      created_at: disbursedAt,
    });

    await creditWallet(wallet.id, roundMoney(terms.principal), trx);
    await insertLedgerEntries(
      [
        {
          wallet_id: wallet.id,
          direction: 'credit',
          amount: roundMoney(terms.principal),
          category: 'loan_disbursement',
          reference,
          narration: `Loan ${reference} disbursement`,
        },
      ],
      trx,
    );

    return Number(id);
  }).catch((error: { code?: string; sqlMessage?: string }) => {
    // Only reachable while the previous version, which does not take the wallet lock first, is still being drained.
    if (error.code === 'ER_DUP_ENTRY' && error.sqlMessage?.includes('uq_loans_one_open_per_user')) {
      throw new ConflictError('ACTIVE_LOAN_EXISTS', 'You already have a loan that is not fully repaid');
    }
    throw error;
  });

  return getLoan(user, loanId);
}
