import type { Knex } from 'knex';
import { accrueLateFees } from '../../jobs/accrue-late-fees';
import { repairSchedules } from '../../modules/loans/repair-schedules';

/**
 * Contract. Run only when no instance of the previous version is left: it still writes schedules that do not add up and
 * closes loans that owe late fees. This sweeps up the last of both, then has the database rule the second one out.
 */
export const config = { transaction: false };

export async function up(knex: Knex): Promise<void> {
  await repairSchedules(knex);
  await accrueLateFees(knex);
  await knex.raw(`ALTER TABLE loans
    ADD CONSTRAINT chk_loans_closed_without_late_fees CHECK (status <> 'closed' OR late_fees = late_fees_paid)`);
}

export async function down(knex: Knex): Promise<void> {
  await knex.raw('ALTER TABLE loans DROP CONSTRAINT chk_loans_closed_without_late_fees');
}
