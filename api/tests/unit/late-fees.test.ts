import { bringUpToDate } from '../../src/modules/loans/late-fees';
import { allocateRepayment, amountDue, buildLoanTerms, dueBy, nextDueDate } from '../../src/modules/loans/schedule';
import type { LoanRow } from '../../src/modules/loans/loan.types';

/** Due 10 April, 10 May and 10 June 2025. Lagos days start at 23:00Z the evening before. */
function loan(principal: number, overrides: Partial<LoanRow> = {}): LoanRow {
  const terms = buildLoanTerms({ principal, tenureMonths: 3, monthlyInterestRate: 0.05, startDate: new Date('2025-03-10T09:00:00Z') });
  return {
    id: 1, reference: 'LN-1', user_id: 1, wallet_id: 1, principal, interest_rate: 0.05, interest: terms.interest,
    total_repayable: terms.totalRepayable, amount_paid: 0, late_fees: 0, late_fees_paid: 0, late_fees_accrued_on: null,
    tenure_months: 3, status: 'active', schedule: terms.schedule, next_due_date: '2025-04-10', disbursed_at: new Date(), closed_at: null,
    created_at: new Date(), updated_at: new Date(), ...overrides,
  };
}
const feesAt = (row: LoanRow, at: string) => bringUpToDate(row, new Date(at)).loan.schedule.map((i) => i.lateFee ?? 0);

describe('late fee accrual', () => {
  it('starts with the Lagos day after the due date', () => {
    expect(feesAt(loan(60_000), '2025-04-10T22:59:59Z')).toEqual([0, 0, 0]);
    expect(feesAt(loan(60_000), '2025-04-10T23:00:00Z')).toEqual([100, 0, 0]);
    expect(feesAt(loan(60_000), '2025-04-11T23:00:00Z')).toEqual([200, 0, 0]);
  });

  it("rounds each day's fee half up to the kobo", () => {
    // 5,001 / 3 = 1,667.00 principal, 0.5% = 8.335 a day.
    expect(feesAt(loan(5_001), '2025-04-12T12:00:00Z')[0]).toBe(16.68);
  });

  it('stops at exactly 20% of the instalment', () => {
    const { loan: late, accruals } = bringUpToDate(loan(60_000), new Date('2025-12-31T12:00:00Z'));
    expect(late.schedule.map((i) => i.lateFee)).toEqual([4_600, 4_600, 4_600]);
    expect(accruals.reduce((sum, a) => sum + a.fee, 0)).toBe(13_800);
    expect(accruals.every((a) => a.rule === 'late-fee-v1' && a.accrual_date > '2025-04-10')).toBe(true);
  });

  it('adds nothing when today is already charged', () => {
    const at = new Date('2025-05-13T12:00:00Z');
    const first = bringUpToDate(loan(60_000), at);
    const second = bringUpToDate(first.loan, at);
    expect(first.accruals).toHaveLength(33 + 3);
    expect(second.accruals).toEqual([]);
    expect(second.loan).toEqual(first.loan);
  });

  it('uses the principal still unpaid, after interest', () => {
    // 23,000 instalment: 3,000 interest, 20,000 principal. Paying 13,000 leaves 10,000 of principal.
    const { schedule } = allocateRepayment(loan(60_000).schedule as never, 13_000, new Date());
    expect(feesAt(loan(60_000, { schedule, amount_paid: 13_000 }), '2025-04-11T12:00:00Z')[0]).toBe(50);
  });
});

describe('repayment order', () => {
  it('settles fee, interest and principal of the oldest instalment before touching the next', () => {
    const { schedule } = bringUpToDate(loan(60_000), new Date('2025-05-11T12:00:00Z')).loan; // 31 days and 1 day late
    expect(schedule.map(amountDue)).toEqual([26_100, 23_100, 23_000]);

    const feesOnly = allocateRepayment(schedule, 2_000, new Date());
    expect(feesOnly.lateFees).toBe(2_000);
    expect(feesOnly.schedule[0]).toMatchObject({ lateFeePaid: 2_000, amountPaid: 0, status: 'partially_paid' });

    const more = allocateRepayment(schedule, 26_150, new Date());
    expect(more.schedule[0]).toMatchObject({ lateFeePaid: 3_100, amountPaid: 23_000, status: 'paid' });
    expect(more.schedule[1]).toMatchObject({ lateFeePaid: 50, amountPaid: 0, status: 'partially_paid' });
    expect(nextDueDate(more.schedule)).toBe('2025-05-10');
    expect(dueBy(more.schedule, '2025-05-10')).toBe(23_050);
  });
});
