import request from 'supertest';
import { createApp } from '../../src/app';
import { db } from '../../src/db/knex';
import { closeConnections, createUserWithWallet, resetDatabase } from '../helpers/factories';

const app = createApp();

describe('LP-106: transaction history is readable across accounts', () => {
  beforeEach(resetDatabase);
  afterAll(closeConnections);

  const get = (token: string, query: string) =>
    request(app).get(`/wallet/transactions?${query}`).set('Authorization', `Bearer ${token}`);

  it('does not return another wallet when walletId is supplied', async () => {
    const victim = await createUserWithWallet(0);
    const attacker = await createUserWithWallet(0);
    await db('ledger_entries').insert({
      wallet_id: victim.user.walletId, direction: 'credit', amount: 900, category: 'funding', reference: 'VICTIM-SECRET',
    });

    const res = await get(attacker.token, `walletId=${victim.user.walletId}`);
    expect(JSON.stringify(res.body)).not.toContain('VICTIM-SECRET');
    expect(res.status).toBe(403);
    expect((await get(victim.token, `walletId=${victim.user.walletId}&page=1&limit=10&sort=desc`)).body.data).toHaveLength(1);
  });

  it('does not pass sort through to SQL', async () => {
    const attacker = await createUserWithWallet(0);
    for (const sort of ['desc,(select sleep(1))', 'asc, le.amount', 'sideways']) {
      expect((await get(attacker.token, `sort=${encodeURIComponent(sort)}`)).status).toBe(422);
    }
    for (const sort of ['asc', 'DESC']) {
      expect((await get(attacker.token, `sort=${sort}`)).status).toBe(200);
    }
  });
});
