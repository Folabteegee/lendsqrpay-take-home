import type { NextFunction, Request, Response } from 'express';
import { config } from '../config';
import { NotFoundError } from '../lib/errors';

/** While the flag is off the feature's endpoints do not exist. */
export function requireAutoRepay(_req: Request, _res: Response, next: NextFunction): void {
  next(config.autoRepay.enabled ? undefined : new NotFoundError('Auto-repay'));
}
