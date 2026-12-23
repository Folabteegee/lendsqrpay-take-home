import type { Knex } from 'knex';
import { db } from '../../db/knex';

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
  await conn('ledger_entries').insert(entries);
}

export interface LedgerPageQuery {
  walletId: number;
  page: number;
  limit: number;
  sort: string;
}

export async function listLedgerEntries({ walletId, page, limit, sort }: LedgerPageQuery) {
  const rows = await db<LedgerEntryRow>('ledger_entries as le')
    .where('le.wallet_id', walletId)
    .orderByRaw(`le.created_at ${sort}, le.id ${sort}`)
    .limit(limit)
    .offset((page - 1) * limit)
    .select(
      'le.id',
      'le.direction',
      'le.amount',
      'le.category',
      'le.reference',
      'le.counterparty_wallet_id',
      'le.narration',
      'le.created_at',
    );

  const countRow = await db('ledger_entries').where('wallet_id', walletId).count<{ total: number }[]>({ total: '*' });

  return { rows, total: Number(countRow[0]?.total ?? 0) };
}
