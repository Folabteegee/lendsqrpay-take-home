import { addMonths, businessDate, parseDateString, toDateString } from '../../lib/dates';
import { fromKobo, roundMoney, toKobo } from '../../lib/money';
import type { Instalment } from './loan.types';

export interface LoanTermsInput {
  principal: number;
  tenureMonths: number;
  monthlyInterestRate: number;
  startDate: Date;
}

export interface LoanTerms {
  principal: number;
  interestRate: number;
  interest: number;
  totalRepayable: number;
  schedule: Instalment[];
}

export function buildLoanTerms({ principal, tenureMonths, monthlyInterestRate, startDate }: LoanTermsInput): LoanTerms {
  const interest = roundMoney(principal * monthlyInterestRate * tenureMonths);
  const totalRepayable = roundMoney(principal + interest);

  return {
    principal,
    interestRate: monthlyInterestRate,
    interest,
    totalRepayable,
    schedule: buildRepaymentSchedule({ principal, interest, tenureMonths, startDate }),
  };
}

export function buildRepaymentSchedule({
  principal,
  interest,
  tenureMonths,
  startDate,
}: {
  principal: number;
  interest: number;
  tenureMonths: number;
  startDate: Date;
}): Instalment[] {
  const amounts = splitEvenly(toKobo(principal) + toKobo(interest), tenureMonths);
  const principals = splitEvenly(toKobo(principal), tenureMonths);
  const firstDay = parseDateString(businessDate(startDate));

  return amounts.map((amount, index) => {
    const principalPart = principals[index] as number;
    return {
      number: index + 1,
      dueDate: toDateString(addMonths(firstDay, index + 1)),
      principal: fromKobo(principalPart),
      interest: fromKobo(amount - principalPart),
      amount: fromKobo(amount),
      amountPaid: 0,
      status: 'pending' as const,
      paidAt: null,
    };
  });
}

/** Every part is rounded half up except the last, which takes whatever is left so the parts add up exactly. */
function splitEvenly(totalKobo: number, parts: number): number[] {
  const part = Math.round(totalKobo / parts);
  return Array.from({ length: parts }, (_, index) => (index < parts - 1 ? part : totalKobo - part * (parts - 1)));
}

/**
 * Repairs a schedule written before the split was exact. The loan's own totals are what the borrower agreed to, so the
 * last instalment absorbs the difference and the amount paid so far is laid over the instalments again, oldest first.
 * Returns the same array when there is nothing to repair.
 */
export function reconcileSchedule(
  schedule: Instalment[],
  loan: { principal: number; total_repayable: number; amount_paid: number },
): Instalment[] {
  const last = schedule.at(-1);
  const sum = (pick: (instalment: Instalment) => number) => schedule.reduce((total, item) => total + toKobo(pick(item)), 0);
  const amountGap = toKobo(loan.total_repayable) - sum((item) => item.amount);
  const principalGap = toKobo(loan.principal) - sum((item) => item.principal);
  if (!last || (amountGap === 0 && principalGap === 0)) {
    return schedule;
  }

  const amount = toKobo(last.amount) + amountGap;
  const principal = toKobo(last.principal) + principalGap;
  const repaired = [
    ...schedule.slice(0, -1),
    { ...last, amount: fromKobo(amount), principal: fromKobo(principal), interest: fromKobo(amount - principal) },
  ];

  let paid = toKobo(loan.amount_paid);
  let paidAt: string | null = null;
  return repaired.map((instalment) => {
    const applied = Math.min(paid, toKobo(instalment.amount));
    paid -= applied;
    const settled = applied === toKobo(instalment.amount);
    paidAt = instalment.paidAt ?? paidAt;
    return {
      ...instalment,
      amountPaid: fromKobo(applied),
      status: settled ? ('paid' as const) : applied > 0 ? ('partially_paid' as const) : ('pending' as const),
      paidAt: settled ? paidAt : null,
    };
  });
}

export function outstandingOnSchedule(schedule: Instalment[]): number {
  return roundMoney(schedule.reduce((total, instalment) => total + (instalment.amount - instalment.amountPaid), 0));
}

export function allocateRepayment(
  schedule: Instalment[],
  amount: number,
  paidAt: Date,
): { schedule: Instalment[]; allocated: number } {
  let remaining = amount;
  const updated = schedule.map((instalment) => {
    if (remaining <= 0 || instalment.status === 'paid') {
      return instalment;
    }
    const due = roundMoney(instalment.amount - instalment.amountPaid);
    const applied = Math.min(due, remaining);
    remaining = roundMoney(remaining - applied);
    const amountPaid = roundMoney(instalment.amountPaid + applied);
    const fullyPaid = amountPaid >= instalment.amount;
    return {
      ...instalment,
      amountPaid,
      status: fullyPaid ? ('paid' as const) : ('partially_paid' as const),
      paidAt: fullyPaid ? paidAt.toISOString() : instalment.paidAt,
    };
  });

  return { schedule: updated, allocated: roundMoney(amount - remaining) };
}

export function nextDueDate(schedule: Instalment[]): string | null {
  return schedule.find((instalment) => instalment.status !== 'paid')?.dueDate ?? null;
}
