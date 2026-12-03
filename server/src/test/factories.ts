import argon2 from 'argon2';
import crypto from 'node:crypto';
import http from 'node:http';
import supertest from 'supertest';
import type { Application, Category, IssueStatus, Priority, Role, User } from '@prisma/client';
import { createApp } from '../app.js';
import { prisma } from '../prisma.js';
import { formatIssueNumber } from '../domain/issue-number.js';
import { encryptSecret, generatePublicKey, generateSecretKey } from '../domain/integrations.js';
import { hashToken, signSessionToken, AUTH_COOKIE } from '../middleware/auth.js';

/** One app instance per test file; it holds no per-request state. */
export const app = createApp();

/**
 * One listening server and one kept-alive connection pool per test file.
 *
 * `supertest(app)` on its own opens a new server and a new TCP connection for
 * every request, thousands in a full run. Node 24.15.0 on Windows now and then
 * kills the whole process inside that connect (libuv `uv__tcp_connect` fails its
 * stack cookie check, exit code 0xC0000409), which vitest can only report as
 * "Worker exited unexpectedly". A plain `http.get` loop with no project code
 * crashes the same way, so it is not something the app does. Reusing connections
 * means a handful of connects per file instead of hundreds; it makes the crash
 * far less likely rather than impossible.
 */
const server = app.listen(0);
// Never close an idle connection under the client's feet: a slow step between
// two requests would otherwise race the default 5 second timeout.
server.keepAliveTimeout = 0;
server.unref();
const connections = new http.Agent({ keepAlive: true });

export function api() {
  const request = supertest(server);
  return {
    get: (path: string) => request.get(path).agent(connections),
    post: (path: string) => request.post(path).agent(connections),
    patch: (path: string) => request.patch(path).agent(connections),
    put: (path: string) => request.put(path).agent(connections),
    delete: (path: string) => request.delete(path).agent(connections),
    options: (path: string) => request.options(path).agent(connections),
  };
}

export const TEST_PASSWORD = 'IntegrationPass123';

/**
 * Hashing with Argon2 is deliberately slow, which would dominate the suite if
 * every user paid for it. The password is the same for all of them, so the hash
 * is computed once.
 */
let cachedHash: string | null = null;
async function passwordHash(): Promise<string> {
  cachedHash ??= await argon2.hash(TEST_PASSWORD, { type: argon2.argon2id });
  return cachedHash;
}

export async function makeUser(
  overrides: Partial<{
    name: string;
    email: string;
    role: Role;
    status: 'active' | 'inactive';
    twoFactor: boolean;
  }> = {},
): Promise<User> {
  const id = crypto.randomUUID().slice(0, 8);
  const role = overrides.role ?? 'user';

  return prisma.user.create({
    data: {
      name: overrides.name ?? `Test ${role} ${id}`,
      email: overrides.email ?? `${role}-${id}@example.test`,
      role,
      status: overrides.status ?? 'active',
      passwordHash: await passwordHash(),
      emailVerifiedAt: new Date(),
      // NFR-2 requires 2FA for staff. The suite exercises the gate itself in
      // one place; elsewhere accounts are enrolled so the tests can get past it.
      ...(overrides.twoFactor === false
        ? {}
        : role === 'admin' || role === 'dev'
          ? { twoFactorSecret: 'JBSWY3DPEHPK3PXP', twoFactorConfirmedAt: new Date() }
          : {}),
    },
  });
}

/**
 * A signed-in request agent. This mints the session row directly rather than
 * posting to /auth/login, so a test about issues is not also a test about
 * passwords and TOTP.
 */
export async function signIn(user: User) {
  const raw = crypto.randomBytes(32).toString('hex');
  const session = await prisma.session.create({
    data: {
      userId: user.id,
      tokenHash: hashToken(raw),
      expiresAt: new Date(Date.now() + 86_400_000),
    },
  });
  const token = signSessionToken({ sub: user.id, sid: session.id });
  const cookie = `${AUTH_COOKIE}=${token}`;

  return {
    user,
    cookie,
    get: (path: string) => api().get(path).set('Cookie', cookie),
    post: (path: string) => api().post(path).set('Cookie', cookie),
    patch: (path: string) => api().patch(path).set('Cookie', cookie),
    put: (path: string) => api().put(path).set('Cookie', cookie),
    delete: (path: string) => api().delete(path).set('Cookie', cookie),
  };
}

