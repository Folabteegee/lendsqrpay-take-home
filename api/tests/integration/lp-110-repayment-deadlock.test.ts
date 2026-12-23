import request from 'supertest';
import { createApp } from '../../src/app';
import { db } from '../../src/db/knex';
import { closeConnections, createUserWithWallet, resetDatabase } from '../helpers/factories';
import { insertLoan, walletDrift } from '../helpers/scenarios';

const app = createApp();

describe('LP-110: repayments fail while salary credits land', () => {
  beforeEach(resetDatabase);
  afterAll(closeConnections);

  it('never answers 500 when a credit and a repayment hit the same borrower', async () => {
    const borrowers = [];
    for (let i = 0; i < 6; i += 1) {
      const borrower = await createUserWithWallet(100_000);
      const loanId = await insertLoan({
        userId: borrower.user.id, walletId: borrower.user.walletId, principal: 300_000, startDate: '2025-01-10T09:00:00Z', status: 'overdue',
      });
      borrowers.push({ ...borrower, loanId });
    }

    const statuses: number[] = [];
    for (let round = 0; round < 6; round += 1) {
      const results = await Promise.all(
        borrowers.flatMap((b) => [
          request(app).post('/webhooks/funding').send({
            event: 'collection.successful',
            data: { reference: `SAL-${b.loanId}-${round}`, accountNumber: b.accountNumber, amount: 500, currency: 'NGN', paidAt: '2025-06-01T07:00:00.000Z' },
          }),
          request(app).post(`/loans/${b.loanId}/repayments`).set('Authorization', `Bearer ${b.token}`).send({ amount: 100 }),
        ]),
      );
      statuses.push(...results.map((r) => r.status));
    }

    expect(statuses.filter((s) => s >= 500)).toEqual([]);
    for (const b of borrowers) {
      expect(await walletDrift(b.user.walletId)).toBe(100_000);
    }
    expect(await db('funding_events').count({ n: '*' }).first()).toEqual({ n: 36 });
  });
});
