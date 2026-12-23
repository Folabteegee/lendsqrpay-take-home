import type { NextFunction, Request, Response } from 'express';
import type { ZodError, ZodType, z } from 'zod';
import { ValidationError } from '../lib/errors';

export function toValidationError(error: ZodError): ValidationError {
  return new ValidationError(error.issues.map((issue) => ({ path: issue.path.join('.'), message: issue.message })));
}

type Source = 'body' | 'query' | 'params';

export function validate(source: Source, schema: ZodType) {
  return (req: Request, _res: Response, next: NextFunction) => {
    const result = schema.safeParse(req[source]);
    if (!result.success) {
      next(toValidationError(result.error));
      return;
    }
    req.validated = { ...req.validated, [source]: result.data };
    next();
  };
}

export function input<S extends ZodType>(req: Request, source: Source, _schema: S): z.infer<S> {
  return req.validated?.[source] as z.infer<S>;
}
