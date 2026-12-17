import { Router } from 'express';
import crypto from 'node:crypto';
import fs from 'node:fs';
import argon2 from 'argon2';
import { authenticator } from 'otplib';
import QRCode from 'qrcode';
import { z } from 'zod';
import type { Role } from '@prisma/client';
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
import {
  hasSecondFactor,
  issuesRecoveryCodes,
  mayRemoveFactor,
  mustEnrollSecondFactor,
  secondFactorMethods,
  type FactorState,
} from '../../domain/second-factor.js';
import {
  assertionOptions,
  authenticationResponseSchema,
  factorStateOf,
  registrationOptions,
  registrationResponseSchema,
  verifyAssertion,
  verifyRegistration,
  type PasskeyAssertion,
} from './passkeys.js';

export const authRouter = Router();

const SESSION_DAYS = 1;

/** The issuer an authenticator app shows beside the code. */
const TOTP_ISSUER = 'Issue Tracker';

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

/**
 * The password half of sign-in, shared by /login and /login/passkey-options.
 * Always does the work of a password check, even for an unknown email, and
 * answers every failure the same way, so neither route enumerates accounts.
 */
async function passwordStep(email: string, password: string) {
  const user = await prisma.user.findUnique({ where: { email: email.toLowerCase() } });

  const valid = await argon2
    .verify(user?.passwordHash ?? (await timingHash()), password)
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
  return user;
}

const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
  twoFactorCode: z.string().trim().optional(),
  /** FR-10.1 - a passkey assertion made for the challenge from /login/passkey-options. */
  passkey: authenticationResponseSchema.optional(),
});

/**
 * POST /api/auth/login - Chapter 2: an inactive user cannot sign in.
 *
 * NFR-2 - with two-factor on, a correct password alone answers
 * `{ twoFactorRequired: true, methods }` (methods: 'passkey', 'totp'); the second
 * request repeats the password with either an authenticator or recovery code, or
 * a passkey assertion. The password is checked again in that request, so a
 * passkey assertion can never open a session on its own. A wrong password gets
 * the same 401 whether or not the email exists.
 */
authRouter.post(
  '/login',
  loginLimiter,
  accountFailureLimiter,
  handler(async (req, res) => {
    const body = loginSchema.parse(req.body);
    const user = await passwordStep(body.email, body.password);
    const factors = await factorStateOf(user);

    if (hasSecondFactor(factors)) {
      if (body.passkey) {
        const outcome = await verifyAssertion(user.id, 'login', body.passkey);
        if (!outcome.ok) {
          throw unauthorized('That passkey was not accepted. Try again, or use a code instead.');
        }
      } else if (body.twoFactorCode) {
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
            ...sessionBody(user, factors),
            recoveryCodesLeft: second.recoveryCodesLeft ?? 0,
          });
          return;
        }
      } else {
        res.status(200).json({ twoFactorRequired: true, methods: secondFactorMethods(factors) });
        return;
      }
    }
    // NFR-2: an admin or developer with no factor yet still gets a session, so
    // they can reach the enrolment screen; requireTwoFactor blocks everything else.

    const token = await issueSession(user.id, { userAgent: req.headers['user-agent'], ip: req.ip });
    setSessionCookie(res, token);
    res.json(sessionBody(user, factors));
  }),
);

/**
 * POST /api/auth/login/passkey-options - FR-10.1: the challenge for signing in
 * with a passkey. It needs the same email and password as /login (and counts
 * against the same limits), so it reveals nothing about an account that the
 * password step would not, and the challenge is bound to that user. It expires
 * after five minutes, works once, and a newer request replaces it.
 */
