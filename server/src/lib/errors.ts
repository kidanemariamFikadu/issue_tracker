export class AppError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly code: string = 'error',
    readonly details?: unknown,
  ) {
    super(message);
    this.name = 'AppError';
  }
}

export const badRequest = (message: string, details?: unknown) =>
  new AppError(400, message, 'bad_request', details);

export const unauthorized = (message = 'Authentication required.') =>
  new AppError(401, message, 'unauthenticated');

/** NFR-2: every write action and admin page checks the role on the server. */
export const forbidden = (message = 'You are not allowed to do that.') =>
  new AppError(403, message, 'forbidden');

export const notFound = (message = 'Not found.') => new AppError(404, message, 'not_found');

export const conflict = (message: string, details?: unknown) =>
  new AppError(409, message, 'conflict', details);

export const unprocessable = (message: string, details?: unknown) =>
  new AppError(422, message, 'unprocessable', details);
