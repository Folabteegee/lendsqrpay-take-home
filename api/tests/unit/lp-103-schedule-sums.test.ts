import { buildLoanTerms } from '../../src/modules/loans/schedule';
import { roundMoney } from '../../src/lib/money';

const kobo = (values: number[]) => values.reduce((total, value) => total + Math.round(value * 100), 0);

describe('LP-103: instalments do not add up to the total repayable', () => {
  it.each([
    [10_000, 3], [50_000, 3], [100_000, 6], [12_345.67, 4], [5_000, 6], [499_999.99, 5],
  ])('splits %d over %d months without losing a kobo', (principal, tenureMonths) => {
    const terms = buildLoanTerms({ principal, tenureMonths, monthlyInterestRate: 0.05, startDate: new Date('2025-03-10T09:00:00Z') });
    expect(kobo(terms.schedule.map((i) => i.amount))).toBe(kobo([terms.totalRepayable]));
    expect(kobo(terms.schedule.map((i) => i.principal))).toBe(kobo([terms.principal]));
    expect(kobo(terms.schedule.map((i) => i.interest))).toBe(kobo([terms.interest]));
    for (const i of terms.schedule) expect(kobo([i.principal, i.interest])).toBe(kobo([i.amount]));
  });

  it('rounds half up even when the float sits just below the half', () => {
    expect(roundMoney(1.005)).toBe(1.01);
    expect(roundMoney(10.005)).toBe(10.01);
    expect(roundMoney(1.0049)).toBe(1);
  });
});
