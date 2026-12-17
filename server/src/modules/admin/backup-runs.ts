import { Router } from 'express';
import { prisma } from '../../prisma.js';
import { handler } from '../../lib/http.js';
import { requirePermission } from '../../middleware/auth.js';
import {
  STALE_AFTER_HOURS,
  RESTORE_TEST_EVERY_DAYS,
  backupHealth,
  backupWarning,
  type BackupHealth,
} from '../../domain/backup.js';
import { notifyBackupFailure, type BackupFailureKind } from '../../domain/notifications.js';

/**
 * NFR-6 - the record of backups and restore tests (table backup_runs) and the one
 * administrator-only read of it, shown under Settings > Backups. It reports; it never
 * reaches the backup files, and holds no secret (the summary is scrubbed before it gets here).
 */

export type RunKind = 'backup' | 'restore_test';

export type RunRecord = {
  kind: RunKind;
  startedAt: Date;
  finishedAt: Date;
  ok: boolean;
  sizeBytes?: number | null;
  fileName?: string | null;
  errorSummary?: string | null;
};

export async function recordRun(run: RunRecord) {
  return prisma.backupRun.create({
    data: {
      kind: run.kind,
      startedAt: run.startedAt,
      finishedAt: run.finishedAt,
      ok: run.ok,
      sizeBytes: run.sizeBytes == null ? null : BigInt(Math.round(run.sizeBytes)),
      fileName: run.fileName ?? null,
      errorSummary: run.errorSummary ?? null,
    },
  });
}

/** Records a failed run and tells the administrators. Returns how many were told. */
export async function recordFailure(run: Omit<RunRecord, 'ok'>, kind: BackupFailureKind = run.kind) {
  await recordRun({ ...run, ok: false });
  return notifyBackupFailure({ kind, summary: run.errorSummary ?? 'Failed (no details).' });
}

type RunView = {
  startedAt: string;
  finishedAt: string;
  ok: boolean;
  sizeBytes: number | null;
  fileName: string | null;
  errorSummary: string | null;
} | null;

function view(row: Awaited<ReturnType<typeof prisma.backupRun.findFirst>>): RunView {
  if (!row) return null;
  return {
    startedAt: row.startedAt.toISOString(),
    finishedAt: row.finishedAt.toISOString(),
    ok: row.ok,
    sizeBytes: row.sizeBytes == null ? null : Number(row.sizeBytes),
    fileName: row.fileName,
    errorSummary: row.errorSummary,
  };
}

export type BackupStatus = {
  health: BackupHealth;
  warning: string | null;
  staleAfterHours: number;
  restoreTestEveryDays: number;
  lastBackup: RunView;
  lastSuccessfulBackup: RunView;
  lastRestoreTest: RunView;
  lastSuccessfulRestoreTest: RunView;
};

export async function backupStatus(now = new Date()): Promise<BackupStatus> {
  const last = (kind: RunKind, ok?: boolean) =>
    prisma.backupRun.findFirst({
      where: { kind, ...(ok === undefined ? {} : { ok }) },
      orderBy: [{ finishedAt: 'desc' }, { id: 'desc' }],
    });
  const [lastBackup, lastGood, lastTest, lastGoodTest] = await Promise.all([
    last('backup'),
    last('backup', true),
    last('restore_test'),
    last('restore_test', true),
  ]);
  const health = backupHealth(lastGood?.finishedAt ?? null, now);
  return {
    health,
    warning: backupWarning(health, lastGood?.finishedAt ?? null, now),
    staleAfterHours: STALE_AFTER_HOURS,
    restoreTestEveryDays: RESTORE_TEST_EVERY_DAYS,
    lastBackup: view(lastBackup),
    lastSuccessfulBackup: view(lastGood),
    lastRestoreTest: view(lastTest),
    lastSuccessfulRestoreTest: view(lastGoodTest),
  };
}

export const backupRouter = Router();

/** GET /api/admin/backups/status - administrators only (settings.manage). */
backupRouter.get(
  '/backups/status',
  requirePermission('settings.manage'),
  handler(async (_req, res) => {
    res.json({ data: await backupStatus() });
  }),
);
