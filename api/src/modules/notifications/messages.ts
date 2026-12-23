import { BUSINESS_TIMEZONE } from '../../lib/dates';
import type { AttemptResult } from '../auto-repay/run-attempts';

const naira = (amount: number) => `NGN ${amount.toLocaleString('en-NG', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const lagos = new Intl.DateTimeFormat('en-GB', { timeZone: BUSINESS_TIMEZONE, day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

interface Attempt {
  result: AttemptResult;
  due: number;
  collected: number;
  next: Date | null;
  loanReference: string;
}

export function attemptMessage({ result, due, collected, next, loanReference }: Attempt): { title: string; body: string } {
  const retry = next ? ` We will try again on ${lagos.format(next)}.` : '';
  switch (result) {
    case 'collected':
      return { title: 'Repayment collected', body: `We collected ${naira(collected)} from your wallet for loan ${loanReference}.` };
    case 'partial':
      return {
        title: 'Part of your repayment was collected',
        body: `We collected ${naira(collected)} of the ${naira(due)} due on loan ${loanReference}.${retry}`,
      };
    case 'nothing_collected':
      return { title: 'Your wallet was empty', body: `We could not collect the ${naira(due)} due on loan ${loanReference}.${retry}` };
    case 'failed':
      return { title: 'We could not take your repayment', body: `Nothing was taken from your wallet for loan ${loanReference}.${retry}` };
  }
}
