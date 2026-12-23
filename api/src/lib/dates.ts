import { clock } from './clock';

export const BUSINESS_TIMEZONE = 'Africa/Lagos';

export function addMonths(date: Date, months: number): Date {
  const result = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
  const targetMonth = result.getUTCMonth() + months;
  result.setUTCDate(1);
  result.setUTCMonth(targetMonth);
  const lastDay = new Date(Date.UTC(result.getUTCFullYear(), result.getUTCMonth() + 1, 0)).getUTCDate();
  result.setUTCDate(Math.min(date.getUTCDate(), lastDay));
  return result;
}

export function toDateString(date: Date): string {
  return date.toISOString().slice(0, 10);
}

export function addDays(day: string, days: number): string {
  return toDateString(new Date(parseDateString(day).getTime() + days * 86_400_000));
}

export function parseDateString(value: string): Date {
  return new Date(`${value}T00:00:00.000Z`);
}

const businessDay = new Intl.DateTimeFormat('en-CA', { timeZone: BUSINESS_TIMEZONE, year: 'numeric', month: '2-digit', day: '2-digit' });

/** The Lagos calendar day an instant falls on, as YYYY-MM-DD. These strings sort and compare correctly. */
export function businessDate(at: Date = clock.now()): string {
  return businessDay.format(at);
}

/** An instalment is late from the start of the Lagos day after its due date. */
export function isPastDue(dueDate: string, now: Date = clock.now()): boolean {
  return dueDate < businessDate(now);
}

/** DATE columns arrive as a Date at midnight UTC. */
export function normaliseDate(value: string | Date | null): string | null {
  if (!value) {
    return null;
  }
  return value instanceof Date ? toDateString(value) : value;
}
