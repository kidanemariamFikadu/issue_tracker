import type { NextFunction, Request, Response } from 'express';
import { env } from '../env.js';
import { forbidden } from '../lib/errors.js';

/**
 * Cross-site request forgery.
 *
 * The session lives in a SameSite=Lax cookie, which already stops the common
 * case. This adds the check that does not depend on the browser: a write that a
 * browser sends from some other site carries that site's Origin, and is refused.
 * A request with no Origin (a script using an API token, curl, a server-to-server
 * call, a test) is not a browser cross-site request and passes.
 *
 * Not applied to /api/embed: that surface authenticates with an app key and an
 * identity token in headers, never the cookie, and does its own origin handling.
 */
const SAFE = new Set(['GET', 'HEAD', 'OPTIONS']);

const normalise = (origin: string) => origin.replace(/\/+$/, '').toLowerCase();

export function sameOriginWrites(req: Request, _res: Response, next: NextFunction) {
  if (SAFE.has(req.method)) return next();
  const origin = req.headers.origin;
  if (origin && normalise(origin) !== normalise(env.WEB_ORIGIN)) {
    return next(forbidden('This request came from another site and was refused.'));
  }
  return next();
}

/** Personal API tokens cannot manage the account's own credentials. */
export function notViaApiToken(req: Request, _res: Response, next: NextFunction) {
  if (req.viaApiToken) {
    return next(forbidden('This action needs you to be signed in, not an API token.'));
  }
  return next();
}
