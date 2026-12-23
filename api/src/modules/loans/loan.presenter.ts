import { isPastDue, toDateString } from '../../lib/dates';
import { roundMoney } from '../../lib/money';
import type { Instalment, LoanRow } from './loan.types';
import { reconcileSchedule } from './schedule';
import { clock } from '../../lib/clock';

/** The only way to read a schedule: the previous version can still write one that does not add up. */
export function readSchedule(loan: Pick<LoanRow, 'schedule' | 'principal' | 'total_repayable' | 'amount_paid'>): Instalment[] {
  const schedule = typeof loan.schedule === 'string' ? (JSON.parse(loan.schedule) as Instalment[]) : loan.schedule;
  return reconcileSchedule(schedule, loan);
}

export function normaliseDate(value: string | Date | null): string | null {
  if (!value) {
    return null;
  }
  return value instanceof Date ? toDateString(value) : value;
}

export function presentLoanSummary(loan: LoanRow) {
  return {
    id: loan.id,
    reference: loan.reference,
    principal: loan.principal,
    totalRepayable: loan.total_repayable,
    amountPaid: loan.amount_paid,
    outstanding: roundMoney(loan.total_repayable - loan.amount_paid),
    tenureMonths: loan.tenure_months,
    status: loan.status,
    nextDueDate: normaliseDate(loan.next_due_date),
    disbursedAt: loan.disbursed_at,
  };
}

export function presentLoanDetail(loan: LoanRow, now: Date = clock.now()) {
  const schedule = readSchedule(loan);
  return {
    ...presentLoanSummary(loan),
    interestRate: loan.interest_rate,
    interest: loan.interest,
    closedAt: loan.closed_at,
    schedule: schedule.map((instalment) => ({
      ...instalment,
      overdue: instalment.status !== 'paid' && isPastDue(instalment.dueDate, now),
    })),
  };
}
