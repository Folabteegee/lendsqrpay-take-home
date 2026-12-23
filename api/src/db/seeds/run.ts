import bcrypt from 'bcryptjs';
import type { Knex } from 'knex';
import { accrueLateFees } from '../../jobs/accrue-late-fees';
import { logger } from '../../lib/logger';
import { db } from '../knex';
import { buildDataset } from './dataset';

const SEED_PASSWORD = 'Password123!';
const BATCH_SIZE = 1_000;
const TABLES = [
  'notifications',
  'auto_repay_attempts',
  'late_fee_accruals',
  'idempotency_keys',
  'funding_events',
  'repayments',
  'transfers',
  'ledger_entries',
  'loans',
  'wallets',
  'users',
] as const;

async function insertInBatches(trx: Knex.Transaction, table: string, rows: object[]): Promise<void> {
  for (let start = 0; start < rows.length; start += BATCH_SIZE) {
    await trx(table).insert(rows.slice(start, start + BATCH_SIZE));
  }
  logger.info({ table, rows: rows.length }, 'seeded');
}

async function main(): Promise<void> {
  // For demo hosts: fill a new database, never touch one that is in use.
  if (process.argv.includes('--if-empty') && (await db('users').first('id'))) {
    logger.info('database already has users, not seeding');
    return;
  }
  const startedAt = Date.now();
  const dataset = buildDataset(new Date());
  const passwordHash = await bcrypt.hash(SEED_PASSWORD, 10);

  await db.transaction(async (trx) => {
    await trx.raw('SET FOREIGN_KEY_CHECKS = 0');
    for (const table of TABLES) {
      await trx.raw('DELETE FROM ??', [table]);
      await trx.raw('ALTER TABLE ?? AUTO_INCREMENT = 1', [table]);
    }

    await insertInBatches(
      trx,
      'users',
      dataset.users.map((user) => ({ ...user, password_hash: passwordHash, updated_at: user.created_at })),
    );
    await insertInBatches(
      trx,
      'wallets',
      dataset.wallets.map((wallet) => ({ ...wallet, updated_at: wallet.created_at })),
    );
    // The dataset holds the LP-108 pairs. They are flagged here the way the migration flags them in production.
    const firstOpenLoan = new Map<number, number>();
    await insertInBatches(
      trx,
      'loans',
      dataset.loans.map((loan) => {
        const earlier = firstOpenLoan.get(loan.user_id);
        if (loan.status !== 'closed' && earlier === undefined) {
          firstOpenLoan.set(loan.user_id, loan.id);
        }
        return {
          ...loan,
          duplicate_of_loan_id: loan.status !== 'closed' ? (earlier ?? null) : null,
          updated_at: loan.closed_at ?? loan.created_at,
        };
      }),
    );
    await insertInBatches(trx, 'repayments', dataset.repayments);
    await insertInBatches(trx, 'transfers', dataset.transfers);
    await insertInBatches(trx, 'idempotency_keys', dataset.idempotencyKeys);
    await insertInBatches(trx, 'funding_events', dataset.fundingEvents);
    await insertInBatches(trx, 'ledger_entries', dataset.ledger);
    await trx.raw('SET FOREIGN_KEY_CHECKS = 1');
  });

  await accrueLateFees();

  logger.info(
    {
      users: dataset.users.length,
      ledgerRows: dataset.ledger.length,
      loans: dataset.loans.length,
      overdue: dataset.loans.filter((loan) => loan.status === 'overdue').length,
      seconds: Math.round((Date.now() - startedAt) / 1000),
      login: { email: 'demo@lendsqrpay.test', password: SEED_PASSWORD },
    },
    'seed complete',
  );
}

main()
  .catch((error) => {
    logger.error({ err: error }, 'seed failed');
    process.exitCode = 1;
  })
  .finally(() => db.destroy());
