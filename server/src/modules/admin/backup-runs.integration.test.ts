import { describe, expect, it } from 'vitest';
import { prisma } from '../../prisma.js';
import { api, makeUser, signIn } from '../../test/factories.js';
import { backupStatus, recordFailure, recordRun } from './backup-runs.js';
import { checkBackupFreshness } from '../../commands/backup-jobs.js';

/**
 * NFR-6 - the record of backups and restore tests, the administrators' notice when one
 * fails, and the administrators-only status read. pg_dump itself is not run here.
 */

const hoursAgo = (h: number) => new Date(Date.now() - h * 3_600_000);

const good = (h: number, extra: Partial<Parameters<typeof recordRun>[0]> = {}) =>
  recordRun({ kind: 'backup', startedAt: hoursAgo(h + 0.01), finishedAt: hoursAgo(h), ok: true, sizeBytes: 12345, fileName: 'f.dump', ...extra });

describe('backup status', () => {
  it('is "never" with no record, "ok" after a good backup and "stale" after 36 hours', async () => {
    expect((await backupStatus()).health).toBe('never');
    expect((await backupStatus()).warning).toMatch(/No backup/);

    await good(2);
    const ok = await backupStatus();
    expect(ok.health).toBe('ok');
    expect(ok.warning).toBeNull();
    expect(ok.lastSuccessfulBackup?.sizeBytes).toBe(12345);

    await prisma.backupRun.deleteMany();
    await good(40);
    const stale = await backupStatus();
    expect(stale.health).toBe('stale');
    expect(stale.warning).toMatch(/36 hours/);
  });

  it('a failure does not refresh the last success, and the latest attempt shows it', async () => {
    await good(40);
    await recordFailure({ kind: 'backup', startedAt: hoursAgo(1), finishedAt: hoursAgo(1), errorSummary: 'pg_dump failed (exit 1): boom' });
    const s = await backupStatus();
    expect(s.health).toBe('stale');
    expect(s.lastBackup?.ok).toBe(false);
    expect(s.lastBackup?.errorSummary).toContain('boom');
    expect(s.lastSuccessfulBackup?.ok).toBe(true);
  });

  it('keeps restore tests apart from backups', async () => {
    await recordRun({ kind: 'restore_test', startedAt: hoursAgo(1), finishedAt: hoursAgo(1), ok: true });
    const s = await backupStatus();
    expect(s.health).toBe('never');
    expect(s.lastSuccessfulRestoreTest?.ok).toBe(true);
    expect(s.lastBackup).toBeNull();
  });
});

describe('failure notices', () => {
  it('go to active administrators only, as backup.failed with no secret', async () => {
    const a1 = await makeUser({ role: 'admin' });
    const a2 = await makeUser({ role: 'admin' });
    const off = await makeUser({ role: 'admin', status: 'inactive' });
    const dev = await makeUser({ role: 'dev' });
    const told = await recordFailure({
      kind: 'restore_test',
      startedAt: hoursAgo(1),
      finishedAt: hoursAgo(1),
      errorSummary: 'The database user "x" may not create databases.',
    });
    expect(told).toBe(2);
    const notes = await prisma.notification.findMany({ orderBy: { createdAt: 'asc' } });
    expect(notes.map((n) => n.notifiableId).sort()).toEqual([a1.id, a2.id].sort());
    expect(notes.every((n) => n.type === 'backup.failed')).toBe(true);
    expect(notes[0]!.data).toEqual({ failureKind: 'restore_test', summary: 'The database user "x" may not create databases.' });
    for (const u of [off, dev]) expect(await prisma.notification.count({ where: { notifiableId: u.id } })).toBe(0);

    // Listed to an admin, hidden once they are no longer one.
    const agent = await signIn(a1);
    const listed = await agent.get('/api/notifications').expect(200);
    expect(listed.body.data.map((n: { type: string }) => n.type)).toEqual(['backup.failed']);
    await prisma.user.update({ where: { id: a1.id }, data: { role: 'dev' } });
    const demoted = await agent.get('/api/notifications/summary').expect(200);
    expect(demoted.body.unreadCount).toBe(0);
  });

  it('the freshness check tells the administrators once it is stale, and not before', async () => {
    const admin = await makeUser({ role: 'admin' });
    await good(5);
    expect((await checkBackupFreshness()).told).toBe(0);
    await prisma.backupRun.deleteMany();
    await good(50);
    const result = await checkBackupFreshness();
    expect(result.health).toBe('stale');
    expect(result.told).toBe(1);
    const note = await prisma.notification.findFirstOrThrow({ where: { notifiableId: admin.id } });
    expect(note.data).toMatchObject({ failureKind: 'overdue' });
  });
});

describe('GET /api/admin/backups/status', () => {
  it('is for administrators; a developer, a reporter and a visitor are refused', async () => {
    await good(1);
    const admin = await signIn(await makeUser({ role: 'admin' }));
    const res = await admin.get('/api/admin/backups/status').expect(200);
    expect(res.body.data.health).toBe('ok');
    expect(res.body.data.lastSuccessfulBackup.fileName).toBe('f.dump');
    expect(JSON.stringify(res.body)).not.toMatch(/postgres(ql)?:\/\//);

    await (await signIn(await makeUser({ role: 'dev' }))).get('/api/admin/backups/status').expect(403);
    await (await signIn(await makeUser({ role: 'user' }))).get('/api/admin/backups/status').expect(403);
    await api().get('/api/admin/backups/status').expect(401);
  });
});
