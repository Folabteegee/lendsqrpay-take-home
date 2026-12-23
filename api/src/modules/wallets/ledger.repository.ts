import type { Knex } from 'knex';
import { db } from '../../db/knex';
import { clock } from '../../lib/clock';

export type LedgerCategory =
  | 'funding'
  | 'transfer_in'
  | 'transfer_out'
  | 'transfer_fee'
  | 'loan_disbursement'
  | 'loan_repayment';

export interface LedgerEntryInput {
  wallet_id: number;
  direction: 'credit' | 'debit';
  amount: number;
  category: LedgerCategory;
  reference: string;
  counterparty_wallet_id?: number | null;
  narration?: string | null;
}

export interface LedgerEntryRow extends Required<LedgerEntryInput> {
  id: number;
  created_at: Date;
}

export async function insertLedgerEntries(entries: LedgerEntryInput[], conn: Knex.Transaction): Promise<void> {
  if (entries.length === 0) {
    return;
  }
  const createdAt = clock.now();
  await conn('ledger_entries').insert(entries.map((entry) => ({ ...entry, created_at: createdAt })));
}

export interface LedgerPageQuery {
  walletId: number;
  page: number;
  limit: number;
  sort: 'asc' | 'desc';
}

export async function listLedgerEntries({ walletId, page, limit, sort }: LedgerPageQuery) {
  // Finding the page touches only the index, so deep pages do not read every row they skip.
  const ids = db('ledger_entries')
    .where('wallet_id', walletId)
    .orderBy([
      { column: 'created_at', order: sort },
      { column: 'id', order: sort },
    ])
    .limit(limit)
    .offset((page - 1) * limit)
    .select('id')
    .as('page');

  const [rows, countRow] = await Promise.all([
    db<LedgerEntryRow>('ledger_entries as le')
      .join(ids, 'page.id', 'le.id')
      .select(
        'le.id',
        'le.direction',
        'le.amount',
        'le.category',
        'le.reference',
        'le.counterparty_wallet_id',
        'le.narration',
        'le.created_at',
      ),
    db('ledger_entries').where('wallet_id', walletId).count<{ total: number }[]>({ total: '*' }),
  ]);

  const direction = sort === 'asc' ? 1 : -1;
  rows.sort((a, b) => direction * (a.created_at.getTime() - b.created_at.getTime() || a.id - b.id)); // a join has no order
  return { rows, total: Number(countRow[0]?.total ?? 0) };
}
