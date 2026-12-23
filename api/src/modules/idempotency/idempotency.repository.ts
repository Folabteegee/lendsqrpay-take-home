import { createHash } from 'node:crypto';
import type { Executor } from '../../db/knex';
import { clock } from '../../lib/clock';

const RETENTION_MS = 24 * 60 * 60 * 1000;

export interface StoredResponse {
  requestHash: string;
  status: number;
  body: unknown;
}

export function hashRequest(payload: unknown): string {
  return createHash('sha256').update(JSON.stringify(payload)).digest('hex');
}

export async function findStoredResponse(userId: number, key: string, conn: Executor) {
  const row = await conn('idempotency_keys')
    .where({ user_id: userId, idempotency_key: key })
    .where('created_at', '>', new Date(clock.now().getTime() - RETENTION_MS))
    .orderBy('id', 'desc')
    .first<{ request_hash: string; response_status: number; response_body: unknown } | undefined>(
      'request_hash',
      'response_status',
      'response_body',
    );
  if (!row) {
    return undefined;
  }
  return {
    requestHash: row.request_hash,
    status: row.response_status,
    body: typeof row.response_body === 'string' ? JSON.parse(row.response_body) : row.response_body,
  } satisfies StoredResponse;
}

export async function storeResponse(
  userId: number,
  key: string,
  response: StoredResponse,
  conn: Executor,
): Promise<void> {
  await conn('idempotency_keys').insert({
    user_id: userId,
    idempotency_key: key,
    request_hash: response.requestHash,
    response_status: response.status,
    response_body: JSON.stringify(response.body),
    created_at: clock.now(),
  });
}
