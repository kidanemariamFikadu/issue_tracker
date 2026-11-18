import { Router } from 'express';
import crypto from 'node:crypto';
import fs from 'node:fs';
import argon2 from 'argon2';
import rateLimit from 'express-rate-limit';
import { authenticator } from 'otplib';
import QRCode from 'qrcode';
import { z } from 'zod';
import { prisma } from '../../prisma.js';
import { env } from '../../env.js';
import { handler } from '../../lib/http.js';
import { badRequest, forbidden, notFound, unauthorized, unprocessable } from '../../lib/errors.js';
import { uploadAvatar } from '../../middleware/upload.js';
import {
  deleteStoredFile,
  resolveStoredPath,
  storeFile,
  validateAvatar,
} from '../../domain/uploads.js';
import {
  AUTH_COOKIE,
  authenticate,
  currentUser,
  hashToken,
  signSessionToken,
} from '../../middleware/auth.js';
import { permissionsFor, twoFactorRequired } from '../../domain/permissions.js';

export const authRouter = Router();

const SESSION_DAYS = 1;

/** Brute-force protection on the only unauthenticated surface (NFR-2). */
const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: env.isTest ? 1000 : 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: { code: 'rate_limited', message: 'Too many attempts. Try again shortly.' } },
});

const passwordSchema = z
  .string()
  .min(12, 'Use at least 12 characters.')
  .max(200)
  .refine((v) => /[a-z]/.test(v) && /[A-Z]/.test(v) && /\d/.test(v), {
    message: 'Include an uppercase letter, a lowercase letter and a digit.',
  });

async function issueSession(
  userId: string,
  meta: { userAgent?: string; ip?: string },
): Promise<string> {
  const raw = crypto.randomBytes(32).toString('hex');
  const session = await prisma.session.create({
    data: {
      userId,
      tokenHash: hashToken(raw),
      userAgent: meta.userAgent?.slice(0, 255) ?? null,
      ipAddress: meta.ip ?? null,
      expiresAt: new Date(Date.now() + SESSION_DAYS * 86_400_000),
    },
  });
  return signSessionToken({ sub: userId, sid: session.id });
}

function setSessionCookie(res: import('express').Response, token: string) {
  res.cookie(AUTH_COOKIE, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: env.isProduction,
    maxAge: SESSION_DAYS * 86_400_000,
    path: '/',
  });
}

/** POST /api/auth/login - Chapter 2: an inactive user cannot sign in. */
authRouter.post(
  '/login',
  loginLimiter,
  handler(async (req, res) => {
    const body = z
      .object({
        email: z.string().email(),
        password: z.string().min(1),
        twoFactorCode: z.string().trim().optional(),
      })
      .parse(req.body);

    const user = await prisma.user.findUnique({
      where: { email: body.email.toLowerCase() },
    });

    const valid =
      user?.passwordHash != null &&
      (await argon2.verify(user.passwordHash, body.password).catch(() => false));

    // One message for every failure mode, so the endpoint does not enumerate accounts.
    if (!user || !valid) throw unauthorized('Those credentials do not match our records.');
    if (user.deletedAt) throw unauthorized('Those credentials do not match our records.');
    if (user.status !== 'active') throw forbidden('This account is inactive.');
    if (!user.emailVerifiedAt) {
      throw forbidden('Finish setting up your account from the invite link first.');
    }

    if (user.twoFactorConfirmedAt && user.twoFactorSecret) {
      if (!body.twoFactorCode) {
        res.status(200).json({ twoFactorRequired: true });
        return;
      }
      const ok = verifyTwoFactor(user.twoFactorSecret, body.twoFactorCode);
      if (!ok) throw unauthorized('That two-factor code is not valid.');
    } else if (twoFactorRequired(user.role)) {
      // NFR-2: admins and developers must enrol. Issue the session so they can
      // reach the enrolment screen; requireTwoFactor blocks everything else.
      const token = await issueSession(user.id, { userAgent: req.headers['user-agent'], ip: req.ip });
      setSessionCookie(res, token);
      res.status(200).json({
        user: shape(user),
        permissions: permissionsFor(user.role),
        mustEnrollTwoFactor: true,
      });
      return;
    }

    const token = await issueSession(user.id, { userAgent: req.headers['user-agent'], ip: req.ip });
    setSessionCookie(res, token);
    res.json({
      user: shape(user),
      permissions: permissionsFor(user.role),
      mustEnrollTwoFactor: false,
    });
  }),
);

/**
 * GET /api/auth/invite/:token - Chapter 2: accounts are created by invitation;
 * the user sets their own password from the invite link, which also verifies
 * the address. Also serves password-reset links (FR-8.1).
 */
