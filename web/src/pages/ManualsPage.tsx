import { useQuery } from '@tanstack/react-query';
import { api } from '../lib/api';
import { Card, EmptyState, Spinner } from '../components/ui';
import type { UserManual } from '../lib/types';

/** FR-8.4 - all authenticated users can read the user manuals, in sequence. */
export function ManualsPage() {
  const manuals = useQuery({
    queryKey: ['manuals'],
    queryFn: () => api.get<{ data: UserManual[] }>('/manuals'),
  });

  if (manuals.isLoading) return <Spinner label="Loading manuals" />;

  const items = manuals.data?.data ?? [];

  return (
    <div className="mx-auto max-w-3xl space-y-4">
      <div>
        <h1 className="text-xl font-semibold text-slate-900">User manuals</h1>
        <p className="mt-1 text-sm text-slate-500">
          How to report, triage and resolve issues in this tracker.
        </p>
      </div>

      <Card className="overflow-hidden">
        {items.length === 0 ? (
          <EmptyState title="No manuals published yet">
            An administrator can add them under Settings.
          </EmptyState>
        ) : (
          <ol className="-mx-4 divide-y divide-slate-100">
            {items.map((manual, index) => (
              <li key={manual.id}>
                <a
                  href={manual.url}
                  target="_blank"
                  rel="noreferrer noopener"
                  className="flex items-center gap-3 px-4 py-3 hover:bg-slate-50"
                >
                  <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-slate-100 text-xs font-semibold text-slate-600">
                    {index + 1}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium text-slate-900">
                      {manual.title}
                    </span>
                    <span className="block truncate text-xs text-slate-500">{manual.url}</span>
                  </span>
                  <span className="shrink-0 text-xs font-medium text-brand-700">Open →</span>
                </a>
              </li>
            ))}
          </ol>
        )}
      </Card>
    </div>
  );
}
