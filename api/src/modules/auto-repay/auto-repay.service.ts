import { config } from '../../config';
import { db } from '../../db/knex';
import { inTransaction } from '../../db/transaction';
import { clock } from '../../lib/clock';
import { BusinessRuleError, NotFoundError } from '../../lib/errors';
import type { AuthenticatedUser } from '../auth/auth.types';
import { bringUpToDate } from '../loans/late-fees';
import { outstandingOn } from '../loans/loan.presenter';
import { lockCurrentLoan } from '../loans/loan.repository';
import type { LoanRow } from '../loans/loan.types';
import { describeAttempt, nextAttemptAt } from './attempt-times';

export async function setAutoRepay(user: AuthenticatedUser, loanId: number, enabled: boolean) {
  return inTransaction(async (trx) => {
    // Waits for an attempt that is running: it finishes as it started, and only later ones see the new setting.
    const loan = await lockCurrentLoan(trx, { id: loanId, user_id: user.id });
    if (!loan) {
      throw new NotFoundError('Loan');
    }
    if (enabled && outstandingOn(loan) <= 0) {
      throw new BusinessRuleError('LOAN_CLOSED', 'This loan is already fully repaid');
    }

    const now = clock.now();
    const unchanged = enabled && loan.auto_repay_enabled ? loan.auto_repay_next_attempt_at : null;
    const next = enabled ? (unchanged ?? nextAttemptAt(loan.schedule, now)) : null;
    await trx('loans').where({ id: loan.id }).update({ auto_repay_enabled: enabled, auto_repay_next_attempt_at: next });
    return { enabled, nextAttempt: describeAttempt(loan, next, now) };
  });
}

export async function listAttempts(user: AuthenticatedUser, loanId: number) {
  const loan = await db('loans').where({ id: loanId, user_id: user.id }).first('id');
  if (!loan) {
    throw new NotFoundError('Loan');
  }
  const rows = await db('auto_repay_attempts').where({ loan_id: loanId }).orderBy('scheduled_at', 'desc');
  return rows.map((row) => ({
    id: row.id,
    scheduledAt: row.scheduled_at,
    amountAttempted: row.amount_attempted,
    amountCollected: row.amount_collected,
    result: row.result,
    reason: row.reason,
  }));
}

/** What the dashboard needs to draw the toggle. Absent while the feature is off. */
export function presentAutoRepay(loan: LoanRow, now: Date = clock.now()) {
  if (!config.autoRepay.enabled) {
    return {};
  }
  const enabled = Boolean(loan.auto_repay_enabled);
  const next = (enabled && loan.auto_repay_next_attempt_at) || null;
  const { loan: current } = bringUpToDate(loan, now);
  const owing = outstandingOn(current) > 0;
  return {
    autoRepay: {
      enabled,
      nextAttempt: describeAttempt(loan, next, now),
      /** The first attempt if the borrower turned Auto-repay on now, for the confirmation. */
      preview: enabled || !owing ? null : describeAttempt(loan, nextAttemptAt(current.schedule, now), now),
      attemptInProgress: next !== null && next <= now,
    },
  };
}
