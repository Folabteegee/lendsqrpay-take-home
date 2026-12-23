import type { Knex } from 'knex';
import { inTransaction } from '../../db/transaction';
import { clock } from '../../lib/clock';
import { businessDate } from '../../lib/dates';
import { BusinessRuleError, NotFoundError } from '../../lib/errors';
import { generateReference } from '../../lib/ids';
import { roundMoney } from '../../lib/money';
import type { AuthenticatedUser } from '../auth/auth.types';
import { presentAutoRepay } from '../auto-repay/auto-repay.service';
import { rescheduleAfterPayment } from '../auto-repay/attempt-times';
import type { CurrentLoan } from '../loans/late-fees';
import { outstandingOn, presentLoanDetail } from '../loans/loan.presenter';
import { lockCurrentLoan } from '../loans/loan.repository';
import type { RepaymentInput } from '../loans/loan.schemas';
import type { Instalment, LoanRow } from '../loans/loan.types';
import { allocateRepayment, nextDueDate, statusOn } from '../loans/schedule';
import { insertLedgerEntries } from '../wallets/ledger.repository';
import { lockWalletById, setWalletBalance, type WalletRow } from '../wallets/wallet.repository';

export type RepaymentSource = 'manual' | 'auto_collect' | 'auto_repay';

const narrations: Record<RepaymentSource, string> = {
  manual: 'Repayment for loan',
  auto_collect: 'Auto-collection for loan',
  auto_repay: 'Auto-repay for loan',
};

/** Moves money from the wallet to the loan. The caller holds both row locks and has checked the amount against both. */
export async function settleLoan(
  trx: Knex.Transaction,
  loan: CurrentLoan['loan'],
  wallet: WalletRow,
  amount: number,
  source: RepaymentSource,
  paidAt: Date = clock.now(),
): Promise<{ reference: string; schedule: Instalment[] }> {
  const { schedule, allocated, lateFees } = allocateRepayment(loan.schedule, amount, paidAt);
  if (allocated !== amount) {
    throw new Error(`Repayment of ${amount} does not fit loan ${loan.id}: only ${allocated} is owed`);
  }
  const reference = generateReference('RPY');

  await setWalletBalance(wallet.id, roundMoney(wallet.balance - amount), trx);
  await insertLedgerEntries(
    [
      {
        wallet_id: wallet.id,
        direction: 'debit',
        amount,
        category: 'loan_repayment',
        reference,
        narration: `${narrations[source]} ${loan.reference}`,
      },
    ],
    trx,
  );
  await trx('repayments').insert({
    reference,
    loan_id: loan.id,
    wallet_id: wallet.id,
    amount,
    late_fee_amount: lateFees,
    source,
    created_at: paidAt,
  });

  const status = statusOn(schedule, businessDate(paidAt));
  await trx('loans')
    .where({ id: loan.id })
    .update({
      schedule: JSON.stringify(schedule),
      amount_paid: roundMoney(loan.amount_paid + amount - lateFees),
      late_fees_paid: roundMoney(loan.late_fees_paid + lateFees),
      next_due_date: nextDueDate(schedule),
      status,
      closed_at: status === 'closed' ? paidAt : null,
      auto_repay_next_attempt_at: rescheduleAfterPayment(loan, schedule, paidAt),
    });

  return { reference, schedule };
}

export async function repayLoan(user: AuthenticatedUser, loanId: number, input: RepaymentInput) {
  return inTransaction(async (trx) => {
    const loan = await lockCurrentLoan(trx, { id: loanId, user_id: user.id });
    if (!loan) {
      throw new NotFoundError('Loan');
    }
    const outstanding = outstandingOn(loan);
    if (loan.status === 'closed' && outstanding <= 0) {
      throw new BusinessRuleError('LOAN_CLOSED', 'This loan is already fully repaid');
    }
    if (input.amount > outstanding) {
      throw new BusinessRuleError('OVERPAYMENT', `You only owe NGN ${outstanding.toFixed(2)} on this loan`);
    }

    const wallet = await lockWalletById(loan.wallet_id, trx);
    if (!wallet) {
      throw new NotFoundError('Wallet');
    }
    if (wallet.balance < input.amount) {
      throw new BusinessRuleError('INSUFFICIENT_FUNDS', 'Your wallet balance is too low for this repayment');
    }

    const { reference } = await settleLoan(trx, loan, wallet, input.amount, 'manual');
    const updated = await trx<LoanRow>('loans').where({ id: loan.id }).first();
    return { reference, amount: input.amount, loan: { ...presentLoanDetail(updated as LoanRow), ...presentAutoRepay(updated as LoanRow) } };
  });
}
