import { Router } from 'express';
import crypto from 'node:crypto';
import fs from 'node:fs';
import argon2 from 'argon2';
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
  lookupMime,
} from '../../domain/uploads.js';
import {
  AUTH_COOKIE,
  authenticate,
  currentUser,
  hashToken,
  requireTwoFactor,
  signSessionToken,
} from '../../middleware/auth.js';
import { notViaApiToken } from '../../middleware/csrf.js';
import { accountFailureLimiter, loginLimiter, sensitiveLimiter } from './limits.js';
import {
  checkEnrolmentCode,
  checkSecondFactor,
  generateRecoveryCodes,
  hashRecoveryCodes,
} from './two-factor.js';
import { permissionsFor, twoFactorRequired } from '../../domain/permissions.js';

export const authRouter = Router();

const SESSION_DAYS = 1;

/**
 * A hash to check a password against when the account does not exist, so the
 * time taken does not reveal whether an email is registered.
 */
let dummyHash: Promise<string> | null = null;
const timingHash = () => (dummyHash ??= argon2.hash(crypto.randomBytes(16).toString('hex'), { type: argon2.argon2id }));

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
  accountFailureLimiter,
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

    // Always do the work of a password check, even for an unknown email.
    const valid = await argon2
      .verify(user?.passwordHash ?? (await timingHash()), body.password)
      .catch(() => false);

    // One message for every failure mode, so the endpoint does not enumerate accounts.
    if (!user || !user.passwordHash || !valid) {
      throw unauthorized('Those credentials do not match our records.');
    }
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
      // A six-digit code, or a recovery code (single use). Either way it counts once.
      const second = await checkSecondFactor(user, body.twoFactorCode);
      if (!second.ok) {
        throw unauthorized(
          second.reason === 'replayed'
            ? 'That code was already used. Wait for the next one.'
            : 'That two-factor code is not valid.',
        );
      }
      if (second.via === 'recovery') {
        const token = await issueSession(user.id, { userAgent: req.headers['user-agent'], ip: req.ip });
        setSessionCookie(res, token);
        res.json({
          user: shape(user),
          permissions: permissionsFor(user.role),
          mustEnrollTwoFactor: false,
          recoveryCodesLeft: second.recoveryCodesLeft ?? 0,
        });
        return;
      }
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
    // First-time setup of a new account, as opposed to a reset for an existing one.
    const firstTimeSetup = invite.user.passwordHash == null;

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
      // A reset is account recovery: whatever was issued before it stops working.
      if (!firstTimeSetup) {
        await tx.apiToken.updateMany({
          where: { userId: invite.userId, revokedAt: null },
          data: { revokedAt: new Date() },
        });
      }
      return tx.user.update({
        where: { id: invite.userId },
        data: { passwordHash, emailVerifiedAt: invite.user.emailVerifiedAt ?? new Date() },
      });
    });

    // The link alone must never be enough to be signed in as an existing user:
    // that would skip their second factor. A reset sets the password and sends
    // them to sign in, authenticator code included. Only a brand-new account,
    // which has no second factor yet, is signed in here so it can enrol one.
    if (!firstTimeSetup) {
      res.json({ passwordSet: true, mustSignIn: true });
      return;
    }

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

/** Confirms the signed-in user knows their password (step-up before a sensitive change). */
async function requirePassword(userId: string, password: string) {
  const record = await prisma.user.findUniqueOrThrow({ where: { id: userId } });
  const ok =
    record.passwordHash != null &&
    (await argon2.verify(record.passwordHash, password).catch(() => false));
  if (!ok) throw unprocessable('Your current password is not correct.');
  return record;
}

/**
 * POST /api/auth/two-factor/start - returns a NEW secret and a QR code to scan.
 *
 * Starting again must not weaken what is already there: it needs the current
 * password, and, for an account that already has two-factor, a current code. The
 * new secret is kept apart as "pending"; the active one stays in force until a
 * code from the new one is confirmed. An API token cannot do this at all.
 */
