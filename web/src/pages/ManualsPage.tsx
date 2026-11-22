import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { api } from '../lib/api';
import { EmptyState, Spinner } from '../components/ui';
import { C, Chip, Page, PageHeader, Panel, focusRing } from '../components/design';
import { GUIDES } from '../content/guides';
import { isSafeHttpUrl } from '../lib/safe-url';
import type { UserManual } from '../lib/types';

/** FR-8.4 - all authenticated users can read the user manuals, in sequence. */
export function ManualsPage() {
  const manuals = useQuery({
    queryKey: ['manuals'],
    queryFn: () => api.get<{ data: UserManual[] }>('/manuals'),
  });

  const items = manuals.data?.data ?? [];

  return (
    <Page>
      <PageHeader
        title="User manuals"
        subtitle="How to report, triage and resolve issues in this tracker."
      />

      <Panel title="Built-in guides">
        <ul className="-mx-5 -my-2 divide-y divide-[#E3E8EB]">
          {GUIDES.map((guide) => (
            <li key={guide.slug}>
              <Link
                to={`/manuals/${guide.slug}`}
                className={`flex items-center gap-3 rounded-lg px-5 py-3.5 transition hover:bg-slate-50/70 ${focusRing}`}
              >
                <span className="min-w-0 flex-1">
                  <span className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-medium text-[#171717]">{guide.title}</span>
                    <Chip>Built in</Chip>
                  </span>
                  <span className="mt-0.5 block text-xs text-slate-500">{guide.summary}</span>
                </span>
                <span className="shrink-0 text-xs font-medium" style={{ color: C.indigo }}>
                  Read →
                </span>
              </Link>
            </li>
          ))}
        </ul>
      </Panel>

      <Panel title="More manuals">
        {manuals.isLoading ? (
          <Spinner label="Loading manuals" />
        ) : items.length === 0 ? (
          <EmptyState title="No manuals published yet">
            An administrator can add them under Settings.
          </EmptyState>
        ) : (
          <ol className="-mx-5 divide-y divide-[#E3E8EB]">
            {items.map((manual, index) => (
              <li key={manual.id}>
                {isSafeHttpUrl(manual.url) ? (
                  <a
                    href={manual.url}
                    target="_blank"
                    rel="noreferrer noopener"
                    className="flex items-center gap-3 rounded-lg px-5 py-3.5 transition hover:bg-slate-50/70 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-1"
                  >
                  <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-slate-100 text-xs font-semibold text-slate-600">
                    {index + 1}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium text-[#171717]">
                      {manual.title}
                    </span>
                    <span className="block truncate text-xs text-slate-500">{manual.url}</span>
                  </span>
                  <span
                    className="shrink-0 text-xs font-medium"
                    style={{ color: C.indigo }}
                  >
                    Open →
                  </span>
                  </a>
                ) : (
                  <div className="flex items-center gap-3 px-5 py-3.5">
                    <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-slate-100 text-xs font-semibold text-slate-600">
                      {index + 1}
                    </span>
                    <span className="min-w-0 flex-1 text-sm font-medium text-[#171717]">
                      {manual.title} <span className="font-normal text-slate-500">(invalid link)</span>
                    </span>
                  </div>
                )}
              </li>
            ))}
          </ol>
        )}
      </Panel>
    </Page>
  );
}