authRouter.post(
  '/login/passkey-options',
  loginLimiter,
  accountFailureLimiter,
  handler(async (req, res) => {
    const body = z.object({ email: z.string().email(), password: z.string().min(1) }).parse(req.body);
    const user = await passwordStep(body.email, body.password);
    const options = await assertionOptions(user.id, 'login');
    if (!options) throw unprocessable('This account has no passkey. Use a code instead.');
    res.json({ options });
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
    res.json(sessionBody(user, await factorStateOf(user)));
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
    const base = sessionBody(record, await factorStateOf(record));
    res.json({
      ...base,
      user: { ...base.user, applicationIds: record.applications.map((a) => a.applicationId) },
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

/** The second-factor proof a sensitive change may carry: a code, or a passkey assertion. */
const stepUpFields = {
  code: z.string().trim().optional(),
  /** An assertion made for the challenge from POST /auth/passkeys/challenge. */
  passkey: authenticationResponseSchema.optional(),
};

type StepUpProof = { code?: string | undefined; passkey?: PasskeyAssertion | undefined };

/**
 * FR-10.2 - the step-up before a sensitive change: the current password and,
 * where two-factor is on (domain/second-factor.ts: an authenticator app or a
 * passkey), a second factor. That is a current authenticator code or a recovery
 * code, checked only through checkSecondFactor so it is single-use like a sign-in
 * code, or a passkey assertion for a single-use step-up challenge. A stolen
 * cookie alone cannot pass it.
 */
async function requireStepUp(userId: string, password: string, proof: StepUpProof) {
  const record = await requirePassword(userId, password);
  const factors = await factorStateOf(record);
  if (hasSecondFactor(factors)) {
    if (proof.passkey) {
      const outcome = await verifyAssertion(record.id, 'step_up', proof.passkey);
      if (!outcome.ok) throw unprocessable('That passkey was not accepted. Try again, or use a code.');
    } else if (proof.code) {
      const second = await checkSecondFactor(record, proof.code);
      if (!second.ok) {
        throw unprocessable(
          second.reason === 'replayed'
            ? 'That code was already used. Wait for the next one.'
            : 'That two-factor code is not valid.',
        );
      }
    } else {
      throw unprocessable(
        factors.passkeyCount === 0
          ? 'Enter a code from your authenticator app.'
          : factors.twoFactorConfirmedAt
            ? 'Confirm with your passkey, or enter a code from your authenticator app.'
            : 'Confirm with your passkey, or enter one of your recovery codes.',
      );
    }
  }
  return { record, factors };
}

/**
 * POST /api/auth/two-factor/start - returns a NEW secret, a QR code to scan, and
 * the otpauth:// link itself, so someone setting up on the phone that holds the
 * authenticator app can open it directly instead of scanning their own screen.
 *
 * Starting again must not weaken what is already there: it needs the current
 * password, and, for an account that already has two-factor, a current code or
 * passkey. The new secret is kept apart as "pending"; the active one stays in
 * force until a code from the new one is confirmed. An API token cannot do this.
 */
authRouter.post(
  '/two-factor/start',
  authenticate,
  notViaApiToken,
  sensitiveLimiter,
  handler(async (req, res) => {
    const body = z.object({ currentPassword: z.string().min(1), ...stepUpFields }).parse(req.body);
    const user = currentUser(req);
    await requireStepUp(user.id, body.currentPassword, body);

    const secret = authenticator.generateSecret();
    await prisma.user.update({ where: { id: user.id }, data: { twoFactorPendingSecret: secret } });
    // otpauth://totp/Issuer:account?secret=...&period=30&digits=6&algorithm=SHA1&issuer=Issuer
    const uri = authenticator.keyuri(user.email, TOTP_ISSUER, secret);
    res.json({ secret, uri, qrCode: await QRCode.toDataURL(uri) });
  }),
);

/**
 * POST /api/auth/two-factor/confirm - activates the pending secret and issues
 * recovery codes. Confirming an authenticator app always issues a fresh set (it
 * is also how a user replaces lost codes), and the old set stops working.
 */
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
 * POST /api/auth/two-factor/disable - removes the authenticator app. Needs the
 * password and a current code or passkey, and no API token. Refused when it would
 * leave an admin or developer with no second factor (domain/second-factor.ts):
 * one with a passkey may drop the app. When no factor is left at all (a reporter
 * turning two-factor off), the recovery codes go too.
 */
authRouter.post(
  '/two-factor/disable',
  authenticate,
  notViaApiToken,
  sensitiveLimiter,
  handler(async (req, res) => {
    const body = z.object({ currentPassword: z.string().min(1), ...stepUpFields }).parse(req.body);
    const user = currentUser(req);
    const before = await factorStateOf(
      await prisma.user.findUniqueOrThrow({ where: { id: user.id } }),
    );
    if (!mayRemoveFactor(user.role, before, { totp: true })) {
      throw forbidden('Two-factor authentication is required for your role.');
    }
    const { factors } = await requireStepUp(user.id, body.currentPassword, body);
    const keepRecovery = factors.passkeyCount > 0;
    await prisma.user.update({
      where: { id: user.id },
      data: {
        twoFactorSecret: null,
        twoFactorPendingSecret: null,
        twoFactorConfirmedAt: null,
        twoFactorLastStep: null,
        ...(keepRecovery ? {} : { twoFactorRecoveryCodes: null }),
      },
    });
    res.status(204).end();
  }),
);

/* ---------------------------------------------------------------------------
 * FR-10.1 / NFR-2 - passkeys (WebAuthn) as a second factor
 *
 * Registration and the step-up challenge are open to a half-enrolled admin like
 * /two-factor/* (no requireTwoFactor), since adding a passkey is one way to
 * enrol. All of them refuse an API token and count against sensitiveLimiter.
 * ------------------------------------------------------------------------- */

const passkeyName = z.string().trim().min(1, 'Give the passkey a name.').max(60);

/**
 * POST /api/auth/passkeys/register/options - the options for creating a passkey.
 * Step-up first: the password, plus an existing factor if the account has one
 * (a first factor needs the password only, like starting an authenticator app).
 */
authRouter.post(
  '/passkeys/register/options',
  authenticate,
  notViaApiToken,
  sensitiveLimiter,
  handler(async (req, res) => {
    const body = z.object({ currentPassword: z.string().min(1), ...stepUpFields }).parse(req.body);
    const user = currentUser(req);
    const { record } = await requireStepUp(user.id, body.currentPassword, body);
    res.json({ options: await registrationOptions(record) });
  }),
);

/**
 * POST /api/auth/passkeys/register/verify - stores the new passkey. The step-up
 * was done when the (single-use, five-minute) challenge was issued. If this is
 * the account's first factor of any kind, recovery codes are issued now, once.
 */
authRouter.post(
  '/passkeys/register/verify',
  authenticate,
  notViaApiToken,
  sensitiveLimiter,
  handler(async (req, res) => {
    const body = z
      .object({ name: passkeyName.optional(), response: registrationResponseSchema })
      .parse(req.body);
    const user = currentUser(req);
    const record = await prisma.user.findUniqueOrThrow({ where: { id: user.id } });
    const before = await factorStateOf(record);

    const outcome = await verifyRegistration(user.id, body.response, body.name ?? 'Passkey');
    if (!outcome.ok) {
      throw unprocessable(
        outcome.reason === 'challenge'
          ? 'That passkey request has expired. Start again.'
          : outcome.reason === 'duplicate'
            ? 'That passkey is already registered.'
            : 'That passkey could not be verified. Try again.',
      );
    }

    let recoveryCodes: string[] | undefined;
    if (issuesRecoveryCodes(before)) {
      recoveryCodes = generateRecoveryCodes();
      await prisma.user.update({
        where: { id: user.id },
        data: { twoFactorRecoveryCodes: hashRecoveryCodes(recoveryCodes) },
      });
    }
    res.status(201).json({ passkey: outcome.passkey, ...(recoveryCodes ? { recoveryCodes } : {}) });
  }),
);

/**
 * POST /api/auth/passkeys/challenge - a step-up challenge for the signed-in user's
 * own passkeys, to prove one before a sensitive change. Single use, five minutes.
 */
authRouter.post(
  '/passkeys/challenge',
  authenticate,
  notViaApiToken,
  sensitiveLimiter,
  handler(async (req, res) => {
    const user = currentUser(req);
    const options = await assertionOptions(user.id, 'step_up');
    if (!options) throw unprocessable('You have no passkey. Use a code instead.');
    res.json({ options });
  }),
);

/** GET /api/auth/passkeys - the user's own passkeys. Never the key material. */
authRouter.get(
  '/passkeys',
  authenticate,
  requireTwoFactor,
  handler(async (req, res) => {
    const user = currentUser(req);
    const rows = await prisma.passkey.findMany({
      where: { userId: user.id },
      orderBy: { createdAt: 'asc' },
      select: { id: true, name: true, createdAt: true, lastUsedAt: true, backupEligible: true, backedUp: true },
    });
    res.json({ data: rows });
  }),
);

/** PATCH /api/auth/passkeys/:id - rename one of your own passkeys. */
authRouter.patch(
  '/passkeys/:id',
  authenticate,
  requireTwoFactor,
  notViaApiToken,
  handler(async (req, res) => {
    const id = z.string().uuid().parse(req.params.id);
    const { name } = z.object({ name: passkeyName }).parse(req.body);
    const user = currentUser(req);
    const updated = await prisma.passkey.updateMany({ where: { id, userId: user.id }, data: { name } });
    if (updated.count === 0) throw notFound('That passkey does not exist.');
    res.json({ passkey: { id, name } });
  }),
);

/**
 * POST /api/auth/passkeys/:id/remove - needs the step-up, and is refused when it
 * would leave an admin or developer with no second factor. A reporter removing
 * their last factor turns two-factor off, recovery codes included.
 */
authRouter.post(
  '/passkeys/:id/remove',
  authenticate,
  requireTwoFactor,
  notViaApiToken,
  sensitiveLimiter,
  handler(async (req, res) => {
    const id = z.string().uuid().parse(req.params.id);
    const body = z.object({ currentPassword: z.string().min(1), ...stepUpFields }).parse(req.body);
    const user = currentUser(req);
    const passkey = await prisma.passkey.findFirst({ where: { id, userId: user.id }, select: { id: true } });
    if (!passkey) throw notFound('That passkey does not exist.');

    const before = await factorStateOf(
      await prisma.user.findUniqueOrThrow({ where: { id: user.id } }),
    );
    if (!mayRemoveFactor(user.role, before, { passkeys: 1 })) {
      throw forbidden(
        'Your role requires two-factor authentication. Add another passkey or an authenticator app before removing this one.',
      );
    }
    await requireStepUp(user.id, body.currentPassword, body);

    await prisma.$transaction(async (tx) => {
      await tx.passkey.delete({ where: { id: passkey.id } });
      const left = await tx.passkey.count({ where: { userId: user.id } });
      const record = await tx.user.findUniqueOrThrow({ where: { id: user.id } });
      if (left === 0 && record.twoFactorConfirmedAt === null) {
        await tx.user.update({ where: { id: user.id }, data: { twoFactorRecoveryCodes: null } });
      }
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

/**
 * POST /api/auth/tokens - the plaintext token is shown once and never stored.
 * FR-10.2 - a token outlives the session that made it, so creating one needs
 * the current password and, where two-factor is on, a current code.
 */
authRouter.post(
  '/tokens',
  authenticate,
  requireTwoFactor,
  notViaApiToken,
  sensitiveLimiter,
  handler(async (req, res) => {
    const { name, currentPassword, ...proof } = z
      .object({
        name: z.string().trim().min(1).max(60),
        currentPassword: z.string().min(1, 'Enter your current password.'),
        ...stepUpFields,
      })
      .parse(req.body);
    const user = currentUser(req);
    await requireStepUp(user.id, currentPassword, proof);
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
        ...stepUpFields,
      })
      .parse(req.body);
    const user = currentUser(req);

    // FR-10.2 - the email is the sign-in identifier, so changing it is as
    // sensitive as the password: it needs the current password (and a current
    // code where two-factor is on), and never an API token. There is no mail
    // channel to verify the new address, so the step-up is the check.
    const changingEmail = Boolean(body.email && body.email.toLowerCase() !== user.email);
    if (changingEmail) {
      if (req.viaApiToken) throw forbidden('Sign in to change your email address.');
      if (!body.currentPassword) throw unprocessable('Enter your current password to change your email.');
      await requireStepUp(user.id, body.currentPassword, body);
    }

    const updated = await prisma.user.update({
      where: { id: user.id },
      data: {
        ...(body.name ? { name: body.name } : {}),
        ...(changingEmail ? { email: body.email!.toLowerCase() } : {}),
      },
    });
    res.json({ user: sessionBody(updated, await factorStateOf(updated)).user });
  }),
);

/**
 * FR-10.1 / GAP-13 - the profile photo.
 *
 * Stored on the private disk like any other upload (NFR-3) and served through
 * the authenticated route below, never statically. Replacing or removing a
 * photo deletes the file it replaces, so avatars do not accumulate.
 *
 * NFR-2 - like every account route other than /me, two-factor, logout and the
 * invite/login pair, these need a fully enrolled account (requireTwoFactor); the
 * enrolment screen shows no photo, so a half-enrolled admin loses nothing.
 */
authRouter.post(
  '/profile/photo',
  authenticate,
  requireTwoFactor,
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

    res.status(201).json({ user: sessionBody(updated, await factorStateOf(updated)).user });
  }),
);

authRouter.delete(
  '/profile/photo',
  authenticate,
  requireTwoFactor,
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

    res.json({ user: sessionBody(updated, await factorStateOf(updated)).user });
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
  requireTwoFactor,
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
        ...stepUpFields,
        password: passwordSchema,
        passwordConfirmation: z.string(),
      })
      .refine((v) => v.password === v.passwordConfirmation, {
        message: 'The two passwords do not match.',
        path: ['passwordConfirmation'],
      })
      .parse(req.body);

    // FR-10.2 - the current password, plus a current code where two-factor is on.
    const user = currentUser(req);
    await requireStepUp(user.id, body.currentPassword, body);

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

/**
 * The session the UI renders against. NFR-2 - whether two-factor is on, which
 * methods the account has, and whether it must enrol, all come from
 * domain/second-factor.ts.
 */
function sessionBody(
  user: {
    id: string;
    name: string;
    email: string;
    role: Role;
    status: string;
    profilePhoto: string | null;
  },
  factors: FactorState,
) {
  return {
    user: {
      id: user.id,
      name: user.name,
      email: user.email,
      role: user.role,
      status: user.status,
      profilePhoto: user.profilePhoto,
      twoFactorEnabled: hasSecondFactor(factors),
      twoFactorMethods: secondFactorMethods(factors),
    },
    permissions: permissionsFor(user.role),
    mustEnrollTwoFactor: mustEnrollSecondFactor(user.role, factors),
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
