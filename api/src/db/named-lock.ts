import { createHash } from 'node:crypto';
import type { Knex } from 'knex';
import { db } from './knex';

export type RunTransaction = <T>(work: (trx: Knex.Transaction) => Promise<T>) => Promise<T>;

/**
 * Runs work while holding a MySQL named lock, or returns undefined at once if someone else holds it.
 *
 * The lock belongs to the connection, so it covers every API instance and MySQL drops it by itself if this process
 * dies. Transactions must run on that same connection: if it is lost, the lock and the uncommitted work go together.
 */
export async function withNamedLock<T>(name: string, work: (transact: RunTransaction) => Promise<T>): Promise<T | undefined> {
  const lock = createHash('sha256').update(name).digest('hex'); // lock names are limited to 64 characters
  const connection = await db.client.acquireConnection();
  try {
    const [[row]] = (await db.raw('SELECT GET_LOCK(?, 0) AS acquired', [lock]).connection(connection)) as [[{ acquired: number }]];
    if (row.acquired !== 1) {
      return undefined;
    }
    try {
      return await work((inner) => db.transaction(inner, { connection }));
    } finally {
      await db.raw('SELECT RELEASE_LOCK(?)', [lock]).connection(connection).catch((error: Error) => {
        connection.__knex__disposed = error; // never hand a connection that may still own the lock to someone else
      });
    }
  } finally {
    await db.client.releaseConnection(connection);
  }
}
