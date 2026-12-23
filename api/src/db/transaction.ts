import type { Knex } from 'knex';
import { logger } from '../lib/logger';
import { db } from './knex';

const MAX_ATTEMPTS = 4;

export function isDeadlock(error: unknown): boolean {
  return (error as { code?: string } | null)?.code === 'ER_LOCK_DEADLOCK';
}

/**
 * Runs work in a transaction and starts again if MySQL picks it as a deadlock victim (MySQL has then undone all of it).
 *
 * This is the safety net, not the fix. The fix is the lock order every money path follows: loans, then wallets, each
 * by ascending id. Applying for a loan locks only the wallet, because it never touches an existing loan row.
 */
export async function inTransaction<T>(work: (trx: Knex.Transaction) => Promise<T>, knex: Knex = db): Promise<T> {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await knex.transaction(work);
    } catch (error) {
      if (!isDeadlock(error) || attempt === MAX_ATTEMPTS) {
        throw error;
      }
      logger.warn({ attempt }, 'deadlock, retrying transaction');
      await new Promise((resolve) => setTimeout(resolve, Math.random() * 40 * attempt));
    }
  }
}
