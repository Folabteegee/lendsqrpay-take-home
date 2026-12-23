import request from 'supertest';
import { vi } from 'vitest';
import { createApp } from '../../src/app';
import { config } from '../../src/config';
import { db } from '../../src/db/knex';
import { clock } from '../../src/lib/clock';
import { runDueAttempts } from '../../src/modules/auto-repay/run-attempts';
import type * as ledger from '../../src/modules/wallets/ledger.repository';
import { closeConnections, createUserWithWallet, walletBalance } from '../helpers/factories';
import { insertLoan, resetEverything, walletDrift } from '../helpers/scenarios';

/** When set, the database session dies between the wallet debit and everything that follows it, as in a worker crash. */
const crash = vi.hoisted(() => ({ next: false }));
vi.mock('../../src/modules/wallets/ledger.repository', async (importOriginal) => {
  const original = await importOriginal<typeof ledger>();
  return {
    ...original,
    insertLedgerEntries: async (...[entries, trx]: Parameters<typeof original.insertLedgerEntries>) => {
      if (crash.next) {
        crash.next = false;
        const [[{ id }]] = (await trx.raw('SELECT CONNECTION_ID() AS id')) as [[{ id: number }]];
        const { balance } = await trx('wallets').where({ id: entries[0]?.wallet_id }).first();
        expect(balance).toBe(77_000); // already debited inside the transaction
        await db.raw(`KILL CONNECTION ${Number(id)}`);
      }
      return original.insertLedgerEntries(entries, trx);
    },
  };
});

const app = createApp();
const feature = config.autoRepay as { enabled: boolean };
const at = (iso: string) => clock.freeze(new Date(iso));
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Lagos times on the first due date, 10 April 2025, when 23,000 is due. */
const DUE_08 = '2025-04-10T07:00:00.000Z';
const DUE_14 = '2025-04-10T13:00:00.000Z';
const DUE_20 = '2025-04-10T19:00:00.000Z';

