import type { Knex } from 'knex';

// LOCK=NONE makes MySQL refuse rather than block writes while it reads about 50 million rows.
export async function up(knex: Knex): Promise<void> {
  await knex.raw(
    'ALTER TABLE ledger_entries ADD INDEX idx_ledger_wallet_created (wallet_id, created_at, id), ALGORITHM=INPLACE, LOCK=NONE',
  );
}

export async function down(knex: Knex): Promise<void> {
  await knex.raw('ALTER TABLE ledger_entries DROP INDEX idx_ledger_wallet_created');
}