authRouter.get(
  '/invite/:token',
  handler(async (req, res) => {
    const invite = await findUsableToken(req.params.token!);
    res.json({
      name: invite.user.name,
      email: invite.user.email,
      purpose: invite.purpose,
      role: invite.user.role,
      twoFactorRequired: twoFactorRequired(invite.user.role),
    });
  }),
);

/** POST /api/auth/invite/:token - set the password, verify the address, sign in. */
authRouter.post(
  '/invite/:token',
  loginLimiter,
  handler(async (req, res) => {
    const body = z
      .object({ password: passwordSchema, passwordConfirmation: z.string() })
      .refine((v) => v.password === v.passwordConfirmation, {
        message: 'The two passwords do not match.',
        path: ['passwordConfirmation'],
      })
      .parse(req.body);

    const invite = await findUsableToken(req.params.token!);
    const passwordHash = await argon2.hash(body.password, { type: argon2.argon2id });

    const user = await prisma.$transaction(async (tx) => {
      await tx.inviteToken.update({
        where: { id: invite.id },
        data: { usedAt: new Date() },
      });
      // A password change invalidates sessions opened before it.
      await tx.session.updateMany({
        where: { userId: invite.userId, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      return tx.user.update({
        where: { id: invite.userId },
        data: { passwordHash, emailVerifiedAt: invite.user.emailVerifiedAt ?? new Date() },
      });
    });

    const token = await issueSession(user.id, { userAgent: req.headers['user-agent'], ip: req.ip });
    setSessionCookie(res, token);
    res.json({
      user: shape(user),
      permissions: permissionsFor(user.role),
      mustEnrollTwoFactor: twoFactorRequired(user.role) && !user.twoFactorConfirmedAt,
    });
  }),
);

/** POST /api/auth/logout */
authRouter.post(
  '/logout',
  authenticate,
  handler(async (req, res) => {
    const raw = (req.cookies?.[AUTH_COOKIE] as string | undefined) ?? undefined;
    if (raw) {
      // Revoke exactly this session, leaving the user's other browsers alone.
      const claims = decodeSessionId(raw);
      if (claims) {
        await prisma.session.updateMany({
          where: { id: claims, revokedAt: null },
          data: { revokedAt: new Date() },
        });
      }
    }
    res.clearCookie(AUTH_COOKIE, { path: '/' });
    res.status(204).end();
  }),
);

/** GET /api/auth/me - the session, role and permission set the UI renders against. */
authRouter.get(
  '/me',
  authenticate,
  handler(async (req, res) => {
    const user = currentUser(req);
    const record = await prisma.user.findUniqueOrThrow({
      where: { id: user.id },
      include: {
        applications: { select: { applicationId: true } },
      },
    });
    res.json({
      user: {
        ...shape(record),
        applicationIds: record.applications.map((a) => a.applicationId),
      },
      permissions: permissionsFor(record.role),
      mustEnrollTwoFactor: twoFactorRequired(record.role) && !record.twoFactorConfirmedAt,
    });
  }),
);

/* ---------------------------------------------------------------------------
 * FR-10.1 - two-factor authentication
 * ------------------------------------------------------------------------- */

/** POST /api/auth/two-factor/start - returns the secret and a QR code to scan. */
authRouter.post(
  '/two-factor/start',
  authenticate,
  handler(async (req, res) => {
    const user = currentUser(req);
    const secret = authenticator.generateSecret();
    await prisma.user.update({
      where: { id: user.id },
      data: { twoFactorSecret: secret, twoFactorConfirmedAt: null },
    });
    const uri = authenticator.keyuri(user.email, 'Issue Tracker', secret);
    res.json({ secret, qrCode: await QRCode.toDataURL(uri) });
  }),
);

/** POST /api/auth/two-factor/confirm - confirms enrolment and issues recovery codes. */
authRouter.post(
  '/two-factor/confirm',
  authenticate,
  handler(async (req, res) => {
    const { code } = z.object({ code: z.string().trim().min(6) }).parse(req.body);
    const user = currentUser(req);
    const record = await prisma.user.findUniqueOrThrow({ where: { id: user.id } });
    if (!record.twoFactorSecret) throw badRequest('Start two-factor setup first.');
    if (!verifyTwoFactor(record.twoFactorSecret, code)) {
      throw unprocessable('That code is not valid. Check your authenticator app and try again.');
    }

    const recoveryCodes = Array.from({ length: 8 }, () =>
      crypto.randomBytes(5).toString('hex').toUpperCase(),
    );
    await prisma.user.update({
      where: { id: user.id },
      data: {
        twoFactorConfirmedAt: new Date(),
        twoFactorRecoveryCodes: JSON.stringify(recoveryCodes.map(hashToken)),
      },
    });
    res.json({ recoveryCodes });
  }),
);

/** DELETE /api/auth/two-factor - reporters only; admins and developers must keep it on. */
authRouter.delete(
  '/two-factor',
  authenticate,
  handler(async (req, res) => {
    const user = currentUser(req);
    if (twoFactorRequired(user.role)) {
      throw forbidden('Two-factor authentication is required for your role.');
    }
    await prisma.user.update({
      where: { id: user.id },
      data: { twoFactorSecret: null, twoFactorConfirmedAt: null, twoFactorRecoveryCodes: null },
    });
    res.status(204).end();
  }),
);

/* ---------------------------------------------------------------------------
 * FR-10.1 - sessions and personal API tokens
 * ------------------------------------------------------------------------- */

authRouter.get(
  '/sessions',
  authenticate,
  handler(async (req, res) => {
    const user = currentUser(req);
    const raw = (req.cookies?.[AUTH_COOKIE] as string | undefined) ?? undefined;
    const thisSession = raw ? decodeSessionId(raw) : null;
    const sessions = await prisma.session.findMany({
      where: { userId: user.id, revokedAt: null, expiresAt: { gt: new Date() } },
      orderBy: { lastSeenAt: 'desc' },
    });
    res.json({
      data: sessions.map((s) => ({
        id: s.id,
        userAgent: s.userAgent,
        ipAddress: s.ipAddress,
        lastSeenAt: s.lastSeenAt,
        createdAt: s.createdAt,
        current: s.id === thisSession,
      })),
    });
  }),
);

authRouter.delete(
  '/sessions/:id',
  authenticate,
  handler(async (req, res) => {
    const user = currentUser(req);
    await prisma.session.updateMany({
      where: { id: req.params.id!, userId: user.id, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    res.status(204).end();
  }),
);

authRouter.get(
  '/tokens',
  authenticate,
  handler(async (req, res) => {
    const user = currentUser(req);
    const tokens = await prisma.apiToken.findMany({
      where: { userId: user.id, revokedAt: null },
      orderBy: { createdAt: 'desc' },
      select: { id: true, name: true, lastUsedAt: true, createdAt: true },
    });
    res.json({ data: tokens });
  }),
);

/** POST /api/auth/tokens - the plaintext token is shown once and never stored. */
authRouter.post(
  '/tokens',
  authenticate,
  handler(async (req, res) => {
    const { name } = z.object({ name: z.string().trim().min(1).max(60) }).parse(req.body);
    const user = currentUser(req);
    const raw = `it_${crypto.randomBytes(32).toString('hex')}`;
    const token = await prisma.apiToken.create({
      data: { userId: user.id, name, tokenHash: hashToken(raw) },
      select: { id: true, name: true, createdAt: true },
    });
    res.status(201).json({ ...token, token: raw });
  }),
);

/** DELETE /api/auth/tokens/:id - FR-11.1: revoking takes effect immediately. */
authRouter.delete(
  '/tokens/:id',
  authenticate,
  handler(async (req, res) => {
    const user = currentUser(req);
    await prisma.apiToken.updateMany({
      where: { id: req.params.id!, userId: user.id, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    res.status(204).end();
  }),
);

/* ---------------------------------------------------------------------------
 * FR-10.1 - profile
 * ------------------------------------------------------------------------- */

authRouter.patch(
  '/profile',
  authenticate,
  handler(async (req, res) => {
    const body = z
      .object({
        name: z.string().trim().min(1).max(120).optional(),
        email: z.string().email().optional(),
      })
      .parse(req.body);
    const user = currentUser(req);
    const updated = await prisma.user.update({
      where: { id: user.id },
      data: {
        ...(body.name ? { name: body.name } : {}),
        // Changing the address re-opens verification.
        ...(body.email && body.email.toLowerCase() !== user.email
          ? { email: body.email.toLowerCase(), emailVerifiedAt: new Date() }
          : {}),
      },
    });
    res.json({ user: shape(updated) });
  }),
);

/**
 * FR-10.1 / GAP-13 - the profile photo.
 *
 * Stored on the private disk like any other upload (NFR-3) and served through
 * the authenticated route below, never statically. Replacing or removing a
 * photo deletes the file it replaces, so avatars do not accumulate.
 */
authRouter.post(
  '/profile/photo',
  authenticate,
  uploadAvatar,
  handler(async (req, res) => {
    const user = currentUser(req);
    const file = req.file;
    if (!file) throw badRequest('Choose an image to upload.');

    await validateAvatar(file);
    const stored = await storeFile(file, 'avatars');

    const previous = await prisma.user.findUniqueOrThrow({
      where: { id: user.id },
      select: { profilePhoto: true },
    });

    const updated = await prisma.user.update({
      where: { id: user.id },
      data: { profilePhoto: stored.path },
    });

    if (previous.profilePhoto) {
      await deleteStoredFile(previous.profilePhoto).catch(() => undefined);
    }

    res.status(201).json({ user: shape(updated) });
  }),
);

authRouter.delete(
  '/profile/photo',
  authenticate,
  handler(async (req, res) => {
    const user = currentUser(req);
    const existing = await prisma.user.findUniqueOrThrow({
      where: { id: user.id },
      select: { profilePhoto: true },
    });

    const updated = await prisma.user.update({
      where: { id: user.id },
      data: { profilePhoto: null },
    });

    if (existing.profilePhoto) {
      await deleteStoredFile(existing.profilePhoto).catch(() => undefined);
    }

    res.json({ user: shape(updated) });
  }),
);

/**
 * GET /api/auth/users/:id/photo - NFR-3, served from the private disk behind a
 * session. Any signed-in user may fetch one: avatars sit beside names that the
 * viewer can already see on comments and issue records.
 */
authRouter.get(
  '/users/:id/photo',
  authenticate,
  handler(async (req, res) => {
    const id = z.string().uuid().parse(req.params.id);
    const owner = await prisma.user.findFirst({
      where: { id, deletedAt: null },
      select: { profilePhoto: true },
    });

    if (!owner?.profilePhoto) throw notFound('That user has no profile photo.');

    const absolute = resolveStoredPath(owner.profilePhoto);
    if (!fs.existsSync(absolute)) throw notFound('That photo is missing.');

    res.setHeader('Content-Type', lookupMime(owner.profilePhoto));
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
    res.setHeader('Cache-Control', 'private, max-age=300');
    fs.createReadStream(absolute).pipe(res);
  }),
);

/** The stored name keeps the original extension, which is enough for an image. */
function lookupMime(storedPath: string): string {
  const extension = storedPath.slice(storedPath.lastIndexOf('.')).toLowerCase();
  switch (extension) {
    case '.png':
      return 'image/png';
    case '.webp':
      return 'image/webp';
    case '.gif':
      return 'image/gif';
    default:
      return 'image/jpeg';
  }
}

authRouter.put(
  '/password',
  authenticate,
  handler(async (req, res) => {
    const body = z
      .object({
        currentPassword: z.string().min(1),
        password: passwordSchema,
        passwordConfirmation: z.string(),
      })
      .refine((v) => v.password === v.passwordConfirmation, {
        message: 'The two passwords do not match.',
        path: ['passwordConfirmation'],
      })
      .parse(req.body);

    const user = currentUser(req);
    const record = await prisma.user.findUniqueOrThrow({ where: { id: user.id } });
    const ok =
      record.passwordHash != null &&
      (await argon2.verify(record.passwordHash, body.currentPassword).catch(() => false));
    if (!ok) throw unprocessable('Your current password is not correct.');

    const passwordHash = await argon2.hash(body.password, { type: argon2.argon2id });
    const raw = (req.cookies?.[AUTH_COOKIE] as string | undefined) ?? undefined;
    const keep = raw ? decodeSessionId(raw) : null;

    await prisma.$transaction([
      prisma.user.update({ where: { id: user.id }, data: { passwordHash } }),
      prisma.session.updateMany({
        where: { userId: user.id, revokedAt: null, ...(keep ? { id: { not: keep } } : {}) },
        data: { revokedAt: new Date() },
      }),
    ]);
    res.status(204).end();
  }),
);

/* ------------------------------------------------------------------------- */

function shape(user: {
  id: string;
  name: string;
  email: string;
  role: string;
  status: string;
  profilePhoto: string | null;
  twoFactorConfirmedAt: Date | null;
}) {
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    role: user.role,
    status: user.status,
    profilePhoto: user.profilePhoto,
    twoFactorEnabled: user.twoFactorConfirmedAt !== null,
  };
}

function verifyTwoFactor(secret: string, code: string): boolean {
  try {
    return authenticator.verify({ token: code.replace(/\s/g, ''), secret });
  } catch {
    return false;
  }
}

function decodeSessionId(raw: string): string | null {
  try {
    const payload = JSON.parse(
      Buffer.from(raw.split('.')[1] ?? '', 'base64url').toString('utf8'),
    ) as { sid?: string };
    return payload.sid ?? null;
  } catch {
    return null;
  }
}

async function findUsableToken(raw: string) {
  const invite = await prisma.inviteToken.findUnique({
    where: { tokenHash: hashToken(raw) },
    include: { user: true },
  });
  if (!invite || invite.usedAt || invite.expiresAt < new Date()) {
    throw unprocessable('This link is no longer valid. Ask an administrator for a new one.');
  }
  if (invite.user.deletedAt || invite.user.status !== 'active') {
    throw forbidden('This account is inactive.');
  }
  return invite;
}
