import type { Knex } from 'knex';

export const config = { transaction: false };

const FLAG_DUPLICATES = `
  UPDATE loans l
  JOIN (
    SELECT user_id, MIN(id) AS keep_id FROM loans
    WHERE status <> 'closed' AND duplicate_of_loan_id IS NULL
    GROUP BY user_id HAVING COUNT(*) > 1
  ) d ON d.user_id = l.user_id
  SET l.duplicate_of_loan_id = d.keep_id, l.updated_at = l.updated_at
  WHERE l.status <> 'closed' AND l.id <> d.keep_id`;

/**
 * Lets the database refuse a second open loan. Borrowers who already have two keep both: the later one is flagged and
 * left out of the constraint, because closing or merging a disbursed loan is a decision for Risk, not for a migration.
 */
export async function up(knex: Knex): Promise<void> {
  if (!(await knex.schema.hasColumn('loans', 'duplicate_of_loan_id'))) {
    await knex.raw('ALTER TABLE loans ADD COLUMN duplicate_of_loan_id BIGINT UNSIGNED NULL');
  }
  if (!(await knex.schema.hasColumn('loans', 'open_loan_user_id'))) {
    await knex.raw(`ALTER TABLE loans ADD COLUMN open_loan_user_id BIGINT UNSIGNED
      GENERATED ALWAYS AS (IF(status <> 'closed' AND duplicate_of_loan_id IS NULL, user_id, NULL)) VIRTUAL`);
  }

  // The previous version is still lending, so a new duplicate can appear between the two statements. Flag and retry.
  for (let attempt = 1; ; attempt += 1) {
    await knex.raw(FLAG_DUPLICATES);
    try {
      await knex.raw('ALTER TABLE loans ADD UNIQUE INDEX uq_loans_one_open_per_user (open_loan_user_id)');
      return;
    } catch (error) {
      if ((error as { code?: string }).code !== 'ER_DUP_ENTRY' || attempt === 5) {
        throw error;
      }
    }
  }
}

export async function down(knex: Knex): Promise<void> {
  await knex.raw('ALTER TABLE loans DROP INDEX uq_loans_one_open_per_user, DROP COLUMN open_loan_user_id');
  await knex.raw('ALTER TABLE loans DROP COLUMN duplicate_of_loan_id');
}
