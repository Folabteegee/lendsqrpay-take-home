import { db } from '../../db/knex';
import { BusinessRuleError, NotFoundError } from '../../lib/errors';
import { generateReference } from '../../lib/ids';
import { roundMoney } from '../../lib/money';
import type { AuthenticatedUser } from '../auth/auth.types';
import { insertLedgerEntries } from '../wallets/ledger.repository';
import {
  creditWallet,
  findWalletByAccountNumber,
  lockWalletById,
  setWalletBalance,
  type WalletRow,
} from '../wallets/wallet.repository';
import { calculateTransferFee } from './fees';
import type { CreateTransferInput } from './transfer.schemas';
import { clock } from '../../lib/clock';

export interface TransferReceipt {
  reference: string;
  amount: number;
  fee: number;
  totalDebited: number;
  recipient: { accountNumber: string };
  narration: string | null;
  balanceAfter: number;
  createdAt: string;
}

export async function createTransfer(user: AuthenticatedUser, input: CreateTransferInput): Promise<TransferReceipt> {
  const fee = calculateTransferFee(input.amount);
  const narration = input.narration || null;

  return db.transaction(async (trx) => {
    const recipient = await findWalletByAccountNumber(input.accountNumber, trx);
    // Always lock the lower id first, so two people paying each other at the same moment cannot deadlock.
    const locked = new Map<number, WalletRow>();
    for (const id of [...new Set([user.walletId, recipient?.id ?? user.walletId])].sort((a, b) => a - b)) {
      const wallet = await lockWalletById(id, trx);
      if (wallet) {
        locked.set(wallet.id, wallet);
      }
    }

    const sender = locked.get(user.walletId);
    if (!sender) {
      throw new NotFoundError('Wallet');
    }
    if (sender.status !== 'active') {
      throw new BusinessRuleError('WALLET_FROZEN', 'Your wallet is not active');
    }

    const receiver = recipient && locked.get(recipient.id);
    if (!receiver || receiver.status !== 'active') {
      throw new NotFoundError('Recipient account');
    }
    if (receiver.id === sender.id) {
      throw new BusinessRuleError('SELF_TRANSFER', 'You cannot transfer to your own wallet');
    }

    const totalDebit = roundMoney(input.amount + fee);
    if (sender.balance < totalDebit) {
      throw new BusinessRuleError('INSUFFICIENT_FUNDS', 'Your balance is too low for this transfer');
    }

    const reference = generateReference('TRF');
    const balanceAfter = roundMoney(sender.balance - totalDebit);

    await creditWallet(receiver.id, input.amount, trx);
    await setWalletBalance(sender.id, balanceAfter, trx);

    await insertLedgerEntries(
      [
        {
          wallet_id: sender.id,
          direction: 'debit',
          amount: roundMoney(input.amount),
          category: 'transfer_out',
          reference,
          counterparty_wallet_id: receiver.id,
          narration,
        },
        {
          wallet_id: sender.id,
          direction: 'debit',
          amount: fee,
          category: 'transfer_fee',
          reference,
          counterparty_wallet_id: null,
          narration: 'Transfer fee',
        },
        {
          wallet_id: receiver.id,
          direction: 'credit',
          amount: roundMoney(input.amount),
          category: 'transfer_in',
          reference,
          counterparty_wallet_id: sender.id,
          narration,
        },
      ],
      trx,
    );

    await trx('transfers').insert({
      reference,
      sender_wallet_id: sender.id,
      receiver_wallet_id: receiver.id,
      amount: input.amount,
      fee,
      narration,
      status: 'completed',
    });

    return {
      reference,
      amount: input.amount,
      fee,
      totalDebited: totalDebit,
      recipient: { accountNumber: receiver.account_number },
      narration,
      balanceAfter,
      createdAt: clock.now().toISOString(),
    };
  });
}
