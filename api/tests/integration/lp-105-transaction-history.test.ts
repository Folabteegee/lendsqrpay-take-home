import request from 'supertest';
import { createApp } from '../../src/app';
import { db } from '../../src/db/knex';
import { closeConnections, createUserWithWallet, resetDatabase } from '../helpers/factories';

const app = createApp();

describe('LP-105: transaction history is slow for older accounts', () => {
  beforeEach(resetDatabase);
  afterAll(closeConnections);

  it('uses a fixed number of queries, each served by the wallet index', async () => {
    const owner = await createUserWithWallet(0);
    const others: { user: { walletId: number }; accountNumber: string }[] = [];
    for (let i = 0; i < 10; i += 1) others.push(await createUserWithWallet(0));
    await db('ledger_entries').insert(
      Array.from({ length: 60 }, (_, i) => ({
        wallet_id: owner.user.walletId, direction: 'credit', amount: 100, category: 'transfer_in', reference: `H-${i}`,
        counterparty_wallet_id: others[i % 10]?.user.walletId, created_at: new Date(Date.UTC(2025, 0, 1, i)),
      })),
    );

    const queries: { sql: string; bindings: unknown[] }[] = [];
    const record = (query: { sql: string; bindings: unknown[] }) => queries.push(query);
    db.on('query', record);
    const res = await request(app).get('/wallet/transactions?page=2&limit=20').set('Authorization', `Bearer ${owner.token}`);
    db.removeListener('query', record);

    expect(res.body.data).toHaveLength(20);
    expect(res.body.data[0].reference).toBe('H-39');
    expect(res.body.data[0].counterparty.accountNumber).toBe(others[9]?.accountNumber);
    expect(res.body.meta).toEqual({ page: 2, limit: 20, total: 60, pages: 3 });
    expect(queries.length).toBeLessThanOrEqual(3);

    for (const { sql, bindings } of queries.filter((q) => q.sql.includes('ledger_entries'))) {
      const [plan] = (await db.raw(`EXPLAIN ${sql}`, bindings as never)) as [{ type: string; Extra: string | null }[]];
      expect(plan.every((step) => step.type !== 'ALL' || step.Extra === null)).toBe(true);
      expect(plan.some((step) => step.Extra?.includes('filesort'))).toBe(false);
    }
  });
});
