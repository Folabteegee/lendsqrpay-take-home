import { clock } from '../../lib/clock';
import { addDays, businessDate, normaliseDate } from '../../lib/dates';
import { fromKobo, sumMoney, toKobo } from '../../lib/money';
import type { Instalment, LoanRow } from './loan.types';
import { isSettled, readSchedule } from './schedule';

/** Change the name whenever a number changes: each accrual row records the rule that produced it. */
export const LATE_FEE_RULE = { name: 'late-fee-v1', dailyRate: 0.005, capRate: 0.2 } as const;

export interface LateFeeAccrual {
  instalment_number: number;
  accrual_date: string;
  rule: string;
  rate: number;
  unpaid_principal: number;
  fee: number;
  accrued_total: number;
  cap: number;
}

export interface CurrentLoan {
  /** The loan as it stands at `now`, with its schedule parsed and every late fee up to today included. */
  loan: LoanRow & { schedule: Instalment[] };
  /** Days that are charged in `loan` but not stored yet. */
  accruals: LateFeeAccrual[];
}

const percentOf = (kobo: number, rate: number) => Math.round(Number((kobo * rate).toPrecision(15)));

/**
 * Works out late fees up to the Lagos day of `now` without writing anything. Reads use it as it is, so a borrower sees
 * the right amount even before today's job has run. Writes store the result while holding the loan's row lock.
 */
export function bringUpToDate(row: LoanRow, now: Date = clock.now()): CurrentLoan {
  const today = businessDate(now);
  const accruedOn = normaliseDate(row.late_fees_accrued_on);
  const stored = readSchedule(row);
  const accruals: LateFeeAccrual[] = [];

  if (row.status === 'closed') {
    return { loan: { ...row, schedule: stored }, accruals };
  }

  const schedule = stored.map((instalment) => {
    const unpaidPrincipal = toKobo(instalment.principal) - toKobo(principalPaid(instalment));
    const cap = percentOf(toKobo(instalment.amount), LATE_FEE_RULE.capRate);
    let total = toKobo(instalment.lateFee ?? 0);

    const lastCharged = accruedOn && accruedOn > instalment.dueDate ? accruedOn : instalment.dueDate;
    for (let day = addDays(lastCharged, 1); day <= today && total < cap; day = addDays(day, 1)) {
      const fee = Math.min(percentOf(unpaidPrincipal, LATE_FEE_RULE.dailyRate), cap - total);
      if (fee <= 0) {
        break;
      }
      total += fee;
      accruals.push({
        instalment_number: instalment.number,
        accrual_date: day,
        rule: LATE_FEE_RULE.name,
        rate: LATE_FEE_RULE.dailyRate,
        unpaid_principal: fromKobo(unpaidPrincipal),
        fee: fromKobo(fee),
        accrued_total: fromKobo(total),
        cap: fromKobo(cap),
      });
    }
    return total === toKobo(instalment.lateFee ?? 0) ? instalment : { ...instalment, lateFee: fromKobo(total) };
  });

  const late = schedule.some((instalment) => !isSettled(instalment) && instalment.dueDate < today);
  return {
    loan: {
      ...row,
      schedule,
      late_fees: sumMoney(schedule.map((instalment) => instalment.lateFee ?? 0)),
      late_fees_accrued_on: late && (!accruedOn || accruedOn < today) ? today : accruedOn,
    },
    accruals,
  };
}

/** Interest is settled before principal, so both follow from the amount paid, whichever version recorded it. */
export function interestPaid(instalment: Instalment): number {
  return Math.min(instalment.amountPaid, instalment.interest);
}

export function principalPaid(instalment: Instalment): number {
  return fromKobo(toKobo(instalment.amountPaid) - toKobo(interestPaid(instalment)));
}
