import { vi } from 'vitest';
import { createApp } from '../../src/app';
import * as ledger from '../../src/modules/wallets/ledger.repository';
import { closeConnections, createUserWithWallet, resetDatabase, walletBalance } from '../helpers/factories';
import { sendTransfer, walletDrift } from '../helpers/scenarios';

const failure = vi.hoisted(() => ({ ledger: false }));
vi.mock('../../src/modules/wallets/ledger.repository', async (importOriginal) => {
  const original = await importOriginal<typeof ledger>();
  return {
    ...original,
    insertLedgerEntries: (...args: Parameters<typeof original.insertLedgerEntries>) =>
      failure.ledger ? Promise.reject(new Error('ledger write failed')) : original.insertLedgerEntries(...args),
  };
});

const app = createApp();

describe('LP-101: wallet balances drift from the ledger', () => {
  beforeEach(async () => {
    failure.ledger = false;
    await resetDatabase();
  });
  afterAll(closeConnections);

  it('credits nobody when the transfer fails half way', async () => {
    const sender = await createUserWithWallet(20_000);
    const receiver = await createUserWithWallet(0);
    failure.ledger = true;

    const res = await sendTransfer(app, sender.token, 'lp101-rollback', { accountNumber: receiver.accountNumber, amount: 5_000 });

    expect(res.status).toBe(500);
    expect(await walletBalance(sender.user.walletId)).toBe(20_000);
    expect(await walletBalance(receiver.user.walletId)).toBe(0);
  });

  it('accepts every narration the API allows and keeps both wallets in step', async () => {
    const sender = await createUserWithWallet(20_000);
    const receiver = await createUserWithWallet(0);

    const res = await sendTransfer(app, sender.token, 'lp101-narration', {
      accountNumber: receiver.accountNumber,
      amount: 5_000,
      narration: 'n'.repeat(200),
    });

    expect(await walletDrift(receiver.user.walletId)).toBe(0);
    expect(await walletDrift(sender.user.walletId)).toBe(20_000);
    expect(res.status).toBe(201);
  });

  it('rounds the fee half up once and debits exactly what the ledger records', async () => {
    const sender = await createUserWithWallet(20_000);
    const receiver = await createUserWithWallet(0);

    const res = await sendTransfer(app, sender.token, 'lp101-rounding', { accountNumber: receiver.accountNumber, amount: 2_001 });

    expect(res.body.data.fee).toBe(10.01);
    expect(await walletBalance(sender.user.walletId)).toBe(17_988.99);
    expect(await walletDrift(sender.user.walletId)).toBe(20_000);
  });

  it('survives transfers in both directions at once', async () => {
    const a = await createUserWithWallet(50_000);
    const b = await createUserWithWallet(50_000);

    const results = await Promise.all(
      Array.from({ length: 12 }, (_, i) =>
        i % 2 === 0
          ? sendTransfer(app, a.token, `lp101-ab-${i}`, { accountNumber: b.accountNumber, amount: 1_000 })
          : sendTransfer(app, b.token, `lp101-ba-${i}`, { accountNumber: a.accountNumber, amount: 1_000 }),
      ),
    );

    expect(results.map((r) => r.status)).toEqual(Array(12).fill(201));
    expect(await walletDrift(a.user.walletId)).toBe(50_000);
    expect(await walletDrift(b.user.walletId)).toBe(50_000);
  });
});
