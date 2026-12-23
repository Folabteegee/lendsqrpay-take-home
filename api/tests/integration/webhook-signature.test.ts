import { createHmac } from 'node:crypto';
import request from 'supertest';
import { createApp } from '../../src/app';
import { config } from '../../src/config';
import { closeConnections, createUserWithWallet, resetDatabase, walletBalance } from '../helpers/factories';

const app = createApp();
const webhooks = config.webhooks as { providerSecret: string };
const SECRET = 'provider-test-secret';

describe('funding webhook signature', () => {
  beforeEach(async () => {
    webhooks.providerSecret = SECRET;
    await resetDatabase();
  });
  afterEach(() => {
    webhooks.providerSecret = '';
  });
  afterAll(closeConnections);

  const post = (raw: string, signature?: string) => {
    const req = request(app).post('/webhooks/funding').set('Content-Type', 'application/json');
    return (signature ? req.set('X-Provider-Signature', signature) : req).send(raw);
  };
  const payload = (accountNumber: string) =>
    // Odd spacing on purpose: the HMAC covers the raw bytes, not re-serialised JSON.
    `{ "event": "collection.successful",  "data": {"reference":"COL-SIG-1","accountNumber":"${accountNumber}","amount":1500.50,"currency":"NGN","paidAt":"2025-06-01T10:00:00.000Z"} }`;

  it('refuses unsigned and wrongly signed calls', async () => {
    const owner = await createUserWithWallet(0);
    const raw = payload(owner.accountNumber);
    expect((await post(raw)).status).toBe(401);
    expect((await post(raw, 'sha512=deadbeef')).status).toBe(401);
    expect(await walletBalance(owner.user.walletId)).toBe(0);
  });

  it('accepts a signature over the raw body', async () => {
    const owner = await createUserWithWallet(0);
    const raw = payload(owner.accountNumber);
    const res = await post(raw, `sha512=${createHmac('sha512', SECRET).update(raw).digest('hex')}`);
    expect(res.status).toBe(200);
    expect(await walletBalance(owner.user.walletId)).toBe(1_500.5);
  });
});
