import type { Request } from 'express';
import rateLimit from 'express-rate-limit';
import { env } from '../../env.js';

/**
 * NFR-2 - brute-force protection.
 *
 * The first limiter counts attempts per client address. That alone is not
 * enough: someone with many addresses can guess one account's password, then its
 * six-digit code, at 10 tries per address. So a second limiter counts FAILED
 * attempts per account, wherever they come from. Successful requests are not
 * counted, so a real user is not locked out by their own sign-ins; an attacker
 * can still make an account wait out a window, which is the usual trade.
 *
 * The counters live in this process's memory: a restart clears them, and two API
 * instances count separately. Put a shared store behind them before scaling out.
 */

const WINDOW_MS = 15 * 60 * 1000;
const MESSAGE = { error: { code: 'rate_limited', message: 'Too many attempts. Try again shortly.' } };

/** Per client address; every sign-in and invite request counts. */
export const loginLimiter = rateLimit({
  windowMs: WINDOW_MS,
  limit: env.isTest ? 1000 : 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: MESSAGE,
});

const emailOf = (req: Request): string => {
  const email = (req.body as { email?: unknown } | undefined)?.email;
  return typeof email === 'string' && email.length < 255 ? email.trim().toLowerCase() : 'unknown';
};

/** Per account (by the email typed); only failed attempts count. */
export const accountFailureLimiter = rateLimit({
  windowMs: WINDOW_MS,
  limit: env.isTest ? 1000 : 10,
  standardHeaders: true,
  legacyHeaders: false,
  skipSuccessfulRequests: true,
  keyGenerator: (req) => `acct:${emailOf(req)}`,
  message: MESSAGE,
});

/**
 * For routes that re-check a secret on a signed-in user (password change,
 * two-factor setup, email change, token creation): a hijacked session must not
 * be able to guess the password at the speed of the server. Keyed by user.
 */
export const sensitiveLimiter = rateLimit({
  windowMs: WINDOW_MS,
  limit: env.isTest ? 1000 : 10,
  standardHeaders: true,
  legacyHeaders: false,
  skipSuccessfulRequests: true,
  keyGenerator: (req) => `user:${req.user?.id ?? 'anonymous'}`,
  message: MESSAGE,
});
