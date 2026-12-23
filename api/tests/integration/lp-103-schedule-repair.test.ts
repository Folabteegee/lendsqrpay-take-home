import { db } from '../../src/db/knex';
import { repairSchedules } from '../../src/modules/loans/repair-schedules';
import { closeConnections, createUserWithWallet, resetDatabase } from '../helpers/factories';
import { insertLoan } from '../helpers/scenarios';

/** NGN 10,000 over 3 months as the old code split it: 3 x 3,833.33, one kobo short of 11,500.00. */
const legacy = (paid: number[]) =>
  ['2025-04-10', '2025-05-10', '2025-06-10'].map((dueDate, i) => ({
    number: i + 1, dueDate, principal: 3_333.33, interest: 500, amount: 3_833.33, amountPaid: paid[i] ?? 0,
    status: paid[i] === 3_833.33 ? 'paid' : 'pending', paidAt: paid[i] ? '2025-04-09T10:00:00.000Z' : null,
  }));

describe('LP-103: repair of stored schedules', () => {
  beforeEach(resetDatabase);
  afterAll(closeConnections);

  it.each([
    ['open', [3_833.33], 3_833.33, 'active', 'pending'],
    ['closed', [3_833.33, 3_833.33, 3_833.33], 11_500, 'closed', 'paid'],
  ])('makes an %s loan add up, once', async (_name, paid, amountPaid, status, lastStatus) => {
    const { user } = await createUserWithWallet(0);
    const id = await insertLoan({ userId: user.id, walletId: user.walletId, principal: 10_000, startDate: '2025-03-10T09:00:00Z' });
    await db('loans').where({ id }).update({ schedule: JSON.stringify(legacy(paid)), amount_paid: amountPaid, status });

    expect(await repairSchedules(db)).toBe(1);
    expect(await repairSchedules(db)).toBe(0);

    const { schedule } = await db('loans').where({ id }).first();
    expect(schedule[2]).toMatchObject({ amount: 3_833.34, principal: 3_333.34, interest: 500, status: lastStatus });
    expect(schedule.reduce((sum: number, i: { amountPaid: number }) => sum + Math.round(i.amountPaid * 100), 0)).toBe(amountPaid * 100);
  });
});
