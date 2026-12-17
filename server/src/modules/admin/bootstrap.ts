import { prisma, notDeleted } from '../../prisma.js';
import { planBootstrap, type BootstrapInput } from '../../domain/admin-bootstrap.js';
import { createInviteToken } from './invites.js';

export type BootstrapResult =
  | { status: 'created' | 'reissued'; email: string; token: string }
  | { status: 'refused'; message: string };

/**
 * Creates the first administrator (or reissues a never-used setup link).
 * No password is involved: the account is created exactly as the Users screen
 * invites one (active, `invitedAt` set, no password, address unverified), and the
 * person chooses a password and enrols two-factor after following the link.
 */
export async function bootstrapAdmin(input: BootstrapInput): Promise<BootstrapResult> {
  return prisma.$transaction(
    async (tx) => {
      const admins = await tx.user.findMany({
        where: { ...notDeleted, role: 'admin', status: 'active' },
        select: { email: true, passwordHash: true },
      });
      const owner = await tx.user.findUnique({
        where: { email: input.email },
        select: { role: true, status: true, passwordHash: true },
      });
      const plan = planBootstrap(
        {
          activeAdmins: admins.map((a) => ({ email: a.email, hasPassword: a.passwordHash != null })),
          emailOwner: owner ? { role: owner.role, status: owner.status, hasPassword: owner.passwordHash != null } : null,
        },
        input,
      );
      if (plan.action === 'refuse') return { status: 'refused', message: plan.message } as const;

      if (plan.action === 'create') {
        const user = await tx.user.create({
          data: { name: input.name, email: input.email, role: 'admin', status: 'active', invitedAt: new Date() },
          select: { id: true },
        });
        const token = await createInviteToken(tx, user.id, 'invite');
        return { status: 'created', email: input.email, token } as const;
      }

      const user = await tx.user.findUniqueOrThrow({ where: { email: plan.email }, select: { id: true } });
      // An earlier unused link stops working, as with a password reset.
      await tx.inviteToken.updateMany({ where: { userId: user.id, usedAt: null }, data: { usedAt: new Date() } });
      const token = await createInviteToken(tx, user.id, 'invite');
      return { status: 'reissued', email: plan.email, token } as const;
    },
    // Two deployments starting at once must not both create an admin.
    { isolationLevel: 'Serializable' },
  );
}
