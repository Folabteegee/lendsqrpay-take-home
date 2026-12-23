import { clock } from '../../lib/clock';
import { businessDate, isPastDue } from '../../lib/dates';
import { roundMoney } from '../../lib/money';
import { bringUpToDate, interestPaid, principalPaid } from './late-fees';
import type { LoanRow } from './loan.types';
import { isSettled, nextDueDate, statusOn } from './schedule';

export function outstandingOn(loan: Pick<LoanRow, 'total_repayable' | 'amount_paid' | 'late_fees' | 'late_fees_paid'>): number {
  return roundMoney(loan.total_repayable - loan.amount_paid + (loan.late_fees ?? 0) - (loan.late_fees_paid ?? 0));
}

export function presentLoanSummary(row: LoanRow, now: Date = clock.now()) {
  const { loan } = bringUpToDate(row, now);
  // The previous version can close a loan that still owes late fees. The next accrual run reopens it; until then, say so.
  const closed = loan.status === 'closed' && outstandingOn(loan) <= 0;
  return {
    id: loan.id,
    reference: loan.reference,
    principal: loan.principal,
    totalRepayable: loan.total_repayable,
    amountPaid: loan.amount_paid,
    lateFees: loan.late_fees ?? 0,
    lateFeesPaid: loan.late_fees_paid ?? 0,
    outstanding: outstandingOn(loan),
    tenureMonths: loan.tenure_months,
    status: closed ? ('closed' as const) : statusOn(loan.schedule, businessDate(now)),
    nextDueDate: closed ? null : nextDueDate(loan.schedule),
    disbursedAt: loan.disbursed_at,
  };
}

export function presentLoanDetail(row: LoanRow, now: Date = clock.now()) {
  const { loan } = bringUpToDate(row, now);
  return {
    ...presentLoanSummary(row, now),
    interestRate: loan.interest_rate,
    interest: loan.interest,
    closedAt: loan.closed_at,
    schedule: loan.schedule.map((instalment) => ({
      ...instalment,
      lateFee: instalment.lateFee ?? 0,
      lateFeePaid: instalment.lateFeePaid ?? 0,
      interestPaid: interestPaid(instalment),
      principalPaid: principalPaid(instalment),
      status: instalment.status === 'paid' && !isSettled(instalment) ? ('partially_paid' as const) : instalment.status,
      overdue: !isSettled(instalment) && isPastDue(instalment.dueDate, now),
    })),
  };
}
