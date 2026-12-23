import { Router } from 'express';
import { z } from 'zod';
import { authenticate, requireUser } from '../../middleware/authenticate';
import { requireAutoRepay } from '../../middleware/feature';
import { input, validate } from '../../middleware/validate';
import { listNotifications } from './notification.service';

const querySchema = z.object({ limit: z.coerce.number().int().min(1).max(100).default(50) });

export const notificationRouter = Router();

notificationRouter.get('/', authenticate, requireAutoRepay, validate('query', querySchema), async (req, res) => {
  const { limit } = input(req, 'query', querySchema);
  res.json({ data: await listNotifications(requireUser(req).id, limit) });
});
