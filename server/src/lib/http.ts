import type { NextFunction, Request, RequestHandler, Response } from 'express';

/** Wraps an async handler so a rejected promise reaches the error middleware. */
export function handler(
  fn: (req: Request, res: Response, next: NextFunction) => Promise<unknown>,
): RequestHandler {
  return (req, res, next) => {
    void fn(req, res, next).catch(next);
  };
}

/**
 * FR-4.5 - any cell starting with =, +, - or @ is escaped so a spreadsheet does
 * not run it as a formula (closes GAP-11). Tab and carriage return are also
 * treated as triggers, since Excel strips leading whitespace before parsing.
 */
export function csvCell(value: unknown): string {
  if (value == null) return '';
  let text = String(value);
  if (/^ *[=+\-@\t\r\n]/.test(text)) text = `'${text}`;
  return `"${text.replace(/"/g, '""')}"`;
}

export function csvRow(values: unknown[]): string {
  return values.map(csvCell).join(',');
}

export type Paginated<T> = {
  data: T[];
  meta: { page: number; perPage: number; total: number; lastPage: number };
};

export function paginated<T>(
  data: T[],
  total: number,
  page: number,
  perPage: number,
): Paginated<T> {
  return {
    data,
    meta: { page, perPage, total, lastPage: Math.max(1, Math.ceil(total / perPage)) },
  };
}
