import type { NextFunction, Request, Response } from 'express';
import { MulterError } from 'multer';
import { Prisma } from '@prisma/client';
import { ZodError } from 'zod';
import { AppError } from '../lib/errors.js';
import { AVATAR_MAX_BYTES, MAX_FILES, MAX_UPLOAD_BYTES } from '../domain/uploads.js';

export function notFoundHandler(_req: Request, res: Response) {
  res.status(404).json({ error: { code: 'not_found', message: 'No such endpoint.' } });
}

/**
 * body-parser (express.json / urlencoded) fails with an http-errors object that
 * carries a `type` such as 'entity.parse.failed' or 'entity.too.large', a 4xx
 * status and, for a parse failure, the raw `body` it could not read.
 */
function isBodyParserError(error: unknown): error is Error & { type: string; status: number } {
  if (!(error instanceof Error)) return false;
  const e = error as Error & { type?: unknown; status?: unknown };
  return (
    typeof e.type === 'string' &&
    typeof e.status === 'number' &&
    e.status >= 400 &&
    e.status < 500
  );
}

/**
 * NFR-10 / NFR-2 - what an unexpected failure may put in the log: the error's
 * name and code and where it was thrown, never its message or properties. A
 * message can quote what the client sent (a Prisma validation error prints the
 * query arguments, a parse error the raw body), and incident text and personal
 * data must not reach application logs.
 */
export function safeErrorSummary(error: unknown): string {
  if (!(error instanceof Error)) return `non-error value (${typeof error})`;
  const code = (error as { code?: unknown }).code;
  const frames = (error.stack ?? '')
    .split('\n')
    .filter((line) => /^\s+at\s/.test(line))
    .slice(0, 10)
    .join('\n');
  return `${error.name}${typeof code === 'string' ? ` ${code}` : ''}${frames ? `\n${frames}` : ''}`;
}

export function errorHandler(
  error: unknown,
  req: Request,
  res: Response,
  _next: NextFunction,
): void {
  /**
   * A malformed or oversized request body is the client's mistake, not ours:
   * answer 400 and log nothing, since the error object holds the body itself.
   * This covers every router, /api/embed included.
   */
  if (isBodyParserError(error)) {
    res.status(400).json({
      error: {
        code: 'bad_request',
        message:
          error.type === 'entity.too.large'
            ? 'The request body is too large.'
            : 'The request body could not be read.',
      },
    });
    return;
  }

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
    /**
     * Multer enforces its ceiling before the route sees the file, so the
     * message has to come from here. The two upload routes have very different
     * limits — 50 MB for an issue attachment, 2 MB for a profile photo — and
     * quoting the wrong one just confuses whoever hit it. The field name says
     * which route it was.
     */
    const isAvatar = error.field === 'photo';
    const limitMb = isAvatar ? AVATAR_MAX_BYTES / (1024 * 1024) : MAX_UPLOAD_BYTES / (1024 * 1024);

    const message =
      error.code === 'LIMIT_FILE_SIZE'
        ? isAvatar
          ? `That image is larger than the ${limitMb} MB maximum for a profile photo.`
          : `That file is larger than the ${limitMb} MB maximum.`
        : error.code === 'LIMIT_FILE_COUNT' || error.code === 'LIMIT_UNEXPECTED_FILE'
          ? isAvatar
            ? 'Upload one image at a time.'
            : `You can attach at most ${MAX_FILES} files.`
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
    // P2023 - inconsistent column data, e.g. `/api/issues/not-a-uuid`. The id
    // cannot name a record, so it is a 404 and not a server fault.
    if (error.code === 'P2025' || error.code === 'P2003' || error.code === 'P2023') {
      res
        .status(404)
        .json({ error: { code: 'not_found', message: 'That record no longer exists.' } });
      return;
    }
  }

  console.error(`[unhandled] ${req.method} ${req.baseUrl}${req.path}: ${safeErrorSummary(error)}`);
  res.status(500).json({
    error: {
      code: 'server_error',
      message: 'Something went wrong on our side.',
    },
  });
}
