import { useQuery } from '@tanstack/react-query';
import { format } from 'date-fns';
import { ApiError, api } from '../lib/api';
import { formatBytes, type BackupRunView, type BackupStatus } from '../lib/backup';
import { Alert, Card, Spinner } from './ui';

/**
 * NFR-6 - read-only: when the last backup and restore test ran and whether a backup is
 * overdue. Backups are taken by the scheduler (docs/DEPLOYMENT.md, section 9); nothing here
 * starts, downloads or deletes one.
 */
function RunLine({ label, run, emptyText }: { label: string; run: BackupRunView; emptyText: string }) {
  return (
    <div className="grid gap-1 sm:grid-cols-[14rem_1fr]">
      <dt className="text-sm font-medium text-slate-700">{label}</dt>
      <dd className="text-sm text-slate-600">
        {run ? (
          <>
            <time dateTime={run.finishedAt}>{format(new Date(run.finishedAt), 'PPpp')}</time>
            {run.ok ? (
              <span> · {run.sizeBytes != null ? formatBytes(run.sizeBytes) : 'ok'}</span>
            ) : (
              <span className="text-red-700"> · failed{run.errorSummary ? `: ${run.errorSummary}` : ''}</span>
            )}
          </>
        ) : (
          emptyText
        )}
      </dd>
    </div>
  );
}

export function BackupPanel() {
  const status = useQuery({
    queryKey: ['admin', 'backup-status'],
    queryFn: () => api.get<{ data: BackupStatus }>('/admin/backups/status'),
    refetchInterval: 5 * 60_000,
  });

  if (status.isPending) return <Spinner label="Loading backup status" />;
  if (status.isError) {
    return (
      <Alert tone="error">
        {status.error instanceof ApiError ? status.error.message : 'The backup status could not be loaded.'}
      </Alert>
    );
  }
  const s = status.data.data;

  return (
    <div className="space-y-4">
      {s.warning ? (
        <Alert tone="warning" title="Backup needs attention">
          {s.warning}
        </Alert>
      ) : (
        <Alert tone="success">The last backup is less than {s.staleAfterHours} hours old.</Alert>
      )}
      <Card title="Backups">
        <dl className="space-y-3">
          <RunLine label="Last successful backup" run={s.lastSuccessfulBackup} emptyText="None recorded yet." />
          {s.lastBackup && !s.lastBackup.ok && (
            <RunLine label="Latest attempt" run={s.lastBackup} emptyText="" />
          )}
          <RunLine
            label="Last successful restore test"
            run={s.lastSuccessfulRestoreTest}
            emptyText={`None yet. A restore test runs about every ${s.restoreTestEveryDays} days.`}
          />
          {s.lastRestoreTest && !s.lastRestoreTest.ok && (
            <RunLine label="Latest restore test" run={s.lastRestoreTest} emptyText="" />
          )}
        </dl>
        <p className="mt-4 text-xs text-slate-500">
          The scheduler backs up the database and the attachments every night and keeps the files on the
          server. Copy them to another machine too: a backup on the same disk is not enough. See
          docs/DEPLOYMENT.md, section 9.
        </p>
      </Card>
    </div>
  );
}
