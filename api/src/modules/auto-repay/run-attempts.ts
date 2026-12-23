import type { Knex } from 'knex';
import { config } from '../../config';
import { db } from '../../db/knex';
import { inTransaction } from '../../db/transaction';
import { clock } from '../../lib/clock';
import { mapConcurrently } from '../../lib/concurrency';
import { businessDate } from '../../lib/dates';
import { logger } from '../../lib/logger';
import { lockCurrentLoan } from '../loans/loan.repository';
import type { LoanRow } from '../loans/loan.types';
import { dueBy } from '../loans/schedule';
import { attemptMessage } from '../notifications/messages';
import { deliver, storeNotification, type Notification } from '../notifications/notification.service';
import { settleLoan } from '../repayments/repayment.service';
import { lockWalletById } from '../wallets/wallet.repository';
import { nextAttemptAt, tomorrowMorning } from './attempt-times';

export type AttemptResult = 'collected' | 'partial' | 'nothing_collected' | 'failed';

const BATCH = 500;

/** Runs every attempt that is due and returns how many this worker carried out. Any number of workers may call it at once. */
export async function runDueAttempts(shouldStop: () => boolean = () => false): Promise<number> {
  let total = 0;
  while (!shouldStop()) {
    const due = await db<LoanRow>('loans')
      .where('auto_repay_next_attempt_at', '<=', clock.now())
      .orderBy('auto_repay_next_attempt_at')
      .limit(BATCH)
      .select('id');
    // Workers read the same batch, so each goes through it in its own order to stay out of the others' way.
    const shuffled = due.map((loan) => ({ ...loan, order: Math.random() })).sort((a, b) => a.order - b.order);

    let done = 0;
    await mapConcurrently(shuffled, config.autoRepay.concurrency, async ({ id }) => {
      if (!shouldStop() && (await runAttempt(id))) {
        done += 1;
      }
    });
    total += done;
    if (done === 0) {
      break; // nothing due, or all of it is in other hands: look again on the next poll
    }
  }
  return total;
}

/**
 * One attempt is one transaction: the debit, the ledger entry, the allocation, the attempt, the notification and the
 * next attempt time are all stored together or not at all. A crash at any point leaves the loan due, exactly as before.
 */
export async function runAttempt(loanId: number): Promise<boolean> {
  try {
    const notification = await inTransaction((trx) => collect(trx, loanId));
    if (notification) {
      deliver(notification);
    }
    return notification !== null;
  } catch (error) {
    if (isTransient(error)) {
      logger.warn({ err: error, loanId }, 'auto-repay attempt interrupted, it stays due');
      return false;
    }
    // Something about this loan is wrong. Record it and move on, or it would be retried on every poll for ever.
    logger.error({ err: error, loanId }, 'auto-repay attempt failed');
    return inTransaction((trx) => recordFailure(trx, loanId)).catch((failure) => {
      logger.error({ err: failure, loanId }, 'could not record the failed attempt');
      return false;
    });
  }
}

async function collect(trx: Knex.Transaction, loanId: number): Promise<Notification | null> {
  // Skipping a locked loan leaves it due. Whoever holds it is another worker, a manual repayment or the toggle.
  const loan = await lockCurrentLoan(trx, { id: loanId }, undefined, { skipLocked: true });
  // Read once, after the lock: a run that crosses midnight then judges each loan by a single Lagos day.
  const now = clock.now();
  const slot = loan?.auto_repay_next_attempt_at;
  if (!loan || !loan.auto_repay_enabled || !slot || slot > now) {
    return null;
  }

  const due = dueBy(loan.schedule, businessDate(now));
  if (due <= 0) {
    // Paid through the previous version, which does not move the attempt time.
    await scheduleNext(trx, loanId, nextAttemptAt(loan.schedule, now));
    return null;
  }

  const wallet = await lockWalletById(loan.wallet_id, trx);
  const usable = wallet?.status === 'active';
  const collected = usable ? Math.min(wallet.balance, due) : 0;
  const settled = usable && collected > 0 ? await settleLoan(trx, loan, wallet, collected, 'auto_repay', now) : null;

  const result: AttemptResult = !usable ? 'failed' : collected === due ? 'collected' : collected > 0 ? 'partial' : 'nothing_collected';
  const reason = !usable ? 'wallet_unavailable' : result === 'collected' ? null : 'insufficient_funds';
  const next = nextAttemptAt(settled?.schedule ?? loan.schedule, now);
  await scheduleNext(trx, loanId, next);
  return record(trx, loan, { slot, now, due, collected, result, reason, reference: settled?.reference ?? null, next });
}

async function recordFailure(trx: Knex.Transaction, loanId: number): Promise<boolean> {
  const loan = await trx<LoanRow>('loans').where({ id: loanId }).forUpdate().first();
  const now = clock.now();
  const slot = loan?.auto_repay_next_attempt_at;
  if (!loan || !slot || slot > now) {
    return false; // the attempt did commit, or Auto-repay was turned off meanwhile
  }
  // The schedule itself may be what is broken, so the next attempt does not depend on it.
  const next = tomorrowMorning(now);
  await scheduleNext(trx, loanId, next);
  await record(trx, loan, { slot, now, due: 0, collected: 0, result: 'failed', reason: 'internal_error', reference: null, next });
  return true;
}

interface Outcome {
  slot: Date;
  now: Date;
  due: number;
  collected: number;
  result: AttemptResult;
  reason: string | null;
  reference: string | null;
  next: Date | null;
}

async function record(trx: Knex.Transaction, loan: LoanRow, outcome: Outcome): Promise<Notification> {
  const { slot, now, due, collected, result, reason, reference, next } = outcome;
  await trx('auto_repay_attempts').insert({
    loan_id: loan.id,
    scheduled_at: slot,
    attempted_at: now,
    amount_attempted: due,
    amount_collected: collected,
    result,
    reason,
    repayment_reference: reference,
  });
  return storeNotification(trx, {
    userId: loan.user_id,
    type: `auto_repay.${result}`,
    ...attemptMessage({ result, due, collected, next, loanReference: loan.reference }),
    data: { loanId: loan.id, amountAttempted: due, amountCollected: collected, result, reason, nextAttemptAt: next },
    createdAt: now,
  });
}

async function scheduleNext(trx: Knex.Transaction, loanId: number, next: Date | null): Promise<void> {
  await trx('loans').where({ id: loanId }).update({ auto_repay_next_attempt_at: next });
}

function isTransient(error: unknown): boolean {
  const { code, fatal, name } = error as { code?: string; fatal?: boolean; name?: string };
  return fatal === true || name === 'KnexTimeoutError' || /^(ER_LOCK_|ER_SERVER_SHUTDOWN|ER_QUERY_INTERRUPTED|PROTOCOL_|ECONN|EPIPE|ETIMEDOUT)/.test(code ?? '');
}