export type Agent = Awaited<ReturnType<typeof signIn>>;

export async function makeApplication(name?: string): Promise<Application> {
  return prisma.application.create({
    data: { name: name ?? `App ${crypto.randomUUID().slice(0, 8)}` },
  });
}

export async function makeCategory(name?: string): Promise<Category> {
  return prisma.category.create({
    data: { name: name ?? `Category ${crypto.randomUUID().slice(0, 8)}` },
  });
}

export async function attachToApplication(user: User, application: Application): Promise<void> {
  await prisma.applicationUser.create({
    data: { userId: user.id, applicationId: application.id },
  });
}

/** Seeds the counter so created issues get sensible numbers. */
export async function ensureCounter(next = 1): Promise<void> {
  await prisma.issueCounter.upsert({
    where: { id: 1 },
    create: { id: 1, nextNumber: next },
    update: { nextNumber: next },
  });
}

export async function makeIssue(params: {
  application: Application;
  creator?: User;
  externalReporterId?: string;
  status?: IssueStatus;
  priority?: Priority;
  assignee?: User | null;
  issue?: string;
  description?: string;
  resolvedAt?: Date | null;
  createdAt?: Date;
  number?: number;
}) {
  const number = params.number ?? (await nextNumber());

  return prisma.issueReport.create({
    data: {
      issueNumber: formatIssueNumber(number),
      applicationId: params.application.id,
      issue: params.issue ?? `Issue ${number}`,
      description: params.description ?? 'Something went wrong in a reproducible way.',
      stepsToReproduce: '1. Do the thing.',
      expectedActual: 'Expected: it works. Actual: it does not.',
      status: params.status ?? 'open',
      priority: params.priority ?? 'not_set',
      ...(params.externalReporterId
        ? { source: 'embed' as const, externalReporterId: params.externalReporterId }
        : { createdById: params.creator!.id }),
      assignedTo: params.assignee?.id ?? null,
      resolvedAt: params.resolvedAt ?? null,
      ...(params.createdAt ? { createdAt: params.createdAt } : {}),
    },
  });
}

async function nextNumber(): Promise<number> {
  const counter = await prisma.issueCounter.upsert({
    where: { id: 1 },
    create: { id: 1, nextNumber: 2 },
    update: { nextNumber: { increment: 1 } },
  });
  return counter.nextNumber - 1;
}

/** FR-12.1 - a registered app, plus the plaintext secret for signing tokens. */
export async function makeIntegration(
  application: Application,
  overrides: Partial<{ allowedOrigins: string[]; webhookUrl: string | null; enabled: boolean }> = {},
) {
  const publicKey = generatePublicKey();
  const secret = generateSecretKey();

  const integration = await prisma.appIntegration.create({
    data: {
      applicationId: application.id,
      publicKey,
      secretEncrypted: encryptSecret(secret),
      allowedOrigins: overrides.allowedOrigins ?? ['https://app.example.com'],
      webhookUrl: overrides.webhookUrl ?? null,
      enabled: overrides.enabled ?? true,
    },
  });

  return { integration, publicKey, secret };
}

export async function makeExternalReporter(
  application: Application,
  overrides: Partial<{ externalUserId: string; name: string; email: string; phone: string }> = {},
) {
  return prisma.externalReporter.create({
    data: {
      applicationId: application.id,
      externalUserId: overrides.externalUserId ?? `ext-${crypto.randomUUID().slice(0, 8)}`,
      name: overrides.name ?? 'External Reporter',
      email: overrides.email ?? 'external@example.test',
      phone: overrides.phone ?? null,
    },
  });
}
