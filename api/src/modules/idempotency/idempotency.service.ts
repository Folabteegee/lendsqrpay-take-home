import type { Knex } from 'knex';
import { withNamedLock } from '../../db/named-lock';
import { AppError, ConflictError } from '../../lib/errors';
import { findStoredResponse, storeResponse } from './idempotency.repository';

export interface IdempotentResponse {
  status: number;
  body: unknown;
  replayed: boolean;
}

interface IdempotentRequest {
  userId: number;
  key: string;
  requestHash: string;
  /** Runs in the transaction that also stores the response, so money moves if and only if the key is remembered. */
  execute: (trx: Knex.Transaction) => Promise<{ status: number; body: unknown }>;
  presentError: (error: AppError) => unknown;
}

export async function runIdempotent({ userId, key, requestHash, execute, presentError }: IdempotentRequest): Promise<IdempotentResponse> {
  const outcome = await withNamedLock(`idempotency:${userId}:${key}`, async (transact) => {
    const stored = await transact((trx) => findStoredResponse(userId, key, trx));
    if (stored) {
      if (stored.requestHash !== requestHash) {
        throw new AppError(422, 'IDEMPOTENCY_KEY_REUSED', 'This Idempotency-Key was used with a different request');
      }
      return { status: stored.status, body: stored.body, replayed: true };
    }

    try {
      return await transact(async (trx) => {
        const response = await execute(trx);
        await storeResponse(userId, key, { requestHash, ...response }, trx);
        return { ...response, replayed: false };
      });
    } catch (error) {
      if (!(error instanceof AppError) || error.status >= 500) {
        throw error; // 5xx responses are not stored: the client may retry with the same key
      }
      const response = { status: error.status, body: presentError(error) };
      await transact((trx) => storeResponse(userId, key, { requestHash, ...response }, trx));
      return { ...response, replayed: false };
    }
  });

  if (!outcome) {
    throw new ConflictError('IDEMPOTENCY_REQUEST_IN_PROGRESS', 'The first request with this Idempotency-Key is still being processed');
  }
  return outcome;
}
