import type { NextFunction, Request, Response } from 'express';
import { AppError } from '../lib/errors';
import { logger } from '../lib/logger';

export function presentError(error: AppError, requestId: unknown) {
  return { error: { code: error.code, message: error.message, details: error.details, requestId } };
}

export function notFoundHandler(req: Request, res: Response): void {
  res.status(404).json({ error: { code: 'ROUTE_NOT_FOUND', message: `${req.method} ${req.path} not found` } });
}

export function errorHandler(error: unknown, req: Request, res: Response, _next: NextFunction): void {
  if (error instanceof AppError) {
    res.status(error.status).json(presentError(error, req.id));
    return;
  }

  if (isBodyParserError(error)) {
    res.status(400).json({ error: { code: 'MALFORMED_BODY', message: 'Request body is not valid JSON', requestId: req.id } });
    return;
  }

  logger.error({ err: error, requestId: req.id, path: req.path }, 'unhandled error');
  res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: 'Something went wrong', requestId: req.id } });
}

function isBodyParserError(error: unknown): boolean {
  return typeof error === 'object' && error !== null && (error as { type?: string }).type === 'entity.parse.failed';
}
