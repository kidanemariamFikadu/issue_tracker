import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import clsx from 'clsx';
import { api } from '../../lib/api';
import type { MyAction } from '../../lib/incident-api-types';
import { useAuth } from '../../auth/AuthContext';
import { Panel, focusRing } from '../design';
import { day, Flag, ServerError } from './shared';

/** FR-13.13 - my open follow-up actions; administrators also see every overdue one. */
export function MyActionsPanel() {
  const { session } = useAuth();
  const actions = useQuery({
    queryKey: ['incidents', 'actions', 'mine'],
    queryFn: () => api.get<{ data: MyAction[] }>('/incidents/actions/mine'),
  });

  if (actions.isError) return <ServerError error={actions.error} />;
  const rows = actions.data?.data ?? [];
  if (rows.length === 0) return null;

  return (
    <Panel
      title="My follow-up actions"
      description={
        session?.user.role === 'admin'
          ? 'Your open actions, and every overdue one.'
          : 'Your open actions.'
      }
    >
      <ul className="max-h-72 divide-y divide-slate-200 overflow-y-auto">
        {rows.map((action) => (
          <li key={action.id} className="flex flex-wrap items-start gap-x-3 gap-y-1 py-2.5 text-sm">
            <Link
              to={`/incidents/${action.incident.id}`}
              className={clsx('font-mono font-semibold text-secondary hover:underline', focusRing)}
            >
              {action.incident.number}
            </Link>
            <span className="min-w-0 flex-1 basis-48 break-words">{action.description}</span>
            <span className="text-xs text-slate-500">
              {!action.mine && `${action.owner.name} · `}due {day(`${action.dueDate}T00:00:00`)}
            </span>
            {action.overdue && <Flag tone="bad">Overdue</Flag>}
          </li>
        ))}
      </ul>
    </Panel>
  );
}
