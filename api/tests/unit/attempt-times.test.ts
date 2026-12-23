import { nextAttemptAt } from '../../src/modules/auto-repay/attempt-times';
import { allocateRepayment, buildLoanTerms } from '../../src/modules/loans/schedule';

/** 23,000 due on 10 April, 10 May and 10 June 2025. Lagos is one hour ahead of UTC. */
const { schedule } = buildLoanTerms({ principal: 60_000, tenureMonths: 3, monthlyInterestRate: 0.05, startDate: new Date('2025-03-10T09:00:00Z') });
const next = (after: string, plan = schedule) => nextAttemptAt(plan, new Date(after))?.toISOString() ?? null;

describe('nextAttemptAt', () => {
  it.each([
    ['weeks before', '2025-03-20T12:00:00Z', '2025-04-10T07:00:00.000Z'],
    ['just before 08:00 on the due date', '2025-04-10T06:59:59Z', '2025-04-10T07:00:00.000Z'],
    ['at 08:00 on the due date', '2025-04-10T07:00:00Z', '2025-04-10T13:00:00.000Z'],
    ['at 14:00 on the due date', '2025-04-10T13:00:00Z', '2025-04-10T19:00:00.000Z'],
    ['at 20:00 on the due date', '2025-04-10T19:00:00Z', '2025-04-11T07:00:00.000Z'],
    ['after midnight in Lagos, still the due date in UTC', '2025-04-10T23:30:00Z', '2025-04-11T07:00:00.000Z'],
    ['any later day', '2025-04-15T07:00:00Z', '2025-04-16T07:00:00.000Z'],
    ['on the next due date with the first still unpaid', '2025-05-10T07:00:00Z', '2025-05-10T13:00:00.000Z'],
  ])('%s', (_name, after, expected) => expect(next(after)).toBe(expected));

  it('moves to the next instalment once one is cleared, and stops at the end', () => {
    expect(next('2025-04-10T07:00:00Z', allocateRepayment(schedule, 23_000, new Date()).schedule)).toBe('2025-05-10T07:00:00.000Z');
    expect(next('2025-04-10T07:00:00Z', allocateRepayment(schedule, 69_000, new Date()).schedule)).toBeNull();
  });
});
