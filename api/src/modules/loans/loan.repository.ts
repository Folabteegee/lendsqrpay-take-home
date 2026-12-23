import type { Knex } from 'knex';
import { clock } from '../../lib/clock';
import { normaliseDate } from '../../lib/dates';
import { bringUpToDate, type CurrentLoan } from './late-fees';
import type { LoanRow } from './loan.types';

/** Locks a loan and stores any late fees it has picked up, so whatever happens next works from the true amount owed. */
export async function lockCurrentLoan(
  trx: Knex.Transaction,
  where: { id: number; user_id?: number },
  at?: Date,
  { skipLocked = false } = {},
): Promise<CurrentLoan['loan'] | undefined> {
  const query = trx<LoanRow>('loans').where(where).forUpdate();
  const row = await (skipLocked ? query.skipLocked() : query).first();
  if (!row) {
    return undefined;
  }

  const now = at ?? clock.now(); // read after waiting for the lock: midnight may have passed meanwhile
  const { loan, accruals } = bringUpToDate(row, now);
  if (accruals.length > 0) {
    // Charging twice is prevented by late_fees_accrued_on, read under the row lock above. Merging keeps one audit row a day.
    await trx('late_fee_accruals')
      .insert(accruals.map((accrual) => ({ ...accrual, loan_id: loan.id, created_at: now })))
      .onConflict(['loan_id', 'instalment_number', 'accrual_date'])
      .merge();
  }
  if (loan.late_fees_accrued_on !== normaliseDate(row.late_fees_accrued_on)) {
    await trx('loans')
      .where({ id: loan.id })
      .update({
        schedule: JSON.stringify(loan.schedule),
        late_fees: loan.late_fees,
        late_fees_accrued_on: loan.late_fees_accrued_on,
      });
  }
  return loan;
}
