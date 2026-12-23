import { inTransaction } from '../../db/transaction';
import { clock } from '../../lib/clock';
import { isPastDue } from '../../lib/dates';
import { logger } from '../../lib/logger';
import { roundMoney } from '../../lib/money';
import { readSchedule } from '../loans/loan.presenter';
import type { LoanRow } from '../loans/loan.types';
import { settleLoan } from '../repayments/repayment.service';
import { insertLedgerEntries } from '../wallets/ledger.repository';
import { creditWallet, findWalletByAccountNumber, lockWalletById } from '../wallets/wallet.repository';
import type { FundingWebhookPayload } from './funding.schemas';

const PROVIDER = 'collections';

export type FundingOutcome = 'credited' | 'credited_and_collected' | 'duplicate' | 'unknown_account';

export async function processFundingEvent(payload: FundingWebhookPayload): Promise<FundingOutcome> {
  const { data } = payload;

  return inTransaction(async (trx) => {
    const wallet = await findWalletByAccountNumber(data.accountNumber, trx);
    if (!wallet) {
      logger.warn({ reference: data.reference }, 'funding event for unknown account');
      return 'unknown_account';
    }

    // Same order as a manual repayment: loan, then wallet. Both locks come before the insert below, because its foreign
    // key takes a shared lock on the wallet row, which is what used to deadlock with repayments.
    const [candidate] = await trx<LoanRow>('loans')
      .where({ wallet_id: wallet.id, status: 'overdue' })
      .orderBy('next_due_date', 'asc')
      .limit(1)
      .select('id');
    const overdueLoan = candidate ? await trx<LoanRow>('loans').where({ id: candidate.id }).forUpdate().first() : undefined;
    await lockWalletById(wallet.id, trx);

    const inserted = await trx('funding_events')
      .insert({
        provider: PROVIDER,
        provider_reference: data.reference,
        wallet_id: wallet.id,
        amount: data.amount,
        payload: JSON.stringify(payload),
        received_at: clock.now(),
      })
      .onConflict(['provider', 'provider_reference'])
      .ignore();

    if (!inserted[0]) {
      return 'duplicate';
    }

    await creditWallet(wallet.id, data.amount, trx);
    await insertLedgerEntries(
      [
        {
          wallet_id: wallet.id,
          direction: 'credit',
          amount: data.amount,
          category: 'funding',
          reference: data.reference,
          narration: data.sender?.name ? `Funding from ${data.sender.name}` : 'Wallet funding',
        },
      ],
      trx,
    );

    if (!overdueLoan) {
      return 'credited';
    }

    const funded = await lockWalletById(wallet.id, trx);
    const arrears = roundMoney(
      readSchedule(overdueLoan)
        .filter((instalment) => instalment.status !== 'paid' && isPastDue(instalment.dueDate))
        .reduce((total, instalment) => total + (instalment.amount - instalment.amountPaid), 0),
    );
    const collectable = roundMoney(Math.min(funded?.balance ?? 0, arrears));
    if (!funded || collectable <= 0) {
      return 'credited';
    }

    await settleLoan(trx, overdueLoan, funded, collectable, 'auto_collect');
    logger.info({ loanId: overdueLoan.id, amount: collectable }, 'arrears collected from funding');
    return 'credited_and_collected';
  });
}
