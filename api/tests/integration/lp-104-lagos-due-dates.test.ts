import request from 'supertest';
import { vi } from 'vitest';
import { createApp } from '../../src/app';
import { db } from '../../src/db/knex';
import { markOverdueLoans } from '../../src/jobs/mark-overdue-loans';
import { clock } from '../../src/lib/clock';
import { isPastDue } from '../../src/lib/dates';
import { closeConnections, createUserWithWallet, resetDatabase } from '../helpers/factories';
import { insertLoan } from '../helpers/scenarios';

vi.mock('../../src/integrations/adjutor/karma.client', () => ({
  checkKarma: vi.fn(async (identity: string) => ({ identity, blacklisted: false, reason: null, checkedAt: new Date().toISOString() })),
}));

const app = createApp();
// Due 10 April 2025. Lagos is UTC+1, so that day ends at 23:00Z.
const LAST_SECOND = new Date('2025-04-10T22:59:59Z');
const NEXT_DAY = new Date('2025-04-10T23:00:00Z');

describe('LP-104: Lagos borrowers are overdue on their due date', () => {
  beforeEach(resetDatabase);
  afterEach(() => clock.unfreeze());
  afterAll(closeConnections);

  it('treats the whole Lagos due date as on time', () => {
    expect(isPastDue('2025-04-10', new Date('2025-04-10T00:30:00Z'))).toBe(false);
    expect(isPastDue('2025-04-10', LAST_SECOND)).toBe(false);
    expect(isPastDue('2025-04-10', NEXT_DAY)).toBe(true);
  });

  it('follows the business clock, not the database clock', async () => {
    const { user } = await createUserWithWallet(0);
    const id = await insertLoan({ userId: user.id, walletId: user.walletId, startDate: '2025-03-10T09:00:00Z' });

    clock.freeze(LAST_SECOND);
    expect(await markOverdueLoans()).toBe(0);
    clock.freeze(NEXT_DAY);
    expect(await markOverdueLoans()).toBe(1);
    expect((await db('loans').where({ id }).first()).status).toBe('overdue');
  });

  it('puts right a loan that was marked overdue too early', async () => {
    const { user } = await createUserWithWallet(0);
    const id = await insertLoan({ userId: user.id, walletId: user.walletId, startDate: '2025-03-10T09:00:00Z', status: 'overdue' });
    clock.freeze(LAST_SECOND);
    await markOverdueLoans();
    expect((await db('loans').where({ id }).first()).status).toBe('active');
  });

  it('counts months from the Lagos day of disbursement', async () => {
    const borrower = await createUserWithWallet(0);
    clock.freeze(new Date('2025-03-14T23:30:00Z')); // 00:30 on the 15th in Lagos
    const res = await request(app).post('/loans').set('Authorization', `Bearer ${borrower.token}`).send({ principal: 20_000, tenureMonths: 1 });
    expect(res.body.data.schedule[0].dueDate).toBe('2025-04-15');
  });
});
