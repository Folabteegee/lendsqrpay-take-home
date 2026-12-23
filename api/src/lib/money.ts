export const CURRENCY = 'NGN';

/** Rounds half up to the kobo. toPrecision absorbs float noise, so 1.005 becomes 1.01 and not 1.00. */
export function roundMoney(value: number): number {
  return toKobo(value) / 100;
}

export function toKobo(amount: number): number {
  return Math.round(Number((amount * 100).toPrecision(15)));
}

export function fromKobo(kobo: number): number {
  return kobo / 100;
}

export function isValidAmount(value: number): boolean {
  return Number.isFinite(value) && value > 0 && roundMoney(value) === value;
}

export function sumMoney(values: number[]): number {
  return roundMoney(values.reduce((total, value) => total + value, 0));
}
