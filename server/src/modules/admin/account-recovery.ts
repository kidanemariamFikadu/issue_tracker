import crypto from 'node:crypto';
import type { Role } from '@prisma/client';
import os from 'node:os';
import argon2 from 'argon2';
import { prisma } from '../../prisma.js';
import { normaliseEmail } from '../../domain/admin-bootstrap.js';
import {
  CLEARED_FACTOR_FIELDS,
  RECOVERY_ACTOR_NAME,
  RECOVERY_VIA,
  planRecovery,
  type RecoveryCounts,
  type RecoveryTarget,
} from '../../domain/account-recovery.js';
import { notifyAccount } from '../../domain/notifications.js';
import { createInviteToken } from './invites.js';

/**
 * The database half of the emergency `recover-account` operator command (the
 * rules and the reasons are in domain/account-recovery.ts). Never reachable over
 * HTTP: only commands/recover-account.ts and the integration tests call it.
 */

export type RecoveryPreview =
  | { status: 'found'; name: string; email: string; role: Role }
  | { status: 'refused'; message: string };

export type RecoveryResult =
  | {
      status: 'recovered';
      name: string;
      email: string;
      role: Role;
      token: string;
      counts: RecoveryCounts;
      adminsNotified: number;
    }
  | { status: 'refused'; message: string };

async function loadTarget(client: Pick<typeof prisma, 'user'>, email: string) {
  return client.user.findUnique({
    where: { email: normaliseEmail(email) },
    select: {
      id: true,
      name: true,
      email: true,
      role: true,
      status: true,
      deletedAt: true,
      twoFactorConfirmedAt: true,
      twoFactorRecoveryCodes: true,
    },
  });
}

type LoadedUser = NonNullable<Awaited<ReturnType<typeof loadTarget>>>;

/** The decision of domain/account-recovery.ts for a loaded row: the user to recover, or why not. */
function decide(u: LoadedUser | null): { user: LoadedUser } | { refused: string } {
  const target: RecoveryTarget = u ? { email: u.email, role: u.role, status: u.status, deleted: u.deletedAt != null } : null;
  const plan = planRecovery(target);
  if (plan.action === 'refuse') return { refused: plan.message };
  return { user: u! };
}

/** Read-only: who would be recovered, so the operator can confirm. Changes nothing. */
export async function previewRecovery(email: string): Promise<RecoveryPreview> {
  const decision = decide(await loadTarget(prisma, email));
  if ('refused' in decision) return { status: 'refused', message: decision.refused };
  const { user } = decision;
  return { status: 'found', name: user.name, email: user.email, role: user.role };
}

/**
 * Removes every second factor, revokes every session and API token, retires the
 * old password, issues a one-time reset link (72 h), writes the audit row and tells
 * the other active administrators. All in one transaction: either all of it
 * happens or none of it. The raw link token is returned once and never stored.
 */
export async function recoverAccount(
  email: string,
  opts: { performedOn?: string } = {},
): Promise<RecoveryResult> {
  // An unusable password: the hash of random bytes nobody ever sees. Computed outside
  // the transaction because Argon2 is deliberately slow.
  const retiredPasswordHash = await argon2.hash(crypto.randomBytes(32).toString('hex'), { type: argon2.argon2id });
  const performedOn = (opts.performedOn ?? os.hostname()).slice(0, 255) || null;

  return prisma.$transaction(
    async (tx) => {
      const decision = decide(await loadTarget(tx, email));
      if ('refused' in decision) return { status: 'refused', message: decision.refused } as const;
      const { user } = decision;
      const now = new Date();

      const passkeys = await tx.passkey.deleteMany({ where: { userId: user.id } });
      await tx.webauthnChallenge.deleteMany({ where: { userId: user.id } });
      const sessions = await tx.session.updateMany({
        where: { userId: user.id, revokedAt: null },
        data: { revokedAt: now },
      });
      const tokens = await tx.apiToken.updateMany({
        where: { userId: user.id, revokedAt: null },
        data: { revokedAt: now },
      });
      // Any earlier unused invite or reset link stops working.
      await tx.inviteToken.updateMany({ where: { userId: user.id, usedAt: null }, data: { usedAt: now } });

      await tx.user.update({
        where: { id: user.id },
        data: { ...CLEARED_FACTOR_FIELDS, passwordHash: retiredPasswordHash },
      });
      // A reset (the account has a password hash), so following it never signs anyone in.
      const token = await createInviteToken(tx, user.id, 'password_reset');

      const counts: RecoveryCounts = {
        authenticatorRemoved: user.twoFactorConfirmedAt != null,
        passkeysRemoved: passkeys.count,
        recoveryCodesCleared: user.twoFactorRecoveryCodes != null,
        sessionsRevoked: sessions.count,
        apiTokensRevoked: tokens.count,
      };

      const adminsNotified = await notifyAccount(
        'account.recovered',
        { account: { id: user.id, name: user.name, email: user.email }, actorId: null, actorName: RECOVERY_ACTOR_NAME },
        tx,
      );

      await tx.accountRecoveryLog.create({
        data: {
          userId: user.id,
          userEmail: user.email,
          userRole: user.role,
          via: RECOVERY_VIA,
          performedOn,
          ...counts,
          adminsNotified,
        },
      });

      return {
        status: 'recovered',
        name: user.name,
        email: user.email,
        role: user.role,
        token,
        counts,
        adminsNotified,
      } as const;
    },
    { timeout: 30_000 },
  );
}
