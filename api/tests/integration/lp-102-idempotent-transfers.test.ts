import { createApp } from '../../src/app';
import { db } from '../../src/db/knex';
import { clock } from '../../src/lib/clock';
import { closeConnections, createUserWithWallet, resetDatabase, walletBalance } from '../helpers/factories';
import { sendTransfer } from '../helpers/scenarios';

const app = createApp();
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe('LP-102: a retried transfer debits twice', () => {
  beforeEach(resetDatabase);
  afterEach(() => clock.unfreeze());
  afterAll(closeConnections);

  it('executes once when the same request arrives several times together', async () => {
    const sender = await createUserWithWallet(20_000);
    const receiver = await createUserWithWallet(0);
    const send = () => sendTransfer(app, sender.token, 'lp102-double-tap', { accountNumber: receiver.accountNumber, amount: 1_000 });

    const results = await Promise.all([send(), send(), send(), send(), send()]);

    expect(await db('transfers').count({ n: '*' }).first()).toEqual({ n: 1 });
    expect(await walletBalance(sender.user.walletId)).toBe(18_990);
    for (const res of results) {
      expect([201, 409]).toContain(res.status);
      if (res.status === 409) expect(res.body.error.code).toBe('IDEMPOTENCY_REQUEST_IN_PROGRESS');
    }
  });

  it('answers 409 while the first request is still running', async () => {
    const sender = await createUserWithWallet(20_000);
    const receiver = await createUserWithWallet(0);
    const send = () => sendTransfer(app, sender.token, 'lp102-in-progress', { accountNumber: receiver.accountNumber, amount: 1_000 });

    const blocker = await db.transaction();
    await blocker('wallets').where({ id: sender.user.walletId }).forUpdate().first();
    const first = send().then((res) => res);
    await wait(300);
    const second = send().then((res) => res);
    const winner = await Promise.race([second, wait(1_500).then(() => null)]);
    await blocker.commit();

    expect((await first).status).toBe(201);
    await second;
    expect(winner?.status).toBe(409);
    expect(winner?.body.error.code).toBe('IDEMPOTENCY_REQUEST_IN_PROGRESS');
  });

  it('replays business and validation errors exactly', async () => {
    const sender = await createUserWithWallet(500);
    const receiver = await createUserWithWallet(0);

    const poor = () => sendTransfer(app, sender.token, 'lp102-poor-0001', { accountNumber: receiver.accountNumber, amount: 1_000 });
    const first = await poor();
    await db('wallets').where({ id: sender.user.walletId }).update({ balance: 50_000 });
    const second = await poor();
    expect(first.status).toBe(422);
    expect(second.status).toBe(422);
    expect(second.body).toEqual(first.body);

    const invalid = () => sendTransfer(app, sender.token, 'lp102-invalid-01', { accountNumber: receiver.accountNumber, amount: 1 });
    const a = await invalid();
    const b = await invalid();
    expect(a.status).toBe(422);
    expect(b.body).toEqual(a.body);
  });

  it('rejects the key with a different body', async () => {
    const sender = await createUserWithWallet(20_000);
    const receiver = await createUserWithWallet(0);
    await sendTransfer(app, sender.token, 'lp102-reused-01', { accountNumber: receiver.accountNumber, amount: 1_000 });
    const res = await sendTransfer(app, sender.token, 'lp102-reused-01', { accountNumber: receiver.accountNumber, amount: 2_000 });
    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe('IDEMPOTENCY_KEY_REUSED');
  });

  it('forgets the key after 24 hours on the business clock', async () => {
    const sender = await createUserWithWallet(20_000);
    const receiver = await createUserWithWallet(0);
    const send = () => sendTransfer(app, sender.token, 'lp102-expiry-01', { accountNumber: receiver.accountNumber, amount: 1_000 });
    const start = Date.now();
    clock.freeze(new Date(start));
    const first = await send();
    clock.freeze(new Date(start + 23 * 3_600_000));
    expect((await send()).body).toEqual(first.body);
    // The access token must outlive this jump: tokens use real time, only business time moves.
    clock.freeze(new Date(start + 25 * 3_600_000));
    const later = await send();
    expect(later.status).toBe(201);
    expect(later.body.data.reference).not.toBe(first.body.data.reference);
  });
});
