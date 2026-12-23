import type { Knex } from 'knex';
import { readSchedule } from './loan.presenter';
import type { LoanRow } from './loan.types';
import { nextDueDate } from './schedule';

const BATCH = 500;

/** Stores the repaired schedule of every loan whose instalments do not add up. Safe to run again at any time. */
export async function repairSchedules(knex: Knex): Promise<number> {
  let repaired = 0;
  for (let after = 0; ; ) {
    const loans = await knex<LoanRow>('loans').where('id', '>', after).orderBy('id').limit(BATCH);
    const last = loans.at(-1);
    if (!last) {
      return repaired;
    }
    after = last.id;

    for (const { id } of loans.filter(needsRepair)) {
      repaired += await knex.transaction(async (trx) => {
        const loan = await trx<LoanRow>('loans').where({ id }).forUpdate().first(); // a repayment may have landed since
        if (!loan || !needsRepair(loan)) {
          return 0;
        }
        const schedule = readSchedule(loan);
        await trx('loans')
          .where({ id })
          .update({
            schedule: JSON.stringify(schedule),
            next_due_date: loan.status === 'closed' ? null : nextDueDate(schedule),
            updated_at: loan.updated_at,
          });
        return 1;
      });
    }
  }
}

function needsRepair(loan: LoanRow): boolean {
  const stored = typeof loan.schedule === 'string' ? JSON.parse(loan.schedule) : loan.schedule;
  return readSchedule({ ...loan, schedule: stored }) !== stored;
}