authRouter.post(
  '/two-factor/start',
  authenticate,
  notViaApiToken,
  sensitiveLimiter,
  handler(async (req, res) => {
    const body = z
      .object({ currentPassword: z.string().min(1), code: z.string().trim().optional() })
      .parse(req.body);
    const user = currentUser(req);
    const record = await requirePassword(user.id, body.currentPassword);

    if (record.twoFactorConfirmedAt && record.twoFactorSecret) {
      if (!body.code) throw unprocessable('Enter a code from your authenticator app.');
      const second = await checkSecondFactor(record, body.code);
      if (!second.ok) throw unprocessable('That two-factor code is not valid.');
    }

    const secret = authenticator.generateSecret();
    await prisma.user.update({ where: { id: user.id }, data: { twoFactorPendingSecret: secret } });
    const uri = authenticator.keyuri(user.email, 'Issue Tracker', secret);
    res.json({ secret, qrCode: await QRCode.toDataURL(uri) });
  }),
);

/** POST /api/auth/two-factor/confirm - activates the pending secret and issues recovery codes. */
authRouter.post(
  '/two-factor/confirm',
  authenticate,
  notViaApiToken,
  sensitiveLimiter,
  handler(async (req, res) => {
    const { code } = z.object({ code: z.string().trim().min(6) }).parse(req.body);
    const user = currentUser(req);
    const record = await prisma.user.findUniqueOrThrow({ where: { id: user.id } });
    if (!record.twoFactorPendingSecret) throw badRequest('Start two-factor setup first.');
    const step = checkEnrolmentCode(record.twoFactorPendingSecret, code);
    if (step === null) {
      throw unprocessable('That code is not valid. Check your authenticator app and try again.');
    }

    const recoveryCodes = generateRecoveryCodes();
    await prisma.user.update({
      where: { id: user.id },
      data: {
        twoFactorSecret: record.twoFactorPendingSecret,
        twoFactorPendingSecret: null,
        twoFactorConfirmedAt: new Date(),
        twoFactorRecoveryCodes: hashRecoveryCodes(recoveryCodes),
        // The code just used cannot be used again to sign in.
        twoFactorLastStep: step,
      },
    });
    res.json({ recoveryCodes });
  }),
);

/**
 * POST /api/auth/two-factor/disable - reporters only; admins and developers must
 * keep it on. Needs the password and a current code, and no API token.
 */
authRouter.post(
  '/two-factor/disable',
  authenticate,
  notViaApiToken,
  sensitiveLimiter,
  handler(async (req, res) => {
    const body = z
      .object({ currentPassword: z.string().min(1), code: z.string().trim().min(1) })
      .parse(req.body);
    const user = currentUser(req);
    if (twoFactorRequired(user.role)) {
      throw forbidden('Two-factor authentication is required for your role.');
    }
    const record = await requirePassword(user.id, body.currentPassword);
    if (record.twoFactorConfirmedAt && record.twoFactorSecret) {
      const second = await checkSecondFactor(record, body.code);
      if (!second.ok) throw unprocessable('That two-factor code is not valid.');
    }
    await prisma.user.update({
      where: { id: user.id },
      data: {
        twoFactorSecret: null,
        twoFactorPendingSecret: null,
        twoFactorConfirmedAt: null,
        twoFactorRecoveryCodes: null,
        twoFactorLastStep: null,
      },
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
  requireTwoFactor,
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
  requireTwoFactor,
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
  requireTwoFactor,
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
  requireTwoFactor,
  notViaApiToken,
  sensitiveLimiter,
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
  requireTwoFactor,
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
  requireTwoFactor,
  sensitiveLimiter,
  handler(async (req, res) => {
    const body = z
      .object({
        name: z.string().trim().min(1).max(120).optional(),
        email: z.string().email().optional(),
        currentPassword: z.string().optional(),
      })
      .parse(req.body);
    const user = currentUser(req);

    // The email is the sign-in identifier, so changing it is as sensitive as the
    // password: it needs the current password, and never an API token. There is
    // no mail channel to verify the new address, so the password is the check.
    const changingEmail = Boolean(body.email && body.email.toLowerCase() !== user.email);
    if (changingEmail) {
      if (req.viaApiToken) throw forbidden('Sign in to change your email address.');
      if (!body.currentPassword) throw unprocessable('Enter your current password to change your email.');
      await requirePassword(user.id, body.currentPassword);
    }

    const updated = await prisma.user.update({
      where: { id: user.id },
      data: {
        ...(body.name ? { name: body.name } : {}),
        ...(changingEmail ? { email: body.email!.toLowerCase() } : {}),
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


authRouter.put(
  '/password',
  authenticate,
  requireTwoFactor,
  notViaApiToken,
  sensitiveLimiter,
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
