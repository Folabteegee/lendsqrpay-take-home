import { Router } from 'express';
import { requireUser } from '../../middleware/authenticate';
import { requireAutoRepay } from '../../middleware/feature';
import { input, validate } from '../../middleware/validate';
import { autoRepaySchema, loanIdParamsSchema } from '../loans/loan.schemas';
import * as autoRepay from './auto-repay.service';

/** Mounted under /loans, after authentication. */
export const autoRepayRouter = Router();

autoRepayRouter.put(
  '/:id/auto-repay',
  requireAutoRepay,
  validate('params', loanIdParamsSchema),
  validate('body', autoRepaySchema),
  async (req, res) => {
    const { id } = input(req, 'params', loanIdParamsSchema);
    const { enabled } = input(req, 'body', autoRepaySchema);
    res.json({ data: await autoRepay.setAutoRepay(requireUser(req), id, enabled) });
  },
);

autoRepayRouter.get('/:id/auto-repay/attempts', requireAutoRepay, validate('params', loanIdParamsSchema), async (req, res) => {
  const { id } = input(req, 'params', loanIdParamsSchema);
  res.json({ data: await autoRepay.listAttempts(requireUser(req), id) });
});