describe('auto-repay', () => {
  beforeEach(async () => {
    feature.enabled = true;
    crash.next = false;
    await resetEverything();
    at('2025-04-01T09:00:00Z');
  });
  afterEach(() => clock.unfreeze());
  afterAll(async () => {
    feature.enabled = false;
    await closeConnections();
  });

  const borrowerWithLoan = async (balance: number) => {
    const borrower = await createUserWithWallet(balance);
    const loanId = await insertLoan({ userId: borrower.user.id, walletId: borrower.user.walletId, startDate: '2025-03-10T09:00:00Z' });
    const auth = { Authorization: `Bearer ${borrower.token}` };
    return {
      ...borrower,
      loanId,
      auth,
      balance: () => walletBalance(borrower.user.walletId),
      toggle: (enabled: unknown) => request(app).put(`/loans/${loanId}/auto-repay`).set(auth).send({ enabled }),
      repay: (amount: number) => request(app).post(`/loans/${loanId}/repayments`).set(auth).send({ amount }),
      attempts: async () => (await request(app).get(`/loans/${loanId}/auto-repay/attempts`).set(auth)).body.data,
      loan: async () => (await request(app).get(`/loans/${loanId}`).set(auth)).body.data,
      notifications: async () => (await request(app).get('/notifications').set(auth)).body.data,
    };
  };

  it('does not exist while the flag is off', async () => {
    const b = await borrowerWithLoan(0);
    feature.enabled = false;
    expect((await b.toggle(true)).status).toBe(404);
    expect((await request(app).get(`/loans/${b.loanId}/auto-repay/attempts`).set(b.auth)).status).toBe(404);
    expect((await request(app).get('/notifications').set(b.auth)).status).toBe(404);
    expect((await b.loan()).autoRepay).toBeUndefined();
  });

  it('turns on and off with the agreed response', async () => {
    const b = await borrowerWithLoan(0);
    expect((await b.loan()).autoRepay).toMatchObject({ enabled: false, nextAttempt: null, preview: { at: DUE_08, amount: 23_000 } });
    const on = await b.toggle(true);
    expect(on.status).toBe(200);
    expect(on.body).toEqual({ data: { enabled: true, nextAttempt: { at: DUE_08, amount: 23_000 } } });
    expect((await b.toggle(false)).body).toEqual({ data: { enabled: false, nextAttempt: null } });
    expect((await b.toggle('yes')).status).toBe(422);
    expect(await b.attempts()).toEqual([]);

    const stranger = await createUserWithWallet(0);
    const auth = { Authorization: `Bearer ${stranger.token}` };
    expect((await request(app).put(`/loans/${b.loanId}/auto-repay`).set(auth).send({ enabled: true })).status).toBe(404);
    expect((await request(app).get(`/loans/${b.loanId}/auto-repay/attempts`).set(auth)).status).toBe(404);
  });

  it('collects at 08:00 on the due date, not before', async () => {
    const b = await borrowerWithLoan(100_000);
    await b.toggle(true);
    at('2025-04-10T06:59:59Z');
    expect(await runDueAttempts()).toBe(0);
    at(DUE_08);
    expect(await runDueAttempts()).toBe(1);
    expect(await runDueAttempts()).toBe(0);

    expect(await b.balance()).toBe(77_000);
    expect(await walletDrift(b.user.walletId)).toBe(100_000);
    expect(await b.attempts()).toEqual([
      { id: expect.any(Number), scheduledAt: DUE_08, amountAttempted: 23_000, amountCollected: 23_000, result: 'collected', reason: null },
    ]);
    expect(await b.loan()).toMatchObject({ outstanding: 46_000, autoRepay: { nextAttempt: { at: '2025-05-10T07:00:00.000Z', amount: 23_000 } } });
    expect(await b.notifications()).toMatchObject([{ type: 'auto_repay.collected', data: { loanId: b.loanId, amountCollected: 23_000 } }]);
  });

  it('takes what is there, then retries at 14:00, 20:00 and daily with late fees until cleared', async () => {
    const b = await borrowerWithLoan(13_000);
    await b.toggle(true);
    for (const time of [DUE_08, DUE_14, DUE_20]) {
      at(time);
      expect(await runDueAttempts()).toBe(1);
    }
    await db('wallets').where({ id: b.user.walletId }).update({ balance: 50_000 });
    at('2025-04-11T07:00:00Z'); // one day late: 0.5% of the 10,000 principal left
    expect(await runDueAttempts()).toBe(1);

    expect((await b.attempts()).map((a: Record<string, unknown>) => [a.scheduledAt, a.amountAttempted, a.amountCollected, a.result])).toEqual([
      ['2025-04-11T07:00:00.000Z', 10_050, 10_050, 'collected'],
      [DUE_20, 10_000, 0, 'nothing_collected'],
      [DUE_14, 10_000, 0, 'nothing_collected'],
      [DUE_08, 23_000, 13_000, 'partial'],
    ]);
    expect(await b.balance()).toBe(39_950);
    expect((await b.notifications()).length).toBe(4);
  });

  it('runs once when several workers race for the same instalment', async () => {
    const borrowers = await Promise.all([1, 2, 3].map(() => borrowerWithLoan(100_000)));
    for (const b of borrowers) await b.toggle(true);
    at(DUE_08);
    const counts = await Promise.all(Array.from({ length: 5 }, () => runDueAttempts()));

    expect(counts.reduce((sum, n) => sum + n, 0) + (await runDueAttempts())).toBe(3);
    for (const b of borrowers) {
      expect(await b.balance()).toBe(77_000);
      expect(await b.attempts()).toHaveLength(1);
      expect(await b.notifications()).toHaveLength(1);
    }
    expect(await db('repayments').count({ n: '*' }).first()).toEqual({ n: 3 });
  });

  it('never charges twice when the borrower repays during an attempt', async () => {
    const b = await borrowerWithLoan(100_000);
    await b.toggle(true);
    at(DUE_08);

    // Hold the wallet so the attempt stops half way, holding the loan, while the manual repayment arrives.
    const blocker = await db.transaction();
    await blocker('wallets').where({ id: b.user.walletId }).forUpdate().first();
    const attempt = runDueAttempts();
    await wait(300);
    const manual = b.repay(69_000).then((res) => res);
    await wait(300);
    await blocker.commit();

    expect(await attempt).toBe(1);
    expect((await manual).body.error).toMatchObject({ code: 'OVERPAYMENT', message: expect.stringContaining('46000.00') });
    expect(await b.balance()).toBe(77_000);
    expect((await b.loan()).schedule[0]).toMatchObject({ amountPaid: 23_000, status: 'paid' });
  });

  it('collects only the rest when a manual repayment lands first', async () => {
    const b = await borrowerWithLoan(100_000);
    await b.toggle(true);
    at(DUE_08);
    await b.repay(20_000);
    expect(await runDueAttempts()).toBe(1);
    expect((await b.attempts())[0]).toMatchObject({ scheduledAt: DUE_08, amountAttempted: 3_000, amountCollected: 3_000 });
    expect(await b.balance()).toBe(77_000);
  });

  it('loses and duplicates nothing when the worker dies between debit and allocation', async () => {
    const b = await borrowerWithLoan(100_000);
    await b.toggle(true);
    at(DUE_08);
    crash.next = true;
    expect(await runDueAttempts()).toBe(0);
    expect(await b.balance()).toBe(100_000);
    expect(await b.attempts()).toEqual([]);

    expect(await runDueAttempts()).toBe(1); // the next poll, or another worker
    expect(await b.balance()).toBe(77_000);
    expect(await walletDrift(b.user.walletId)).toBe(100_000);
    expect(await b.attempts()).toHaveLength(1);
  });

  it('judges a run that straddles midnight by the Lagos day each attempt happens on', async () => {
    const before = await borrowerWithLoan(100_000);
    const after = await borrowerWithLoan(100_000);
    await before.toggle(true);
    await after.toggle(true);
    await db('loans').update({ auto_repay_next_attempt_at: new Date(DUE_20) }); // a 20:00 run with a long backlog

    const blocker = await db.transaction();
    await blocker('loans').where({ id: after.loanId }).forUpdate().first();
    at('2025-04-10T22:59:59Z');
    expect(await runDueAttempts()).toBe(1);
    await blocker.commit();
    at('2025-04-10T23:00:01Z');
    expect(await runDueAttempts()).toBe(1);

    expect(await before.balance()).toBe(77_000);
    expect(await after.balance()).toBe(76_900); // the new day's late fee is charged from its start
    expect((await after.attempts())[0]).toMatchObject({ scheduledAt: DUE_20, amountAttempted: 23_100, result: 'collected' });
    expect((await after.loan()).autoRepay.nextAttempt.at).toBe('2025-05-10T07:00:00.000Z');
  });

  it('finishes a started attempt when turned off, and starts no other', async () => {
    const b = await borrowerWithLoan(10_000);
    await b.toggle(true);
    at(DUE_08);
    const blocker = await db.transaction();
    await blocker('wallets').where({ id: b.user.walletId }).forUpdate().first();
    const attempt = runDueAttempts();
    await wait(300);
    const off = b.toggle(false).then((res) => res);
    await wait(300);
    await blocker.commit();

    expect(await attempt).toBe(1);
    expect((await off).body.data).toEqual({ enabled: false, nextAttempt: null });
    at(DUE_14);
    expect(await runDueAttempts()).toBe(0);
    expect(await b.attempts()).toHaveLength(1);
  });

  it('records a failure for a frozen wallet and one broken loan does not stop the others', async () => {
    const frozen = await borrowerWithLoan(100_000);
    const broken = await borrowerWithLoan(100_000);
    const fine = await borrowerWithLoan(100_000);
    for (const b of [frozen, broken, fine]) await b.toggle(true);
    await db('wallets').where({ id: frozen.user.walletId }).update({ status: 'frozen' });
    await db('loans').where({ id: broken.loanId }).update({ schedule: '{"not":"a schedule"}' });
    at(DUE_08);

    expect(await runDueAttempts()).toBe(3);
    expect((await frozen.attempts())[0]).toMatchObject({ result: 'failed', reason: 'wallet_unavailable', amountCollected: 0 });
    expect((await broken.attempts())[0]).toMatchObject({ result: 'failed', reason: 'internal_error' });
    expect(await fine.balance()).toBe(77_000);
    expect(await frozen.balance()).toBe(100_000);
  });
});
