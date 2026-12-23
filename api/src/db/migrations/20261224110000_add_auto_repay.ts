import type { Knex } from 'knex';

// Expand only: defaults keep Auto-repay off for every loan, and the previous version ignores all of this.
export async function up(knex: Knex): Promise<void> {
  await knex.raw(`ALTER TABLE loans
    ADD COLUMN auto_repay_enabled TINYINT(1) NOT NULL DEFAULT 0,
    ADD COLUMN auto_repay_next_attempt_at TIMESTAMP(3) NULL`);
  await knex.raw('ALTER TABLE loans ADD INDEX idx_loans_auto_repay_due (auto_repay_next_attempt_at), ALGORITHM=INPLACE, LOCK=NONE');
  await knex.raw("ALTER TABLE repayments MODIFY source ENUM('manual', 'auto_collect', 'auto_repay') NOT NULL DEFAULT 'manual'");

  await knex.schema.createTable('auto_repay_attempts', (table) => {
    table.bigIncrements('id').unsigned().primary();
    table.bigInteger('loan_id').unsigned().notNullable().references('id').inTable('loans');
    table.timestamp('scheduled_at', { precision: 3 }).notNullable();
    table.timestamp('attempted_at', { precision: 3 }).notNullable();
    table.decimal('amount_attempted', 18, 2).notNullable();
    table.decimal('amount_collected', 18, 2).notNullable();
    table.enum('result', ['collected', 'partial', 'nothing_collected', 'failed']).notNullable();
    table.string('reason', 60).nullable();
    table.string('repayment_reference', 50).nullable();
    table.unique(['loan_id', 'scheduled_at'], { indexName: 'uq_auto_repay_slot' });
  });

  await knex.schema.createTable('notifications', (table) => {
    table.bigIncrements('id').unsigned().primary();
    table.bigInteger('user_id').unsigned().notNullable().references('id').inTable('users');
    table.string('type', 40).notNullable();
    table.string('title', 120).notNullable();
    table.string('body', 300).notNullable();
    table.json('data').notNullable();
    table.timestamp('created_at', { precision: 3 }).notNullable();
    table.index(['user_id', 'id'], 'idx_notifications_user');
  });
}

export async function down(knex: Knex): Promise<void> {
  await knex.schema.dropTable('notifications');
  await knex.schema.dropTable('auto_repay_attempts');
  await knex.raw('ALTER TABLE loans DROP INDEX idx_loans_auto_repay_due, DROP COLUMN auto_repay_next_attempt_at, DROP COLUMN auto_repay_enabled');
}
