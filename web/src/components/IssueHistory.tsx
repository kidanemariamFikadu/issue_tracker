import { useQuery } from '@tanstack/react-query';
import { format, formatDistanceToNow } from 'date-fns';
import { api } from '../lib/api';
import { EmptyState, Spinner } from './ui';
import type { Application, Category, IssueEvent, NamedRef } from '../lib/types';
import { PRIORITY_LABELS, STATUS_LABELS } from '../lib/types';

/** FR-1.5 - edits to the long text fields are too long to quote in a sentence. */
const LONG_FIELDS = ['description', 'steps_to_reproduce', 'expected_actual'];

/**
 * NFR-5 - every change to status, priority, assignee, category or application
 * is recorded with who and when. The stored values are ids, so they are
 * resolved to names here rather than being duplicated into the event rows.
 */
export function IssueHistory({ issueId }: { issueId: string }) {
  const events = useQuery({
    queryKey: ['issues', issueId, 'events'],
    queryFn: () => api.get<{ data: IssueEvent[]; people?: Record<string, { name: string; deactivated: boolean }> }>(`/issues/${issueId}/events`),
  });

  const people = useQuery({
    queryKey: ['users', 'lookup'],
    queryFn: () => api.get<{ data: NamedRef[] }>('/users/lookup'),
    staleTime: 300_000,
  });

  const applications = useQuery({
    queryKey: ['applications'],
    queryFn: () => api.get<{ data: Application[] }>('/applications'),
    staleTime: 300_000,
  });

  const categories = useQuery({
    queryKey: ['categories'],
    queryFn: () => api.get<{ data: Category[] }>('/categories'),
    staleTime: 300_000,
  });

  // FR-3.3 - the server names everyone who appears in this history, a deactivated person included.
  const personName = (id: string): string => {
    const known = events.data?.people?.[id];
    if (known) return known.deactivated ? `${known.name} (deactivated)` : known.name;
    return people.data?.data.find((p) => p.id === id)?.name ?? 'someone else';
  };

  const label = (field: string, value: string | null): string => {
    if (value === null) return 'nothing';
    switch (field) {
      case 'status':
        return STATUS_LABELS[value as keyof typeof STATUS_LABELS] ?? value;
      case 'priority':
        return PRIORITY_LABELS[value as keyof typeof PRIORITY_LABELS] ?? value;
      case 'assignee':
        return personName(value);
      case 'application':
        return applications.data?.data.find((a) => String(a.id) === value)?.name ?? value;
      case 'category':
        return categories.data?.data.find((c) => String(c.id) === value)?.name ?? value;
      default:
        return value;
    }
  };

  const FIELD_NAMES: Record<string, string> = {
    status: 'Status',
    priority: 'Priority',
    assignee: 'Assignee',
    category: 'Category',
    application: 'Application',
    duplicate_of: 'Duplicate of',
    title: 'Title',
    description: 'Description',
    steps_to_reproduce: 'Steps to reproduce',
    expected_actual: 'Expected and actual result',
    deleted: 'Deletion',
    restored: 'Restoration',
  };

  if (events.isLoading) return <Spinner label="Loading history" />;

  const items = events.data?.data ?? [];
  if (items.length === 0) {
    return <EmptyState title="No changes recorded yet" />;
  }

  return (
    <ol className="space-y-3">
      {items.map((event) => (
        <li key={event.id} className="flex gap-3 text-sm">
          <span
            className="mt-1.5 h-2 w-2 shrink-0 rounded-full bg-secondary"
            aria-hidden
          />
          <div className="min-w-0 flex-1">
            <p className="text-slate-700">
              <span className="font-semibold text-[#171717]">
                {/* A null actor is the scheduled job (FR-2.5 auto-close), or the end user of a module-filed issue (FR-3.3). */}
                {event.actor
                  ? `${event.actor.name}${event.actor.deactivated ? ' (deactivated)' : ''}`
                  : event.reporter
                    ? event.reporter.name
                    : 'The system'}
              </span>{' '}
              {!event.actor && event.reporter && (
                <span className="text-slate-500">via {event.reporter.app} </span>
              )}
              {/* FR-8.5 - these two read as actions, not field changes. */}
              {event.field === 'deleted' ? (
                <>deleted this issue</>
              ) : event.field === 'restored' ? (
                <>restored this issue</>
              ) : event.field === 'attachment_added' ? (
                <>
                  added the file <strong className="font-medium">{event.newValue}</strong>
                </>
              ) : event.field === 'attachment_removed' ? (
                <>
                  removed the file <strong className="font-medium">{event.oldValue}</strong>
                </>
              ) : LONG_FIELDS.includes(event.field) ? (
                <>
                  edited <span className="text-slate-500">{FIELD_NAMES[event.field]}</span>
                </>
              ) : event.oldValue === null ? (
                <>
                  set <span className="text-slate-500">{FIELD_NAMES[event.field] ?? event.field}</span>{' '}
                  to <strong className="font-medium">{label(event.field, event.newValue)}</strong>
                </>
              ) : (
                <>
                  changed{' '}
                  <span className="text-slate-500">{FIELD_NAMES[event.field] ?? event.field}</span>{' '}
                  from <strong className="font-medium">{label(event.field, event.oldValue)}</strong>{' '}
                  to <strong className="font-medium">{label(event.field, event.newValue)}</strong>
                </>
              )}
            </p>
            {LONG_FIELDS.includes(event.field) && (
              <details className="my-1 text-xs text-slate-600">
                <summary className="cursor-pointer">Show the earlier text</summary>
                <p className="mt-1 whitespace-pre-wrap">{event.oldValue}</p>
              </details>
            )}
            <time
              className="text-xs text-slate-400"
              dateTime={event.createdAt}
              title={format(new Date(event.createdAt), 'PPpp')}
            >
              {formatDistanceToNow(new Date(event.createdAt), { addSuffix: true })}
            </time>
          </div>
        </li>
      ))}
    </ol>
  );
}
