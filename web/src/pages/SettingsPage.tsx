import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { format } from 'date-fns';
import clsx from 'clsx';
import { ApiError, api, query } from '../lib/api';
import { useAuth } from '../auth/AuthContext';
import {
  Alert,
  Button,
  Card,
  EmptyState,
  Field,
  Spinner,
  inputClass,
} from '../components/ui';
import { Page, PageHeader, Segmented, focusRing, table } from '../components/design';
import { AppIntegrationPanel } from '../components/AppIntegrationPanel';
import { BrandingPanel } from '../components/BrandingPanel';
import { LanguagesPanel } from '../components/LanguagesPanel';
import type {
  AdminUser,
  Application,
  Category,
  Paginated,
  Role,
  UserManual,
} from '../lib/types';

type Section = 'users' | 'applications' | 'categories' | 'manuals' | 'languages' | 'branding';

const SECTIONS: { key: Section; label: string }[] = [
  { key: 'users', label: 'Users' },
  { key: 'applications', label: 'Applications' },
  { key: 'categories', label: 'Categories' },
  { key: 'manuals', label: 'User manuals' },
  { key: 'languages', label: 'Languages' },
  { key: 'branding', label: 'Branding' },
];

/** FR-8.1 .. FR-8.4 - administration. */
export function SettingsPage() {
  // The section lives in the URL so the Languages editor's ?lang= can sit beside it (FR-4.4).
  const [params, setParams] = useSearchParams();
  const requested = params.get('section');
  const section: Section = SECTIONS.some((item) => item.key === requested)
    ? (requested as Section)
    : 'users';
  const setSection = (next: Section) => setParams({ section: next });

  return (
    <Page>
      <PageHeader
        title="Settings"
        subtitle="Accounts, the products issues are filed against, the triage taxonomy and the manuals."
      />

      <div className="overflow-x-auto">
        <Segmented<Section>
          label="Settings sections"
          value={section}
          options={SECTIONS.map((item) => ({ value: item.key, label: item.label }))}
          onChange={setSection}
        />
      </div>

      {section === 'users' && <UsersSection />}
      {section === 'applications' && <ApplicationsSection />}
      {section === 'categories' && <CategoriesSection />}
      {section === 'manuals' && <ManualsSection />}
      {section === 'languages' && <LanguagesPanel />}
      {section === 'branding' && <BrandingPanel />}
    </Page>
  );
}

/* ---------------------------------------------------------------------------
 * FR-8.1 - users
 * ------------------------------------------------------------------------- */

