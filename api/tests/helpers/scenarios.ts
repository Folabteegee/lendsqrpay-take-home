import request from 'supertest';
import type { Express } from 'express';
import { db } from '../../src/db/knex';
import { buildLoanTerms } from '../../src/modules/loans/schedule';
import { resetDatabase } from './factories';

/** Balance minus the sum of ledger entries. Compare before and after: the drift must not move. */
export async function walletDrift(walletId: number): Promise<number> {
  const wallet = await db('wallets').where({ id: walletId }).first<{ balance: number }>('balance');
  const [ledger] = await db('ledger_entries')
    .where({ wallet_id: walletId })
    .select<{ total: number }[]>(db.raw("COALESCE(SUM(IF(direction = 'credit', amount, -amount)), 0) AS total"));
  return Math.round((wallet.balance - Number(ledger?.total ?? 0)) * 100) / 100;
}

interface LoanOptions {
  userId: number;
  walletId: number;
  principal?: number;
  tenureMonths?: number;
  startDate: string;
  status?: 'active' | 'overdue';
}

/** Inserts a loan directly, the way rows written by the version in production look. */
export async function insertLoan(options: LoanOptions): Promise<number> {
  const { userId, walletId, principal = 60_000, tenureMonths = 3, startDate, status = 'active' } = options;
  const start = new Date(startDate);
  const terms = buildLoanTerms({ principal, tenureMonths, monthlyInterestRate: 0.05, startDate: start });
  const [id] = await db('loans').insert({
    reference: `LN-T-${userId}-${Math.random().toString(36).slice(2, 10)}`,
    user_id: userId,
    wallet_id: walletId,
    principal: terms.principal,
    interest_rate: terms.interestRate,
    interest: terms.interest,
    total_repayable: terms.totalRepayable,
    tenure_months: tenureMonths,
    status,
    schedule: JSON.stringify(terms.schedule),
    next_due_date: terms.schedule[0]?.dueDate,
    disbursed_at: start,
  });
  return Number(id);
}

export function sendTransfer(app: Express, token: string, key: string, body: object) {
  return request(app).post('/wallet/transfers').set('Authorization', `Bearer ${token}`).set('Idempotency-Key', key).send(body);
}

/** Tables added since the original helper was written. */
export async function resetEverything(): Promise<void> {
  await resetDatabase();
  await db.transaction(async (trx) => {
    await trx.raw('SET FOREIGN_KEY_CHECKS = 0');
    for (const table of ['late_fee_accruals', 'auto_repay_attempts', 'notifications']) {
      await trx(table).delete();
    }
    await trx.raw('SET FOREIGN_KEY_CHECKS = 1');
  });
}
