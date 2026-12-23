import request from 'supertest';
import { createApp } from '../../src/app';
import { db } from '../../src/db/knex';
import { accrueLateFees } from '../../src/jobs/accrue-late-fees';
import { markOverdueLoans } from '../../src/jobs/mark-overdue-loans';
import { clock } from '../../src/lib/clock';
import { closeConnections, createUserWithWallet, walletBalance } from '../helpers/factories';
import { repayWithPreviousVersion } from '../helpers/previous-version';
import { insertLoan, resetEverything, walletDrift } from '../helpers/scenarios';

const app = createApp();
const at = (iso: string) => clock.freeze(new Date(iso));

describe('late fees', () => {
  beforeEach(resetEverything);
  afterEach(() => clock.unfreeze());
  afterAll(closeConnections);

  /** 60,000 over 3 months: 23,000 due on 10 April, 10 May and 10 June 2025, 100 a day when late. */
  const lateBorrower = async (balance = 100_000) => {
    const borrower = await createUserWithWallet(balance);
    const loanId = await insertLoan({ userId: borrower.user.id, walletId: borrower.user.walletId, startDate: '2025-03-10T09:00:00Z' });
    const auth = { Authorization: `Bearer ${borrower.token}` };
    return {
      ...borrower,
      loanId,
      get: async () => (await request(app).get(`/loans/${loanId}`).set(auth)).body.data,
      repay: (amount: number) => request(app).post(`/loans/${loanId}/repayments`).set(auth).send({ amount }),
    };
  };
  const audit = async (loanId: number) => {
    const [row] = await db('late_fee_accruals').where({ loan_id: loanId }).select(db.raw('COUNT(*) AS days, COALESCE(SUM(fee), 0) AS total'));
    return { days: Number(row.days), total: Number(row.total) };
  };

  it('does not charge twice when accrual runs twice on the same day, even at once', async () => {
    const { loanId, get } = await lateBorrower();
    at('2025-04-13T08:00:00Z');
    await Promise.all([accrueLateFees(), accrueLateFees(), accrueLateFees()]);
    await accrueLateFees();
    expect(await audit(loanId)).toEqual({ days: 3, total: 300 });
    expect((await get()).schedule[0].lateFee).toBe(300);

    at('2025-04-13T22:59:59Z');
    await accrueLateFees();
    expect(await audit(loanId)).toEqual({ days: 3, total: 300 });
    at('2025-04-13T23:00:00Z');
    await accrueLateFees();
    expect(await audit(loanId)).toEqual({ days: 4, total: 400 });
  });

  it('shows each part of an instalment and counts unpaid fees as outstanding', async () => {
    const { loanId, get, repay, user } = await lateBorrower();
    at('2025-04-12T08:00:00Z'); // two days late, and the job has not run
    expect(await get()).toMatchObject({ outstanding: 69_200, status: 'overdue' });

    const res = await repay(5_200);
    expect(res.status).toBe(201);
    const loan = await get();
    expect(loan.schedule[0]).toMatchObject({ lateFee: 200, lateFeePaid: 200, interestPaid: 3_000, principalPaid: 2_000, amountPaid: 5_000 });
    expect(loan.outstanding).toBe(64_000);
    expect(await audit(loanId)).toEqual({ days: 2, total: 200 });
    expect(await walletBalance(user.walletId)).toBe(94_800);

    at('2025-04-13T08:00:00Z'); // 18,000 of principal left
    expect((await get()).schedule[0].lateFee).toBe(290);
  });

  it('closes the loan only when fees are paid too', async () => {
    const { repay, get } = await lateBorrower();
    at('2025-04-11T08:00:00Z');
    expect((await repay(69_100.01)).body.error.code).toBe('OVERPAYMENT');
    expect((await repay(69_000)).body.data.loan).toMatchObject({ status: 'active', outstanding: 100 });
    expect((await repay(100)).body.data.loan).toMatchObject({ status: 'closed', outstanding: 0 });
    expect((await repay(1)).body.error.code).toBe('LOAN_CLOSED');
    expect(await get()).toMatchObject({ lateFees: 100, lateFeesPaid: 100, nextDueDate: null });
  });

  it('collects fees from incoming money', async () => {
    const { accountNumber, get, user } = await lateBorrower(0);
    at('2025-04-11T08:00:00Z');
    await markOverdueLoans();
    const res = await request(app).post('/webhooks/funding').send({
      event: 'collection.successful',
      data: { reference: 'COL-FEES-1', accountNumber, amount: 30_000, currency: 'NGN', paidAt: '2025-04-11T07:59:00.000Z' },
    });
    expect(res.body.outcome).toBe('credited_and_collected');
    expect(await walletBalance(user.walletId)).toBe(6_900);
    expect(await walletDrift(user.walletId)).toBe(0);
    expect(await get()).toMatchObject({ status: 'active', nextDueDate: '2025-05-10', outstanding: 46_000 });
  });

  describe('while the previous version still serves traffic', () => {
    // That is before the contract migration, so before the constraint it adds.
    const contract = 'chk_loans_closed_without_late_fees';
    beforeAll(() => db.raw(`ALTER TABLE loans DROP CONSTRAINT ${contract}`));
    afterAll(async () => {
      await resetEverything();
      await db.raw(`ALTER TABLE loans ADD CONSTRAINT ${contract} CHECK (status <> 'closed' OR late_fees = late_fees_paid)`);
    });

    it('keeps fees when the previous version takes a repayment, and the other way round', async () => {
      const { loanId, get, repay } = await lateBorrower();
      at('2025-04-12T08:00:00Z');
      await accrueLateFees();
      await repayWithPreviousVersion(loanId, 4_000);
      expect((await get()).schedule[0]).toMatchObject({ lateFee: 200, lateFeePaid: 0, interestPaid: 3_000, principalPaid: 1_000 });
      expect((await get()).outstanding).toBe(65_200);

      await repay(1_200);
      const row = await db('loans').where({ id: loanId }).first();
      expect(row.amount_paid).toBe(5_000); // what the previous version shows as repaid: principal and interest
      expect(row.schedule[0]).toMatchObject({ amountPaid: 5_000, status: 'partially_paid' });
      await repayWithPreviousVersion(loanId, 1_000);
      expect((await get()).outstanding).toBe(63_000);
    });

    it('reopens a loan the previous version closed with fees unpaid', async () => {
      const { loanId, get, repay } = await lateBorrower();
      at('2025-04-12T08:00:00Z');
      await accrueLateFees();
      await repayWithPreviousVersion(loanId, 69_000);
      expect((await db('loans').where({ id: loanId }).first()).status).toBe('closed');
      expect(await get()).toMatchObject({ status: 'overdue', outstanding: 200 });

      await accrueLateFees();
      expect(await db('loans').where({ id: loanId }).first()).toMatchObject({ status: 'overdue', closed_at: null });
      expect((await repay(200)).body.data.loan).toMatchObject({ status: 'closed', outstanding: 0 });
    });
  });
});
