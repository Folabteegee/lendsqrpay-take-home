import { addDays, businessDate } from '../../lib/dates';
import { bringUpToDate } from '../loans/late-fees';
import type { Instalment, LoanRow } from '../loans/loan.types';
import { dueBy, isSettled, nextDueDate } from '../loans/schedule';

const DUE_DATE_HOURS = [8, 14, 20];
const LATE_HOURS = [8];

/** Lagos has no daylight saving, so its offset is always +01:00. */
const lagosTime = (day: string, hour: number) => new Date(`${day}T${String(hour).padStart(2, '0')}:00:00+01:00`);

/** 08:00, 14:00 and 20:00 on a due date, then 08:00 every day until nothing that is due remains. */
export function nextAttemptAt(schedule: Instalment[], after: Date): Date | null {
  const nextDue = nextDueDate(schedule);
  if (!nextDue) {
    return null;
  }
  const today = businessDate(after);
  if (nextDue > today) {
    return lagosTime(nextDue, 8);
  }
  const isDueDate = schedule.some((instalment) => instalment.dueDate === today && !isSettled(instalment));
  const later = (isDueDate ? DUE_DATE_HOURS : LATE_HOURS).map((hour) => lagosTime(today, hour)).find((slot) => slot > after);
  return later ?? tomorrowMorning(after);
}

export function tomorrowMorning(after: Date): Date {
  return lagosTime(addDays(businessDate(after), 1), 8);
}

/**
 * The next attempt after money reaches a loan outside Auto-repay. An attempt that is already due but not yet picked up
 * keeps its slot while there is still something for it to collect.
 */
export function rescheduleAfterPayment(loan: LoanRow, schedule: Instalment[], now: Date): Date | null {
  if (!loan.auto_repay_enabled) {
    return null;
  }
  const pending = loan.auto_repay_next_attempt_at;
  return pending && pending <= now && dueBy(schedule, businessDate(now)) > 0 ? pending : nextAttemptAt(schedule, now);
}

/** What an attempt at the given time would try to collect, with the late fees there will be by then. */
export function describeAttempt(loan: LoanRow, at: Date | null, now: Date): { at: string; amount: number } | null {
  if (!at) {
    return null;
  }
  const when = at > now ? at : now;
  return { at: at.toISOString(), amount: dueBy(bringUpToDate(loan, when).loan.schedule, businessDate(when)) };
}
