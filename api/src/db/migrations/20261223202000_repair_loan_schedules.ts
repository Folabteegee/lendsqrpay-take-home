import type { Knex } from 'knex';
import { repairSchedules } from '../../modules/loans/repair-schedules';

// Each loan is repaired in its own short transaction, so repayments are never blocked for longer than one row update.
export const config = { transaction: false };

export async function up(knex: Knex): Promise<void> {
  await repairSchedules(knex);
}

export async function down(): Promise<void> {}