function UsersSection() {
  const queryClient = useQueryClient();
  const { session } = useAuth();

  const [search, setSearch] = useState('');
  const [inviting, setInviting] = useState(false);
  const [editing, setEditing] = useState<AdminUser | null>(null);
  const [link, setLink] = useState<{ title: string; url: string } | null>(null);
  const [error, setError] = useState<string | null>(null);

  const users = useQuery({
    queryKey: ['admin', 'users', search],
    queryFn: () => api.get<Paginated<AdminUser>>(`/admin/users${query({ search, perPage: 50 })}`),
  });

  const applications = useQuery({
    queryKey: ['applications'],
    queryFn: () => api.get<{ data: Application[] }>('/applications'),
    staleTime: 300_000,
  });

  const invalidate = () => queryClient.invalidateQueries({ queryKey: ['admin', 'users'] });
  const fail = (caught: unknown) =>
    setError(caught instanceof ApiError ? caught.message : 'That did not go through.');

  const resetPassword = useMutation({
    mutationFn: (user: AdminUser) =>
      api.post<{ resetPath: string }>(`/admin/users/${user.id}/password-reset`),
    onSuccess: (result, user) =>
      setLink({
        title: `Password reset link for ${user.name}`,
        url: `${window.location.origin}${result.resetPath}`,
      }),
    onError: fail,
  });

  const setStatus = useMutation({
    mutationFn: (payload: { id: string; status: 'active' | 'inactive' }) =>
      api.patch<unknown>(`/admin/users/${payload.id}`, { status: payload.status }),
    onSuccess: invalidate,
    onError: fail,
  });

  return (
    <div className="space-y-4">
      {error && <Alert tone="error">{error}</Alert>}

      {/* There is no email channel in this system (1.3, Q5), so invite and reset
          links are handed to the administrator to pass on. */}
      {link && (
        <Alert tone="info" title={link.title}>
          <code className="mt-1 block break-all rounded-lg bg-white px-2 py-1 font-mono text-xs text-slate-800">
            {link.url}
          </code>
          <p className="mt-1 text-xs">
            Send this to them yourself — the tracker does not send email. It expires in 72 hours.
          </p>
          <button
            type="button"
            onClick={() => setLink(null)}
            className="mt-1 text-xs font-medium underline"
          >
            Dismiss
          </button>
        </Alert>
      )}

      <div className="flex flex-wrap items-center justify-between gap-3">
        <input
          type="search"
          className={`${inputClass} max-w-xs`}
          placeholder="Search by name or email"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
        />
        <Button variant="primary" size="sm" onClick={() => setInviting(true)}>
          Invite a user
        </Button>
      </div>

      {inviting && (
        <InviteForm
          applications={applications.data?.data ?? []}
          onClose={() => setInviting(false)}
          onInvited={(user, token) => {
            setInviting(false);
            setLink({
              title: `Invite link for ${user.name}`,
              url: `${window.location.origin}/invite/${token}`,
            });
            void invalidate();
          }}
        />
      )}

      {editing && (
        <EditUserForm
          user={editing}
          applications={applications.data?.data ?? []}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            void invalidate();
          }}
          onError={fail}
        />
      )}

      <Card className="overflow-hidden">
        {users.isLoading ? (
          <Spinner label="Loading users" />
        ) : (users.data?.data ?? []).length === 0 ? (
          <EmptyState title="No users match that search" />
        ) : (
          <div className="table-scroll">
            <table className="w-full min-w-[52rem] text-sm">
              <thead>
                <tr className={table.head}>
                  <th className={table.headCell}>Name</th>
                  <th className={table.headCell}>Role</th>
                  <th className={table.headCell}>Applications</th>
                  <th className={table.headCell}>2FA</th>
                  <th className={table.headCell}>State</th>
                  <th className="pb-2 font-semibold">Actions</th>
                </tr>
              </thead>
              <tbody className={table.body}>
                {users.data!.data.map((user) => (
                  <tr key={user.id} className={table.row}>
                    <td className="py-3 pr-3 align-top">
                      <span className="block font-medium text-slate-900">{user.name}</span>
                      <span className="block text-xs text-slate-500">{user.email}</span>
                    </td>
                    <td className="py-3 pr-3 align-top text-slate-700">
                      {roleLabel(user.role)}
                    </td>
                    <td className="max-w-[14rem] py-3 pr-3 align-top text-xs text-slate-600">
                      {user.role === 'user'
                        ? user.applications.map((a) => a.name).join(', ') || (
                            <span className="text-amber-700">none attached</span>
                          )
                        : 'all'}
                    </td>
                    <td className="py-3 pr-3 align-top">
                      {user.twoFactorEnabled ? (
                        <span className="inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium bg-[#dcfce7] text-[#166534]">on</span>
                      ) : (
                        <span className="inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium bg-slate-100 text-slate-500">off</span>
                      )}
                    </td>
                    <td className="py-3 pr-3 align-top">
                      {user.status === 'inactive' ? (
                        <span className="inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium bg-slate-100 text-slate-500">inactive</span>
                      ) : user.pendingInvite ? (
                        <span className="inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium bg-[#ffedd5] text-[#9a3412]">invite pending</span>
                      ) : (
                        <span className="inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium bg-[#dcfce7] text-[#166534]">active</span>
                      )}
                    </td>
                    <td className="py-3 align-top">
                      <div className="flex flex-wrap gap-1">
                        <button
                          type="button"
                          onClick={() => setEditing(user)}
                          className="rounded-full px-3 py-1 text-xs font-medium text-slate-600 hover:bg-slate-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-slate-900"
                        >
                          Edit
                        </button>
                        {user.status === 'active' && (
                          <button
                            type="button"
                            onClick={() => resetPassword.mutate(user)}
                            className="rounded-full px-3 py-1 text-xs font-medium text-slate-600 hover:bg-slate-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-slate-900"
                          >
                            Reset password
                          </button>
                        )}
                        {user.id !== session!.user.id && (
                          <button
                            type="button"
                            onClick={() => {
                              const next = user.status === 'active' ? 'inactive' : 'active';
                              const message =
                                next === 'inactive'
                                  ? `Deactivate ${user.name}? They will be signed out, and their open assignments return to the triage queue.`
                                  : `Reactivate ${user.name}?`;
                              if (window.confirm(message)) {
                                setStatus.mutate({ id: user.id, status: next });
                              }
                            }}
                            className="rounded-full px-3 py-1 text-xs font-medium text-red-700 hover:bg-red-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-slate-900"
                          >
                            {user.status === 'active' ? 'Deactivate' : 'Reactivate'}
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}

function InviteForm({
  applications,
  onClose,
  onInvited,
}: {
  applications: Application[];
  onClose: () => void;
  onInvited: (user: AdminUser, token: string) => void;
}) {
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<Role>('user');
  const [applicationIds, setApplicationIds] = useState<number[]>([]);
  const [error, setError] = useState<string | null>(null);

  const invite = useMutation({
    mutationFn: () =>
      api.post<{ user: AdminUser; inviteToken: string }>('/admin/users', {
        name: name.trim(),
        email: email.trim(),
        role,
        applicationIds,
      }),
    onSuccess: (result) => onInvited(result.user, result.inviteToken),
    onError: (caught) =>
      setError(caught instanceof ApiError ? caught.message : 'Could not send that invite.'),
  });

  return (
    <Card title="Invite a user">
      <form
        onSubmit={(event) => {
          event.preventDefault();
          setError(null);
          invite.mutate();
        }}
        className="space-y-3"
      >
        {error && <Alert tone="error">{error}</Alert>}

        <div className="grid gap-3 sm:grid-cols-3">
          <Field label="Name" required>
            <input
              className={inputClass}
              value={name}
              onChange={(event) => setName(event.target.value)}
              required
            />
          </Field>
          <Field label="Email address" required>
            <input
              type="email"
              className={inputClass}
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              required
            />
          </Field>
          <Field
            label="Role"
            hint={role === 'user' ? undefined : 'Two-factor authentication will be required.'}
            required
          >
            <select
              className={inputClass}
              value={role}
              onChange={(event) => setRole(event.target.value as Role)}
            >
              <option value="user">Reporter</option>
              <option value="dev">Developer</option>
              <option value="admin">Administrator</option>
            </select>
          </Field>
        </div>

        {/* Q2 - a reporter sees only the applications they are attached to. */}
        {role === 'user' && (
          <Field
            label="Applications they can see"
            hint="A reporter sees their own issues plus issues for these applications."
          >
            <ApplicationPicker
              applications={applications}
              selected={applicationIds}
              onChange={setApplicationIds}
            />
          </Field>
        )}

        <p className="text-xs text-slate-500">
          They set their own password from the invite link. Administrators never see or set it.
        </p>

        <div className="flex gap-2">
          <Button type="submit" variant="primary" size="sm" disabled={invite.isPending}>
            {invite.isPending ? 'Creating…' : 'Create invite'}
          </Button>
          <Button type="button" size="sm" onClick={onClose}>
            Cancel
          </Button>
        </div>
      </form>
    </Card>
  );
}

function EditUserForm({
  user,
  applications,
  onClose,
  onSaved,
  onError,
}: {
  user: AdminUser;
  applications: Application[];
  onClose: () => void;
  onSaved: () => void;
  onError: (caught: unknown) => void;
}) {
  const [name, setName] = useState(user.name);
  const [role, setRole] = useState<Role>(user.role);
  const [applicationIds, setApplicationIds] = useState<number[]>(
    user.applications.map((a) => a.id),
  );

  const save = useMutation({
    mutationFn: () =>
      api.patch<unknown>(`/admin/users/${user.id}`, {
        name: name.trim(),
        role,
        applicationIds,
      }),
    onSuccess: onSaved,
    onError,
  });

  return (
    <Card title={`Edit ${user.name}`}>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          save.mutate();
        }}
        className="space-y-3"
      >
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Name" required>
            <input
              className={inputClass}
              value={name}
              onChange={(event) => setName(event.target.value)}
              required
            />
          </Field>
          <Field label="Role">
            <select
              className={inputClass}
              value={role}
              onChange={(event) => setRole(event.target.value as Role)}
            >
              <option value="user">Reporter</option>
              <option value="dev">Developer</option>
              <option value="admin">Administrator</option>
            </select>
          </Field>
        </div>

        <Field label="Applications they can see" hint="Only applies to reporters.">
          <ApplicationPicker
            applications={applications}
            selected={applicationIds}
            onChange={setApplicationIds}
          />
        </Field>

        <p className="text-xs text-slate-500">
          {user.email} · joined {format(new Date(user.createdAt), 'd MMM yyyy')} ·{' '}
          {user._count.reportedIssues} reported, {user._count.assignedIssues} assigned
        </p>

        <div className="flex gap-2">
          <Button type="submit" variant="primary" size="sm" disabled={save.isPending}>
            {save.isPending ? 'Saving…' : 'Save changes'}
          </Button>
          <Button type="button" size="sm" onClick={onClose}>
            Cancel
          </Button>
        </div>
      </form>
    </Card>
  );
}

function ApplicationPicker({
  applications,
  selected,
  onChange,
}: {
  applications: Application[];
  selected: number[];
  onChange: (ids: number[]) => void;
}) {
  return (
    <div className="flex flex-wrap gap-2">
      {applications.length === 0 && (
        <span className="text-xs text-slate-500">No applications defined yet.</span>
      )}
      {applications.map((application) => {
        const active = selected.includes(application.id);
        return (
          <button
            key={application.id}
            type="button"
            aria-pressed={active}
            onClick={() =>
              onChange(
                active
                  ? selected.filter((id) => id !== application.id)
                  : [...selected, application.id],
              )
            }
            className={clsx(
              'rounded-full px-3 py-1 text-xs font-medium transition',
              focusRing,
              active
                ? 'bg-[#171717] text-white'
                : 'border border-[#E3E8EB] bg-white text-slate-600 hover:border-slate-300 hover:text-slate-900',
            )}
          >
            {application.name}
          </button>
        );
      })}
    </div>
  );
}

/* ---------------------------------------------------------------------------
 * FR-8.2 / FR-8.3 - applications and categories
 * ------------------------------------------------------------------------- */

function ApplicationsSection() {
  const [registering, setRegistering] = useState<Application | null>(null);

  const applications = useQuery({
    queryKey: ['applications'],
    queryFn: () => api.get<{ data: Application[] }>('/applications'),
    staleTime: 300_000,
  });

  return (
    <div className="space-y-4">
      <NamedListSection<Application>
        title="Applications"
        description="The products issues can be filed against."
        listKey={['applications']}
        listPath="/applications"
        writePath="/admin/applications"
      />

      {/* FR-12.1 - registering an app for the embedded reporting module. */}
      <Card title="Embedded reporting module">
        <p className="mb-3 text-sm text-slate-500">
          Register an application so its own users can report problems from inside it, without a
          tracker account. Choose one to set up or review.
        </p>
        <div className="flex flex-wrap gap-2">
          {(applications.data?.data ?? []).map((application) => (
            <button
              key={application.id}
              type="button"
              onClick={() =>
                setRegistering((current) =>
                  current?.id === application.id ? null : application,
                )
              }
              className={clsx(
                'rounded-full px-3.5 py-1.5 text-sm font-medium transition',
                focusRing,
                registering?.id === application.id
                  ? 'bg-[#171717] text-white'
                  : 'border border-[#E3E8EB] bg-white text-slate-600 hover:border-slate-300 hover:text-slate-900',
              )}
            >
              {application.name}
            </button>
          ))}
        </div>
      </Card>

      {registering && <AppIntegrationPanel application={registering} />}
    </div>
  );
}

function CategoriesSection() {
  return (
    <NamedListSection<Category>
      title="Categories"
      description="The triage taxonomy, for example Bug."
      listKey={['categories']}
      listPath="/categories"
      writePath="/admin/categories"
    />
  );
}

function NamedListSection<T extends { id: number; name: string; active: boolean }>({
  title,
  description,
  listKey,
  listPath,
  writePath,
}: {
  title: string;
  description: string;
  listKey: string[];
  listPath: string;
  writePath: string;
}) {
  const queryClient = useQueryClient();
  const [name, setName] = useState('');
  const [editingId, setEditingId] = useState<number | null>(null);
  const [editName, setEditName] = useState('');
  const [error, setError] = useState<string | null>(null);

  const list = useQuery({
    queryKey: listKey,
    queryFn: () => api.get<{ data: T[] }>(listPath),
  });

  const invalidate = () => queryClient.invalidateQueries({ queryKey: listKey });
  const fail = (caught: unknown) =>
    setError(caught instanceof ApiError ? caught.message : 'That did not go through.');

  const create = useMutation({
    mutationFn: () => api.post<T>(writePath, { name: name.trim() }),
    onSuccess: () => {
      setName('');
      setError(null);
      void invalidate();
    },
    onError: fail,
  });

  const rename = useMutation({
    mutationFn: (id: number) => api.patch<T>(`${writePath}/${id}`, { name: editName.trim() }),
    onSuccess: () => {
      setEditingId(null);
      void invalidate();
    },
    onError: fail,
  });

  const setActive = useMutation({
    mutationFn: (payload: { id: number; active: boolean }) =>
      api.patch<T>(`${writePath}/${payload.id}`, { active: payload.active }),
    onSuccess: invalidate,
    onError: fail,
  });

  return (
    <div className="space-y-4">
      {error && <Alert tone="error">{error}</Alert>}

      <Card title={title}>
        <p className="mb-3 text-sm text-slate-500">{description}</p>

        <form
          onSubmit={(event) => {
            event.preventDefault();
            setError(null);
            create.mutate();
          }}
          className="flex flex-wrap items-end gap-2"
        >
          <label className="min-w-[14rem] flex-1">
            <span className="mb-1 block text-sm font-medium text-slate-800">Add a new one</span>
            <input
              className={inputClass}
              value={name}
              onChange={(event) => setName(event.target.value)}
              maxLength={120}
              required
            />
          </label>
          <Button
            type="submit"
            variant="primary"
            size="sm"
            disabled={create.isPending || name.trim().length === 0}
          >
            Add
          </Button>
        </form>
      </Card>

      <Card className="overflow-hidden">
        {list.isLoading ? (
          <Spinner />
        ) : (list.data?.data ?? []).length === 0 ? (
          <EmptyState title={`No ${title.toLowerCase()} yet`} />
        ) : (
          <ul className="-mx-5 divide-y divide-[#E3E8EB]">
            {list.data!.data.map((item) => (
              <li key={item.id} className="flex items-center gap-3 px-5 py-3">
                {editingId === item.id ? (
                  <form
                    onSubmit={(event) => {
                      event.preventDefault();
                      rename.mutate(item.id);
                    }}
                    className="flex flex-1 flex-wrap items-center gap-2"
                  >
                    <input
                      className={`${inputClass} max-w-xs`}
                      value={editName}
                      onChange={(event) => setEditName(event.target.value)}
                      required
                      autoFocus
                    />
                    <Button type="submit" size="sm" variant="primary" disabled={rename.isPending}>
                      Save
                    </Button>
                    <Button type="button" size="sm" onClick={() => setEditingId(null)}>
                      Cancel
                    </Button>
                  </form>
                ) : (
                  <>
                    <span className="min-w-0 flex-1">
                      <span className="block text-sm font-medium text-slate-900">{item.name}</span>
                      {!item.active && (
                        <span className="block text-xs text-slate-500">
                          inactive — hidden from new issues, kept on existing ones
                        </span>
                      )}
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        setEditingId(item.id);
                        setEditName(item.name);
                      }}
                      className="rounded-full px-3 py-1 text-xs font-medium text-slate-600 hover:bg-slate-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-slate-900"
                    >
                      Rename
                    </button>
                    <button
                      type="button"
                      onClick={() => setActive.mutate({ id: item.id, active: !item.active })}
                      className="rounded-full px-3 py-1 text-xs font-medium text-slate-600 hover:bg-slate-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-slate-900"
                    >
                      {item.active ? 'Deactivate' : 'Reactivate'}
                    </button>
                  </>
                )}
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}

/* ---------------------------------------------------------------------------
 * FR-8.4 - user manuals
 * ------------------------------------------------------------------------- */

function ManualsSection() {
  const queryClient = useQueryClient();
  const [title, setTitle] = useState('');
  const [url, setUrl] = useState('');
  const [sequence, setSequence] = useState('0');
  const [error, setError] = useState<string | null>(null);

  const manuals = useQuery({
    queryKey: ['manuals'],
    queryFn: () => api.get<{ data: UserManual[] }>('/manuals'),
  });

  const invalidate = () => queryClient.invalidateQueries({ queryKey: ['manuals'] });
  const fail = (caught: unknown) =>
    setError(caught instanceof ApiError ? caught.message : 'That did not go through.');

  const create = useMutation({
    mutationFn: () =>
      api.post<UserManual>('/admin/manuals', {
        title: title.trim(),
        url: url.trim(),
        sequence: Number(sequence) || 0,
      }),
    onSuccess: () => {
      setTitle('');
      setUrl('');
      setSequence('0');
      setError(null);
      void invalidate();
    },
    onError: fail,
  });

  const remove = useMutation({
    mutationFn: (id: number) => api.delete<void>(`/admin/manuals/${id}`),
    onSuccess: invalidate,
    onError: fail,
  });

  const reorder = useMutation({
    mutationFn: (payload: { id: number; sequence: number }) =>
      api.patch<UserManual>(`/admin/manuals/${payload.id}`, { sequence: payload.sequence }),
    onSuccess: invalidate,
    onError: fail,
  });

  const items = manuals.data?.data ?? [];

  return (
    <div className="space-y-4">
      {error && <Alert tone="error">{error}</Alert>}

      <Card title="Add a manual">
        <form
          onSubmit={(event) => {
            event.preventDefault();
            setError(null);
            create.mutate();
          }}
          className="space-y-3"
        >
          <div className="grid gap-3 sm:grid-cols-[2fr_3fr_auto]">
            <Field label="Title" required>
              <input
                className={inputClass}
                value={title}
                onChange={(event) => setTitle(event.target.value)}
                required
              />
            </Field>
            <Field label="Document URL" required>
              <input
                type="url"
                className={inputClass}
                placeholder="https://…"
                value={url}
                onChange={(event) => setUrl(event.target.value)}
                required
              />
            </Field>
            <Field label="Sequence">
              <input
                type="number"
                min={0}
                className={`${inputClass} w-24`}
                value={sequence}
                onChange={(event) => setSequence(event.target.value)}
              />
            </Field>
          </div>
          <Button type="submit" variant="primary" size="sm" disabled={create.isPending}>
            Add manual
          </Button>
        </form>
      </Card>

      <Card className="overflow-hidden">
        {manuals.isLoading ? (
          <Spinner />
        ) : items.length === 0 ? (
          <EmptyState title="No manuals yet">
            Add the reporting guide first — it is the one most people need.
          </EmptyState>
        ) : (
          <ul className="-mx-5 divide-y divide-[#E3E8EB]">
            {items.map((manual, index) => (
              <li key={manual.id} className="flex items-center gap-3 px-5 py-3">
                <span className="w-8 shrink-0 text-xs text-slate-400">#{manual.sequence}</span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium text-slate-900">
                    {manual.title}
                  </span>
                  <span className="block truncate text-xs text-slate-500">{manual.url}</span>
                </span>
                <button
                  type="button"
                  disabled={index === 0}
                  onClick={() =>
                    reorder.mutate({ id: manual.id, sequence: Math.max(0, manual.sequence - 1) })
                  }
                  className="rounded-full px-3 py-1 text-xs font-medium text-slate-600 hover:bg-slate-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-slate-900 disabled:opacity-30"
                >
                  Up
                </button>
                <button
                  type="button"
                  disabled={index === items.length - 1}
                  onClick={() => reorder.mutate({ id: manual.id, sequence: manual.sequence + 1 })}
                  className="rounded-full px-3 py-1 text-xs font-medium text-slate-600 hover:bg-slate-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-slate-900 disabled:opacity-30"
                >
                  Down
                </button>
                <button
                  type="button"
                  onClick={() => {
                    if (window.confirm(`Remove "${manual.title}"?`)) remove.mutate(manual.id);
                  }}
                  className="rounded-full px-3 py-1 text-xs font-medium text-red-700 hover:bg-red-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-slate-900"
                >
                  Remove
                </button>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}

function roleLabel(role: Role): string {
  return role === 'admin' ? 'Administrator' : role === 'dev' ? 'Developer' : 'Reporter';
}
