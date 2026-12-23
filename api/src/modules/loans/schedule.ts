import { addMonths, businessDate, parseDateString, toDateString } from '../../lib/dates';
import { fromKobo, roundMoney, sumMoney, toKobo } from '../../lib/money';
import type { Instalment, LoanRow, LoanStatus } from './loan.types';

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

/** The only way to read a schedule: the previous version can still write one that does not add up. */
export function readSchedule(loan: Pick<LoanRow, 'schedule' | 'principal' | 'total_repayable' | 'amount_paid'>): Instalment[] {
  const schedule = typeof loan.schedule === 'string' ? (JSON.parse(loan.schedule) as Instalment[]) : loan.schedule;
  return reconcileSchedule(schedule, loan);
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

export function lateFeeDue(instalment: Instalment): number {
  return roundMoney((instalment.lateFee ?? 0) - (instalment.lateFeePaid ?? 0));
}

/** Everything still owed on an instalment: late fee, interest and principal. */
export function amountDue(instalment: Instalment): number {
  return roundMoney(lateFeeDue(instalment) + instalment.amount - instalment.amountPaid);
}

export function isSettled(instalment: Instalment): boolean {
  return amountDue(instalment) <= 0;
}

/** What the borrower should have paid by the end of the given Lagos day. */
export function dueBy(schedule: Instalment[], day: string): number {
  return sumMoney(schedule.filter((instalment) => instalment.dueDate <= day).map(amountDue));
}

/** Settles the oldest instalment completely before the next: late fees, then interest, then principal. */
export function allocateRepayment(
  schedule: Instalment[],
  amount: number,
  paidAt: Date,
): { schedule: Instalment[]; allocated: number; lateFees: number } {
  let remaining = amount;
  let lateFees = 0;
  const updated = schedule.map((instalment) => {
    if (remaining <= 0 || isSettled(instalment)) {
      return instalment;
    }
    const toLateFee = Math.min(lateFeeDue(instalment), remaining);
    remaining = roundMoney(remaining - toLateFee);
    lateFees = roundMoney(lateFees + toLateFee);

    // Interest before principal needs no bookkeeping of its own: the first `interest` naira of amountPaid are interest.
    const applied = Math.min(roundMoney(instalment.amount - instalment.amountPaid), remaining);
    remaining = roundMoney(remaining - applied);

    const amountPaid = roundMoney(instalment.amountPaid + applied);
    const fullyPaid = amountPaid >= instalment.amount;
    return {
      ...instalment,
      ...(toLateFee > 0 ? { lateFeePaid: roundMoney((instalment.lateFeePaid ?? 0) + toLateFee) } : {}),
      amountPaid,
      status: fullyPaid ? ('paid' as const) : ('partially_paid' as const),
      paidAt: fullyPaid ? (instalment.paidAt ?? paidAt.toISOString()) : instalment.paidAt,
    };
  });

  return { schedule: updated, allocated: roundMoney(amount - remaining), lateFees };
}

export function nextDueDate(schedule: Instalment[]): string | null {
  return schedule.find((instalment) => !isSettled(instalment))?.dueDate ?? null;
}

export function statusOn(schedule: Instalment[], today: string): LoanStatus {
  const next = nextDueDate(schedule);
  return next === null ? 'closed' : next < today ? 'overdue' : 'active';
}
