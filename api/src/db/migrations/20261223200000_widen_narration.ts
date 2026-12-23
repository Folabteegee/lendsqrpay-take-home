import type { Knex } from 'knex';

// The API accepts notes of up to 200 characters but the columns held 140, so longer notes failed the ledger insert.
// 140 -> 200 utf8mb4 characters keeps the 2-byte length prefix, so InnoDB only changes metadata. INPLACE makes MySQL
// refuse the statement, rather than copy 50 million rows, if that ever stops being true.
export async function up(knex: Knex): Promise<void> {
  await knex.raw('ALTER TABLE ledger_entries MODIFY narration VARCHAR(200) NULL, ALGORITHM=INPLACE, LOCK=NONE');
  await knex.raw('ALTER TABLE transfers MODIFY narration VARCHAR(200) NULL, ALGORITHM=INPLACE, LOCK=NONE');
}

// Shrinking would truncate notes written since, so the wider column stays.
export async function down(): Promise<void> {}
