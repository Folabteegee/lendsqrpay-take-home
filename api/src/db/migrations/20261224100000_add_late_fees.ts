import type { Knex } from 'knex';

// Expand. Every column has a default and nothing existing changes, so the previous version keeps reading and writing.
export async function up(knex: Knex): Promise<void> {
  await knex.raw(`ALTER TABLE loans
    ADD COLUMN late_fees DECIMAL(18,2) NOT NULL DEFAULT 0,
    ADD COLUMN late_fees_paid DECIMAL(18,2) NOT NULL DEFAULT 0,
    ADD COLUMN late_fees_accrued_on DATE NULL`);
  await knex.raw('ALTER TABLE repayments ADD COLUMN late_fee_amount DECIMAL(18,2) NOT NULL DEFAULT 0');

  await knex.schema.createTable('late_fee_accruals', (table) => {
    table.bigIncrements('id').unsigned().primary();
    table.bigInteger('loan_id').unsigned().notNullable().references('id').inTable('loans');
    table.tinyint('instalment_number').unsigned().notNullable();
    table.date('accrual_date').notNullable();
    table.string('rule', 30).notNullable();
    table.decimal('rate', 6, 4).notNullable();
    table.decimal('unpaid_principal', 18, 2).notNullable();
    table.decimal('fee', 18, 2).notNullable();
    table.decimal('accrued_total', 18, 2).notNullable();
    table.decimal('cap', 18, 2).notNullable();
    table.timestamp('created_at', { precision: 3 }).notNullable();
    table.unique(['loan_id', 'instalment_number', 'accrual_date'], { indexName: 'uq_late_fee_day' });
  });
}

export async function down(knex: Knex): Promise<void> {
  await knex.schema.dropTable('late_fee_accruals');
  await knex.raw('ALTER TABLE repayments DROP COLUMN late_fee_amount');
  await knex.raw('ALTER TABLE loans DROP COLUMN late_fees, DROP COLUMN late_fees_paid, DROP COLUMN late_fees_accrued_on');
}
