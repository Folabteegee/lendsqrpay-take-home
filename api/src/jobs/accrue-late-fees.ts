import type { Knex } from 'knex';
import { db } from '../db/knex';
import { inTransaction } from '../db/transaction';
import { mapConcurrently } from '../lib/concurrency';
import { clock } from '../lib/clock';
import { businessDate } from '../lib/dates';
import { logger } from '../lib/logger';
import { lockCurrentLoan } from '../modules/loans/loan.repository';
import type { LoanRow } from '../modules/loans/loan.types';
import { nextDueDate, statusOn } from '../modules/loans/schedule';

const CONCURRENCY = 6;

/** Brings late fees up to date as of the clock. Running it again changes nothing until the next Lagos day. */
export async function accrueLateFees(knex: Knex = db): Promise<number> {
  const today = businessDate();
  const loans = await knex<LoanRow>('loans')
    .where((late) =>
      late
        .whereNot('status', 'closed')
        .where('next_due_date', '<', today)
        .where((day) => day.whereNull('late_fees_accrued_on').orWhere('late_fees_accrued_on', '<', today)),
    )
    // The previous version moves on from, or closes, a loan whose late fees are unpaid. Put those back in arrears.
    .orWhere((skipped) =>
      skipped
        .whereRaw('late_fees > late_fees_paid')
        .where((state) => state.where('status', 'closed').orWhere('next_due_date', '>=', today).orWhereNull('next_due_date')),
    )
    .select('id');

  await mapConcurrently(loans, CONCURRENCY, ({ id }) => refreshLoan(knex, id));
  if (loans.length > 0) {
    logger.info({ loans: loans.length, today }, 'late fees brought up to date');
  }
  return loans.length;
}

async function refreshLoan(knex: Knex, id: number): Promise<void> {
  await inTransaction(async (trx) => {
    const now = clock.now();
    const loan = await lockCurrentLoan(trx, { id }, now);
    if (!loan) {
      return;
    }
    const status = statusOn(loan.schedule, businessDate(now));
    if (status === loan.status) {
      await trx('loans').where({ id }).update({ next_due_date: nextDueDate(loan.schedule) });
      return;
    }

    const reopening = loan.status === 'closed';
    const newer = reopening
      ? await trx<LoanRow>('loans').where({ user_id: loan.user_id }).whereNot('status', 'closed').whereNot({ id }).first('id')
      : undefined;
    await trx('loans')
      .where({ id })
      .update({
        status,
        next_due_date: nextDueDate(loan.schedule),
        closed_at: status === 'closed' ? (loan.closed_at ?? now) : null,
        // The borrower may have taken a new loan meanwhile. Flagged like the LP-108 pairs, both can stay open.
        ...(newer ? { duplicate_of_loan_id: newer.id } : {}),
      });
  }, knex);
}
