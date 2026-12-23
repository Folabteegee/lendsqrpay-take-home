import { db } from '../db/knex';
import { businessDate } from '../lib/dates';
import { logger } from '../lib/logger';

export async function markOverdueLoans(): Promise<number> {
  const today = businessDate();
  const updated = await moveLoans('active', 'overdue', '<', today);
  // Loans the old job marked on their due date, before the Lagos day had ended.
  const restored = await moveLoans('overdue', 'active', '>=', today);

  if (updated > 0 || restored > 0) {
    logger.info({ updated, restored }, 'loan statuses brought up to date');
  }
  return updated;
}

/** One wide UPDATE locks the index and then the rows, the reverse of a repayment. Going row by row avoids holding both. */
async function moveLoans(from: string, to: string, comparison: '<' | '>=', today: string): Promise<number> {
  const matching = () => db('loans').where('status', from).where('next_due_date', comparison, today);
  let moved = 0;
  for (const { id } of await matching().select<{ id: number }[]>('id')) {
    moved += await matching().andWhere({ id }).update({ status: to });
  }
  return moved;
}
