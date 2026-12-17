import type { NextFunction, Request, Response } from 'express';
import jwt from 'jsonwebtoken';
import crypto from 'node:crypto';
import type { Role } from '@prisma/client';
import { env } from '../env.js';
import { prisma } from '../prisma.js';
import { forbidden, unauthorized } from '../lib/errors.js';
import { can, type Permission } from '../domain/permissions.js';
import { hasSecondFactor, mustEnrollSecondFactor } from '../domain/second-factor.js';

export type AuthUser = {
  id: string;
  name: string;
  email: string;
  role: Role;
  /** NFR-2 - a confirmed authenticator app or at least one passkey (domain/second-factor.ts). */
  twoFactorConfirmed: boolean;
  /** NFR-2 - the role requires two-factor and the account has none yet. */
  mustEnrollTwoFactor: boolean;
};

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      user?: AuthUser;
      /** Set when the caller authenticated with a personal API token (FR-11.1). */
      viaApiToken?: boolean;
    }
  }
}

export const AUTH_COOKIE = 'it_session';

export function signSessionToken(payload: { sub: string; sid: string }): string {
  return jwt.sign(payload, env.JWT_SECRET, {
    algorithm: 'HS256',
    expiresIn: env.JWT_TTL,
  } as jwt.SignOptions);
}

export const hashToken = (raw: string) => crypto.createHash('sha256').update(raw).digest('hex');

/**
 * Chapter 2 / NFR-2 - every route requires an authenticated, verified, active
 * session. An inactive user cannot sign in, and a session already issued stops
 * working the moment the account is deactivated or the session is revoked.
 */
export async function authenticate(req: Request, _res: Response, next: NextFunction) {
  try {
    const bearer = req.headers.authorization?.startsWith('Bearer ')
      ? req.headers.authorization.slice(7)
      : undefined;
    const cookie = (req.cookies?.[AUTH_COOKIE] as string | undefined) ?? undefined;

    // FR-11.1 - a personal API token acts as the user who created it, with that role.
    if (bearer?.startsWith('it_')) {
      const token = await prisma.apiToken.findUnique({
        where: { tokenHash: hashToken(bearer) },
        include: { user: { include: withPasskeyCount } },
      });
      if (!token || token.revokedAt) throw unauthorized('This API token is not valid.');
      assertUsable(token.user);
      await prisma.apiToken.update({
        where: { id: token.id },
        data: { lastUsedAt: new Date() },
      });
      req.user = toAuthUser(token.user);
      req.viaApiToken = true;
      return next();
    }

    const raw = bearer ?? cookie;
    if (!raw) throw unauthorized();

    let claims: { sub: string; sid: string };
    try {
      // Pinned to HS256: never accept whatever algorithm the token claims.
      claims = jwt.verify(raw, env.JWT_SECRET, { algorithms: ['HS256'] }) as {
        sub: string;
        sid: string;
      };
    } catch {
      throw unauthorized('Your session has expired. Please sign in again.');
    }

    const session = await prisma.session.findUnique({
      where: { id: claims.sid },
      include: { user: { include: withPasskeyCount } },
    });
    if (!session || session.revokedAt || session.expiresAt < new Date()) {
      throw unauthorized('Your session has expired. Please sign in again.');
    }
    assertUsable(session.user);

    req.user = toAuthUser(session.user);
    // Best-effort activity stamp; never blocks the request.
    void prisma.session
      .update({ where: { id: session.id }, data: { lastSeenAt: new Date() } })
      .catch(() => undefined);

    return next();
  } catch (error) {
    return next(error);
  }
}

function assertUsable(user: {
  status: string;
  deletedAt: Date | null;
  emailVerifiedAt: Date | null;
}) {
  if (user.deletedAt) throw unauthorized('This account no longer exists.');
  if (user.status !== 'active') throw forbidden('This account is inactive.');
  if (!user.emailVerifiedAt) throw forbidden('Please verify your email address first.');
}

/** The passkey count rides along with the user, so the two-factor check needs no extra query. */
const withPasskeyCount = { _count: { select: { passkeys: true } } } as const;

function toAuthUser(u: {
  id: string;
  name: string;
  email: string;
  role: Role;
  twoFactorConfirmedAt: Date | null;
  _count: { passkeys: number };
}): AuthUser {
  const factors = { twoFactorConfirmedAt: u.twoFactorConfirmedAt, passkeyCount: u._count.passkeys };
  return {
    id: u.id,
    name: u.name,
    email: u.email,
    role: u.role,
    twoFactorConfirmed: hasSecondFactor(factors),
    mustEnrollTwoFactor: mustEnrollSecondFactor(u.role, factors),
  };
}

/** NFR-2 - 2FA is required for admins and developers before they reach the app. */
export function requireTwoFactor(req: Request, _res: Response, next: NextFunction) {
  const user = req.user;
  if (!user) return next(unauthorized());
  if (user.mustEnrollTwoFactor) {
    return next(
      forbidden('Two-factor authentication must be enabled on your account before you continue.'),
    );
  }
  return next();
}

/**
 * NFR-2 - server-side permission gate. Used on every write action, admin page
 * and API endpoint, regardless of what the UI shows.
 */
export function requirePermission(...permissions: Permission[]) {
  return (req: Request, _res: Response, next: NextFunction) => {
    const user = req.user;
    if (!user) return next(unauthorized());
    const granted = permissions.some((p) => can(user.role, p));
    if (!granted) return next(forbidden());
    return next();
  };
}

export function currentUser(req: Request): AuthUser {
  if (!req.user) throw unauthorized();
  return req.user;
}
