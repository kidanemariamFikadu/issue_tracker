/** NFR-6 - what GET /admin/backups/status returns (dates as ISO text). */
export type BackupRunView = {
  startedAt: string;
  finishedAt: string;
  ok: boolean;
  sizeBytes: number | null;
  fileName: string | null;
  errorSummary: string | null;
} | null;

export type BackupStatus = {
  health: 'ok' | 'stale' | 'never';
  warning: string | null;
  staleAfterHours: number;
  restoreTestEveryDays: number;
  lastBackup: BackupRunView;
  lastSuccessfulBackup: BackupRunView;
  lastRestoreTest: BackupRunView;
  lastSuccessfulRestoreTest: BackupRunView;
};

/** 1536 -> "1.5 KB". */
export function formatBytes(bytes: number | null): string {
  if (bytes == null) return '-';
  if (bytes < 1024) return `${bytes} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let value = bytes / 1024;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${value >= 100 ? Math.round(value) : value.toFixed(1)} ${units[unit]}`;
}
