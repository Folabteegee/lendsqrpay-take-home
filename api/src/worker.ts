import { config } from './config';
import { db } from './db/knex';
import { accrueLateFees } from './jobs/accrue-late-fees';
import { markOverdueLoans } from './jobs/mark-overdue-loans';
import { logger } from './lib/logger';
import { runDueAttempts } from './modules/auto-repay/run-attempts';

let stopping = false;

async function sweep(): Promise<void> {
  await markOverdueLoans();
  await accrueLateFees();
}

async function autoRepay(): Promise<void> {
  const attempts = await runDueAttempts(() => stopping);
  if (attempts > 0) {
    logger.info({ attempts }, 'auto-repay attempts finished');
  }
}

/** Runs a task, waits, and runs it again, so a slow run never overlaps the next. Resolves once the worker is stopping. */
async function repeat(name: string, intervalMs: number, task: () => Promise<void>): Promise<void> {
  while (!stopping) {
    try {
      await task();
    } catch (error) {
      logger.error({ err: error, task: name }, 'worker task failed');
    }
    for (let waited = 0; waited < intervalMs && !stopping; waited += 250) {
      await new Promise((resolve) => setTimeout(resolve, Math.min(250, intervalMs - waited)));
    }
  }
}

async function main(): Promise<void> {
  await db.raw('SELECT 1');
  logger.info({ sweepIntervalMs: config.jobs.overdueSweepIntervalMs, autoRepay: config.autoRepay.enabled }, 'worker started');

  for (const signal of ['SIGTERM', 'SIGINT']) {
    process.on(signal, () => {
      logger.info({ signal }, 'worker finishing its current work');
      stopping = true;
    });
  }

  await Promise.all([
    repeat('overdue sweep', config.jobs.overdueSweepIntervalMs, sweep),
    config.autoRepay.enabled ? repeat('auto-repay', config.autoRepay.pollIntervalMs, autoRepay) : undefined,
  ]);
  await db.destroy();
}

main().catch((error) => {
  logger.fatal({ err: error }, 'worker failed to start');
  process.exit(1);
});
