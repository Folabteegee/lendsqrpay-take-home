import type { Knex } from 'knex';
import { db, type Executor } from '../../db/knex';

export interface WalletRow {
  id: number;
  user_id: number;
  account_number: string;
  balance: number;
  currency: string;
  status: 'active' | 'frozen';
  created_at: Date;
  updated_at: Date;
}

export function findWalletById(id: number, conn: Executor = db) {
  return conn<WalletRow>('wallets').where({ id }).first();
}

export function lockWalletById(id: number, conn: Executor) {
  return conn<WalletRow>('wallets').where({ id }).forUpdate().first();
}

export function findWalletByAccountNumber(accountNumber: string, conn: Executor = db) {
  return conn<WalletRow>('wallets').where({ account_number: accountNumber }).first();
}

export async function creditWallet(id: number, amount: number, conn: Knex.Transaction): Promise<void> {
  await conn('wallets').where({ id }).increment('balance', amount);
}

export async function setWalletBalance(id: number, balance: number, conn: Knex.Transaction): Promise<void> {
  await conn('wallets').where({ id }).update({ balance });
}

export interface WalletOwner {
  wallet_id: number;
  first_name: string;
  last_name: string;
  account_number: string;
}

export function findWalletOwners(walletIds: number[], conn: Executor = db): Promise<WalletOwner[]> {
  return conn('wallets as w')
    .join('users as u', 'u.id', 'w.user_id')
    .whereIn('w.id', walletIds)
    .select('w.id as wallet_id', 'u.first_name', 'u.last_name', 'w.account_number');
}
