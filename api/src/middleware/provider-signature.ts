import { createHmac, timingSafeEqual } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { config } from '../config';
import { UnauthorizedError } from '../lib/errors';
import { logger } from '../lib/logger';

/** Checks X-Provider-Signature: sha512=<hex>, an HMAC-SHA512 of the raw body. */
export function verifyProviderSignature(req: Request, _res: Response, next: NextFunction): void {
  const secret = config.webhooks.providerSecret;
  if (!secret) {
    // config refuses to start in production without the secret, so this is only reachable in development and tests.
    logger.warn('PROVIDER_WEBHOOK_SECRET is not set, accepting an unverified funding webhook');
    next();
    return;
  }
  const expected = Buffer.from(`sha512=${createHmac('sha512', secret).update(req.rawBody ?? '').digest('hex')}`);
  const received = Buffer.from(req.header('x-provider-signature') ?? '');
  if (received.length !== expected.length || !timingSafeEqual(received, expected)) {
    next(new UnauthorizedError('Invalid webhook signature'));
    return;
  }
  next();
}
