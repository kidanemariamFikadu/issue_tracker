import type { NextFunction, Request, Response } from 'express';
import { MulterError } from 'multer';
import { Prisma } from '@prisma/client';
import { ZodError } from 'zod';
import { AppError } from '../lib/errors.js';
import { env } from '../env.js';
import { MAX_FILES } from '../domain/uploads.js';

export function notFoundHandler(_req: Request, res: Response) {
  res.status(404).json({ error: { code: 'not_found', message: 'No such endpoint.' } });
}

export function errorHandler(
  error: unknown,
  _req: Request,
  res: Response,
  _next: NextFunction,
): void {
  if (error instanceof AppError) {
    res
      .status(error.status)
      .json({ error: { code: error.code, message: error.message, details: error.details } });
    return;
  }

  if (error instanceof ZodError) {
    res.status(422).json({
      error: {
        code: 'validation_failed',
        message: 'Please correct the highlighted fields.',
        details: error.issues.map((i) => ({ field: i.path.join('.'), message: i.message })),
      },
    });
    return;
  }

  if (error instanceof MulterError) {
    const message =
      error.code === 'LIMIT_FILE_SIZE'
        ? 'That file is larger than the 50 MB maximum.'
        : error.code === 'LIMIT_FILE_COUNT' || error.code === 'LIMIT_UNEXPECTED_FILE'
          ? `You can attach at most ${MAX_FILES} files.`
          : 'That upload could not be accepted.';
    res.status(422).json({ error: { code: 'upload_rejected', message } });
    return;
  }

  if (error instanceof Prisma.PrismaClientKnownRequestError) {
    if (error.code === 'P2002') {
      const target = (error.meta?.target as string[] | undefined)?.join(', ');
      res.status(409).json({
        error: {
          code: 'conflict',
          message: target ? `That ${target} is already in use.` : 'That value is already in use.',
        },
      });
      return;
    }
    if (error.code === 'P2025' || error.code === 'P2003') {
      res
        .status(404)
        .json({ error: { code: 'not_found', message: 'That record no longer exists.' } });
      return;
    }
  }

  console.error('[unhandled]', error);
  res.status(500).json({
    error: {
      code: 'server_error',
      message: 'Something went wrong on our side.',
      ...(env.isProduction ? {} : { details: String(error) }),
    },
  });
}
