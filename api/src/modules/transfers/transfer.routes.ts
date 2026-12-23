import { Router } from 'express';
import { ValidationError } from '../../lib/errors';
import { requireUser } from '../../middleware/authenticate';
import { presentError } from '../../middleware/error-handler';
import { rateLimit } from '../../middleware/rate-limit';
import { toValidationError } from '../../middleware/validate';
import { hashRequest } from '../idempotency/idempotency.repository';
import { runIdempotent } from '../idempotency/idempotency.service';
import { createTransferSchema, idempotencyKeySchema } from './transfer.schemas';
import { createTransfer } from './transfer.service';

export const transferRouter = Router();

transferRouter.post(
  '/',
  rateLimit({ name: 'transfers', limit: 30, windowSeconds: 60, key: (req) => String(req.user?.id) }),
  async (req, res) => {
    const user = requireUser(req);
    const parsedKey = idempotencyKeySchema.safeParse(req.header('idempotency-key'));
    if (!parsedKey.success) {
      throw new ValidationError([{ path: 'Idempotency-Key', message: 'A valid Idempotency-Key header is required' }]);
    }

    // The body is validated inside the idempotent section because a 422 must be replayed too, requestId included.
    const body = createTransferSchema.safeParse(req.body);
    const response = await runIdempotent({
      userId: user.id,
      key: parsedKey.data,
      requestHash: hashRequest(body.success ? body.data : (req.body ?? null)),
      execute: async (trx) => {
        if (!body.success) {
          throw toValidationError(body.error);
        }
        return { status: 201, body: { data: await createTransfer(user, body.data, trx) } };
      },
      presentError: (error) => presentError(error, req.id),
    });

    if (response.replayed) {
      res.setHeader('Idempotent-Replayed', 'true');
    }
    res.status(response.status).json(response.body);
  },
);
