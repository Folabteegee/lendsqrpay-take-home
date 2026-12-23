/**
 * Measures the 08:00 run: seeds due instalments, starts real worker processes just before 08:00 Lagos and times them.
 *
 *   DB_NAME=lendsqrpay_load npx tsx scripts/measure-auto-repay.ts [--loans 20000] [--workers 2] [--kill]
 *
 * --kill ends one worker without warning part way through and starts a replacement. The database is emptied first, so
 * its name must end in _load.
 */
import { spawn, type ChildProcess } from 'node:child_process';
import path from 'node:path';
import { config } from '../src/config';
import { db } from '../src/db/knex';
import { buildLoanTerms } from '../src/modules/loans/schedule';

const option = (name: string, fallback: number) => {
  const index = process.argv.indexOf(`--${name}`);
  return index === -1 ? fallback : Number(process.argv[index + 1]);
};
const LOANS = option('loans', 20_000);
const WORKERS = option('workers', 2);
const KILL = process.argv.includes('--kill');
const EIGHT = new Date('2026-01-15T07:00:00Z'); // 08:00 in Lagos on the first due date
const API_DIR = path.resolve(__dirname, '..');
const TABLES = ['notifications', 'auto_repay_attempts', 'late_fee_accruals', 'repayments', 'ledger_entries', 'loans', 'wallets', 'users'];

async function seed(): Promise<void> {
  const terms = buildLoanTerms({ principal: 60_000, tenureMonths: 3, monthlyInterestRate: 0.05, startDate: new Date('2025-12-15T09:00:00Z') });
  const schedule = JSON.stringify(terms.schedule);
  await db.transaction(async (trx) => {
    await trx.raw('SET FOREIGN_KEY_CHECKS = 0');
    for (const table of TABLES) await trx(table).delete();
    for (let start = 1; start <= LOANS; start += 1_000) {
      const ids = Array.from({ length: Math.min(1_000, LOANS - start + 1) }, (_, i) => start + i);
      // 23,000 is due. Of every 10 borrowers 7 can pay it all, 2 can pay part and 1 has nothing.
      const balance = (id: number) => (id % 10 < 7 ? 50_000 : id % 10 < 9 ? 5_000 : 0);
      await trx('users').insert(ids.map((id) => ({ id, first_name: 'Load', last_name: `${id}`, email: `load${id}@example.ng`, phone: `070${String(id).padStart(8, '0')}`, password_hash: '-' })));
      await trx('wallets').insert(ids.map((id) => ({ id, user_id: id, account_number: `97${String(id).padStart(8, '0')}`, balance: balance(id) })));
      await trx('ledger_entries').insert(ids.filter((id) => balance(id) > 0).map((id) => ({ wallet_id: id, direction: 'credit', amount: balance(id), category: 'funding', reference: `LOAD-${id}` })));
      await trx('loans').insert(
        ids.map((id) => ({
          id, reference: `LN-LOAD-${id}`, user_id: id, wallet_id: id, principal: 60_000, interest_rate: 0.05, interest: terms.interest,
          total_repayable: terms.totalRepayable, tenure_months: 3, status: 'active', schedule, next_due_date: '2026-01-15',
          disbursed_at: new Date('2025-12-15T09:00:00Z'), auto_repay_enabled: true, auto_repay_next_attempt_at: EIGHT,
        })),
      );
    }
    await trx.raw('SET FOREIGN_KEY_CHECKS = 1');
  });
}

function startWorker(clockStart: Date): ChildProcess {
  return spawn(process.execPath, ['--import', 'tsx', 'src/worker.ts'], {
    cwd: API_DIR,
    env: { ...process.env, AUTO_REPAY_ENABLED: 'true', CLOCK_START: clockStart.toISOString(), LOG_LEVEL: 'error' },
    stdio: 'inherit',
  });
}

const count = async (table: string) => Number((await db(table).count<{ n: number }[]>({ n: '*' }))[0]?.n);

async function verify(): Promise<Record<string, number>> {
  const one = async (sql: string) => Number(((await db.raw(sql)) as [{ n: number | null }[]])[0][0]?.n ?? 0);
  return {
    attempts: await count('auto_repay_attempts'),
    notifications: await count('notifications'),
    loansWithoutExactlyOneAttempt: await one('SELECT COUNT(*) n FROM loans l WHERE (SELECT COUNT(*) FROM auto_repay_attempts a WHERE a.loan_id = l.id) <> 1'),
    walletsOffTheLedger: await one(`SELECT COUNT(*) n FROM wallets w LEFT JOIN (SELECT wallet_id, SUM(IF(direction = 'credit', amount, -amount)) t
      FROM ledger_entries GROUP BY wallet_id) l ON l.wallet_id = w.id WHERE w.balance <> COALESCE(l.t, 0)`),
    loansOffTheirRepayments: await one(`SELECT COUNT(*) n FROM loans l LEFT JOIN (SELECT loan_id, SUM(amount - late_fee_amount) t
      FROM repayments GROUP BY loan_id) r ON r.loan_id = l.id WHERE l.amount_paid <> COALESCE(r.t, 0)`),
    collected: await one('SELECT SUM(amount_collected) n FROM auto_repay_attempts'),
  };
}

async function main(): Promise<void> {
  if (!config.db.database.endsWith('_load')) {
    throw new Error(`Refusing to empty ${config.db.database}: use a database whose name ends in _load`);
  }
  await seed();
  console.log(`seeded ${LOANS} due instalments, starting ${WORKERS} workers`);

  const lead = 8_000; // time for the workers to start and connect before the clock strikes eight
  const started = Date.now();
  const clockNow = () => new Date(EIGHT.getTime() - lead + (Date.now() - started));
  const workers = Array.from({ length: WORKERS }, () => startWorker(clockNow()));
  let killed = !KILL;

  for (;;) {
    await new Promise((resolve) => setTimeout(resolve, 500));
    const done = await count('auto_repay_attempts');
    if (!killed && done > LOANS / 4) {
      workers[0]?.kill('SIGKILL');
      workers.push(startWorker(clockNow()));
      killed = true;
      console.log(`killed a worker after ${done} attempts and started a replacement`);
    }
    if (done >= LOANS) break;
    if (Date.now() - started > 20 * 60_000) throw new Error(`gave up with ${done} of ${LOANS} done`);
  }
  const seconds = (Date.now() - started - lead) / 1000;
  await new Promise((resolve) => setTimeout(resolve, 3_000)); // leave time for a duplicate to show up
  for (const worker of workers) worker.kill();

  console.log({ loans: LOANS, workers: WORKERS, seconds: Math.round(seconds), perSecond: Math.round(LOANS / seconds), ...(await verify()) });
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => db.destroy());
