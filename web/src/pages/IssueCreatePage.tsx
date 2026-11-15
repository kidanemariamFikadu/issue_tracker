import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { useQueryClient } from '@tanstack/react-query';
import { ApiError, api, query } from '../lib/api';
import { Alert, Button, Card, Field, StatusBadge, inputClass } from '../components/ui';
import { AttachmentPicker } from '../components/AttachmentPicker';
import type { Agent, Application, Category, Issue, IssueStatus } from '../lib/types';

type Similar = {
  id: string;
  issueNumber: string;
  issue: string;
  status: IssueStatus;
  createdAt: string;
  creator: { id: string; name: string };
};

/** FR-1.1, FR-1.2, FR-1.6 - issue intake. */
export function IssueCreatePage() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  const [applicationId, setApplicationId] = useState('');
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [steps, setSteps] = useState('');
  const [expectedActual, setExpectedActual] = useState('');
  const [categoryId, setCategoryId] = useState('');
  const [agentId, setAgentId] = useState('');
  const [agentSearch, setAgentSearch] = useState('');
  const [files, setFiles] = useState<File[]>([]);

  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);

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

  const agents = useQuery({
    queryKey: ['agents', agentSearch],
    queryFn: () => api.get<{ data: Agent[] }>(`/agents${query({ search: agentSearch })}`),
    staleTime: 60_000,
  });

  // FR-1.6 - up to 5 open issues with a similar title for the same application,
  // looked up as the reporter types rather than only on submit.
  const [debouncedTitle, setDebouncedTitle] = useState('');
  useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedTitle(title.trim()), 450);
    return () => window.clearTimeout(timer);
  }, [title]);

  const similar = useQuery({
    queryKey: ['issues', 'similar', applicationId, debouncedTitle],
    queryFn: () =>
      api.get<{ data: Similar[] }>(
        `/issues/similar${query({ applicationId, title: debouncedTitle })}`,
      ),
    enabled: Boolean(applicationId) && debouncedTitle.length >= 4,
  });

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setError(null);
    setFieldErrors({});
    setBusy(true);

    try {
      const form = new FormData();
      form.set('applicationId', applicationId);
      form.set('issue', title.trim());
      form.set('description', description.trim());
      form.set('stepsToReproduce', steps.trim());
      form.set('expectedActual', expectedActual.trim());
      if (categoryId) form.set('categoryId', categoryId);
      if (agentId) form.set('agentId', agentId);
      files.forEach((file) => form.append('attachments', file));

      const issue = await api.upload<Issue>('/issues', form);
      await queryClient.invalidateQueries({ queryKey: ['issues'] });
      await queryClient.invalidateQueries({ queryKey: ['dashboard'] });
      navigate(`/issues/${issue.id}`, { replace: true });
    } catch (caught) {
      if (caught instanceof ApiError) {
        setError(caught.message);
        setFieldErrors(caught.fieldErrors);
      } else {
        setError('Could not file the issue. Please try again.');
      }
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } finally {
      setBusy(false);
    }
  };

  const matches = similar.data?.data ?? [];

  return (
    <div className="mx-auto max-w-3xl space-y-4">
      <div>
        <h1 className="text-xl font-semibold text-slate-900">Report an issue</h1>
        <p className="mt-1 text-sm text-slate-500">
          The more of this you fill in, the sooner someone can act on it.
        </p>
      </div>

      {error && <Alert tone="error">{error}</Alert>}

      <form onSubmit={(event) => void submit(event)} className="space-y-4">
        <Card>
          <div className="space-y-4">
            <Field label="Application" error={fieldErrors.applicationId} required>
              <select
                className={inputClass}
                value={applicationId}
                onChange={(event) => setApplicationId(event.target.value)}
                required
              >
                <option value="">Choose an application…</option>
                {(applications.data?.data ?? [])
                  .filter((app) => app.active)
                  .map((app) => (
                    <option key={app.id} value={app.id}>
                      {app.name}
                    </option>
                  ))}
              </select>
            </Field>

            <Field
              label="Title"
              hint="A short summary, 3 to 255 characters."
              error={fieldErrors.issue}
              required
            >
              <input
                type="text"
                className={inputClass}
                value={title}
                onChange={(event) => setTitle(event.target.value)}
                minLength={3}
                maxLength={255}
                required
              />
            </Field>

            {/* FR-1.6 - the similar-issue warning, before the reporter submits. */}
            {matches.length > 0 && (
              <Alert tone="warning" title="These open issues look similar">
                <p className="mt-0.5 text-xs">
                  If one of these is the same problem, add a comment there instead of filing a new
                  issue.
                </p>
                <ul className="mt-2 space-y-1">
                  {matches.map((match) => (
                    <li key={match.id} className="flex items-center gap-2 text-sm">
                      <Link
                        to={`/issues/${match.id}`}
                        target="_blank"
                        className="font-mono text-xs font-semibold text-brand-700 hover:underline"
                      >
                        {match.issueNumber}
                      </Link>
                      <span className="min-w-0 flex-1 truncate">{match.issue}</span>
                      <StatusBadge status={match.status} />
                    </li>
                  ))}
                </ul>
              </Alert>
            )}

            <Field label="What happened?" error={fieldErrors.description} required>
              <textarea
                className={inputClass}
                rows={4}
                value={description}
                onChange={(event) => setDescription(event.target.value)}
                placeholder="Describe the problem as you saw it."
                minLength={3}
                required
              />
            </Field>

            <Field
              label="Steps to reproduce"
              hint="Number them if you can, so someone else can follow the same path."
              error={fieldErrors.stepsToReproduce}
              required
            >
              <textarea
                className={inputClass}
                rows={4}
                value={steps}
                onChange={(event) => setSteps(event.target.value)}
                placeholder={'1. Open…\n2. Tap…\n3. The screen shows…'}
                required
              />
            </Field>

            <Field
              label="Expected and actual result"
              hint="What should have happened, and what happened instead."
              error={fieldErrors.expectedActual}
              required
            >
              <textarea
                className={inputClass}
                rows={3}
                value={expectedActual}
                onChange={(event) => setExpectedActual(event.target.value)}
                placeholder="Expected: … Actual: …"
                required
              />
            </Field>

            {/* FR-1.1 - an optional category at intake; triage can change it later. */}
            <Field
              label="Category (optional)"
              hint="Leave this alone if you are not sure — triage will set it."
            >
              <select
                className={inputClass}
                value={categoryId}
                onChange={(event) => setCategoryId(event.target.value)}
              >
                <option value="">Not sure</option>
                {(categories.data?.data ?? [])
                  .filter((category) => category.active)
                  .map((category) => (
                    <option key={category.id} value={category.id}>
                      {category.name}
                    </option>
                  ))}
              </select>
            </Field>

            {/* FR-9.3 - the agent the report came from, optional. */}
            <Field
              label="Lersha agent (optional)"
              hint="If a field agent hit this, tag them so the report can be traced back."
            >
              <div className="space-y-2">
                <input
                  type="search"
                  className={inputClass}
                  placeholder="Search agents by name, phone or ID"
                  value={agentSearch}
                  onChange={(event) => setAgentSearch(event.target.value)}
                />
                <select
                  className={inputClass}
                  value={agentId}
                  onChange={(event) => setAgentId(event.target.value)}
                >
                  <option value="">No agent</option>
                  {(agents.data?.data ?? []).map((agent) => (
                    <option key={agent.id} value={agent.id}>
                      {[agent.firstName, agent.middleName, agent.lastName]
                        .filter(Boolean)
                        .join(' ')}
                      {agent.phone ? ` · ${agent.phone}` : ''}
                    </option>
                  ))}
                </select>
              </div>
            </Field>
          </div>
        </Card>

        {/* FR-1.2 - attachments, previewed before submission. */}
        <Card>
          <AttachmentPicker files={files} onChange={setFiles} />
        </Card>

        <div className="flex items-center justify-end gap-2 pb-6">
          <Button type="button" onClick={() => navigate('/issues')} disabled={busy}>
            Cancel
          </Button>
          <Button type="submit" variant="primary" disabled={busy}>
            {busy ? 'Filing…' : 'File this issue'}
          </Button>
        </div>
      </form>
    </div>
  );
}
