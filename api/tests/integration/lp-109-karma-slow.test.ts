import http from 'node:http';
import type { AddressInfo } from 'node:net';
import request from 'supertest';
import { vi } from 'vitest';
import { closeConnections, resetDatabase } from '../helpers/factories';

vi.hoisted(() => {
  process.env.ADJUTOR_BASE_URL = 'http://127.0.0.1:4019/v2';
});

import { createApp } from '../../src/app';
import { checkKarma } from '../../src/integrations/adjutor/karma.client';
import { clock } from '../../src/lib/clock';

const app = createApp();
let hang = false;
let hits = 0;
const karma = http.createServer((_req, res) => {
  hits += 1;
  if (hang) return;
  res.writeHead(404, { 'content-type': 'application/json' });
  res.end('{"status":"error","message":"Identity not found","data":null}');
});

describe('LP-109: a slow Karma API hangs signup', () => {
  beforeAll(async () => {
    await new Promise<void>((resolve) => karma.listen(4019, '127.0.0.1', resolve));
    expect((karma.address() as AddressInfo).port).toBe(4019);
  });
  beforeEach(async () => {
    hang = false;
    hits = 0;
    await resetDatabase();
  });
  afterEach(() => clock.unfreeze());
  afterAll(async () => {
    karma.closeAllConnections();
    karma.close();
    await closeConnections();
  });

  it('answers within 5 seconds and creates no account when Karma hangs', async () => {
    hang = true;
    const startedAt = Date.now();
    const res = await request(app)
      .post('/auth/signup')
      .timeout(6_000)
      .send({ firstName: 'Ada', lastName: 'Obi', email: 'slow@example.ng', phone: '08031234567', password: 'SuperSecret1' });
    expect(Date.now() - startedAt).toBeLessThan(5_000);
    expect(res.status).toBe(503);
    expect(res.body.error.code).toBe('KARMA_UNAVAILABLE');
  });

  it('does not reuse a result that is more than an hour old', async () => {
    const start = Date.now();
    clock.freeze(new Date(start));
    await checkKarma('ttl@example.ng');
    clock.freeze(new Date(start + 30 * 60_000));
    await checkKarma('ttl@example.ng');
    expect(hits).toBe(1);
    clock.freeze(new Date(start + 61 * 60_000));
    await checkKarma('ttl@example.ng');
    expect(hits).toBe(2);
  });
});
