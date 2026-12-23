import { db } from '../db/knex';
import { logger } from '../lib/logger';

export async function markOverdueLoans(): Promise<number> {
  const due = () => db('loans').where('status', 'active').whereNotNull('next_due_date').whereRaw('next_due_date < NOW()');

  // One wide UPDATE locks the index and then the rows, the reverse of a repayment. Going row by row avoids holding both.
  let updated = 0;
  for (const { id } of await due().select<{ id: number }[]>('id')) {
    updated += await due().andWhere({ id }).update({ status: 'overdue' });
  }

  if (updated > 0) {
    logger.info({ updated }, 'loans marked overdue');
  }
  return updated;
}
