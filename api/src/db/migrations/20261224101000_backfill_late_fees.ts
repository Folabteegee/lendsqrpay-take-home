import type { Knex } from 'knex';
import { accrueLateFees } from '../../jobs/accrue-late-fees';

// Migrate. The backfill is the first run of the daily job: a loan with no accrual date is charged from its due dates.
// One short transaction per loan, and it can be stopped and started again at any point.
export const config = { transaction: false };

export async function up(knex: Knex): Promise<void> {
  await accrueLateFees(knex);
}

export async function down(): Promise<void> {}
