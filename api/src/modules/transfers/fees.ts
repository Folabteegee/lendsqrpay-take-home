import { config } from '../../config';
import { roundMoney } from '../../lib/money';

/** Rounded here, once, so the balance, the ledger and the receipt all use the same figure. */
export function calculateTransferFee(amount: number): number {
  const { feeRate, feeMin, feeCap } = config.transfers;
  return roundMoney(Math.min(Math.max(amount * feeRate, feeMin), feeCap));
}
