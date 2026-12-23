import request from 'supertest';
import { vi } from 'vitest';
import { createApp } from '../../src/app';
import { db } from '../../src/db/knex';
import { closeConnections, createUserWithWallet, resetDatabase, walletBalance } from '../helpers/factories';
import { insertLoan } from '../helpers/scenarios';

const blacklist = vi.hoisted(() => new Set<string>());
vi.mock('../../src/integrations/adjutor/karma.client', () => ({
  checkKarma: vi.fn(async (identity: string) => ({
    identity, blacklisted: blacklist.has(identity), reason: null, checkedAt: new Date().toISOString(),
  })),
}));

const app = createApp();
const apply = (token: string) =>
  request(app).post('/loans').set('Authorization', `Bearer ${token}`).send({ principal: 30_000, tenureMonths: 2 });

describe('LP-108: a borrower gets two open loans', () => {
  beforeEach(async () => {
    blacklist.clear();
    await resetDatabase();
  });
  afterAll(closeConnections);

  it('disburses once when applications arrive together', async () => {
    const borrower = await createUserWithWallet(0);
    const results = await Promise.all(Array.from({ length: 5 }, () => apply(borrower.token)));

    expect(results.map((r) => r.status).sort()).toEqual([201, 409, 409, 409, 409]);
    expect(await db('loans').count({ n: '*' }).first()).toEqual({ n: 1 });
    expect(await walletBalance(borrower.user.walletId)).toBe(30_000);
  });

  it('is enforced by the database, not only by the application', async () => {
    const { user } = await createUserWithWallet(0);
    const loan = { userId: user.id, walletId: user.walletId, startDate: '2025-03-10T09:00:00Z' };
    const first = await insertLoan(loan);
    await expect(insertLoan(loan)).rejects.toMatchObject({ code: 'ER_DUP_ENTRY' });

    await db('loans').where({ id: first }).update({ status: 'closed' });
    await expect(insertLoan(loan)).resolves.toEqual(expect.any(Number));
  });

  it('checks the phone number as well as the email before lending', async () => {
    const borrower = await createUserWithWallet(0);
    const { phone } = await db('users').where({ id: borrower.user.id }).first<{ phone: string }>('phone');
    blacklist.add(phone);
    expect((await apply(borrower.token)).status).toBe(403);
    expect(await walletBalance(borrower.user.walletId)).toBe(0);
  });
});
