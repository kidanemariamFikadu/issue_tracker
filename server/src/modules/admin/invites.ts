import crypto from 'node:crypto';
import type { Prisma } from '@prisma/client';
import { hashToken } from '../../middleware/auth.js';

/**
 * The one place a one-time setup / reset link is created (Chapter 2, FR-8.1).
 * Used by the admin Users screen and by the `create-admin` deployment command,
 * so the token format, its hashing and its lifetime cannot drift apart.
 *
 * Only the SHA-256 hash is stored; the raw token is returned once to be shown to
 * a person and is never kept.
 */
export const INVITE_TTL_HOURS = 72;

export type InvitePurpose = 'invite' | 'password_reset';

export async function createInviteToken(
  tx: Prisma.TransactionClient,
  userId: string,
  purpose: InvitePurpose,
): Promise<string> {
  const raw = crypto.randomBytes(32).toString('hex');
  await tx.inviteToken.create({
    data: {
      userId,
      tokenHash: hashToken(raw),
      purpose,
      expiresAt: new Date(Date.now() + INVITE_TTL_HOURS * 3_600_000),
    },
  });
  return raw;
}

/** The path the web app serves for a link (see the /invite/:token screen). */
export const invitePath = (raw: string) => `/invite/${raw}`;
