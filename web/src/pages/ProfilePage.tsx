import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { format, formatDistanceToNow } from 'date-fns';
import { ApiError, api } from '../lib/api';
import { useAuth } from '../auth/AuthContext';
import { Alert, Button, Card, Field, inputClass } from '../components/ui';
import { Avatar } from '../components/Avatar';
import { Page, PageHeader, focusRing } from '../components/design';

type BrowserSession = {
  id: string;
  userAgent: string | null;
  ipAddress: string | null;
  lastSeenAt: string;
  createdAt: string;
  current: boolean;
};

type ApiTokenRow = {
  id: string;
  name: string;
  lastUsedAt: string | null;
  createdAt: string;
};

/**
 * FR-10.1 - users manage their own profile: name, email, password, two-factor
 * authentication, browser sessions, and personal API tokens (FR-11.1).
 */
export function ProfilePage() {
  const { session, refresh } = useAuth();
  const queryClient = useQueryClient();
  const user = session!.user;

  const [name, setName] = useState(user.name);
  const [email, setEmail] = useState(user.email);
  const [profileMessage, setProfileMessage] = useState<string | null>(null);
  const [emailPassword, setEmailPassword] = useState('');
  const [disabling, setDisabling] = useState(false);
  const [disablePassword, setDisablePassword] = useState('');
  const [disableCode, setDisableCode] = useState('');
  const [disableError, setDisableError] = useState<string | null>(null);
  const emailChanged = email.trim() !== user.email;

  const [currentPassword, setCurrentPassword] = useState('');
  const [password, setPassword] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [passwordError, setPasswordError] = useState<string | null>(null);
  const [passwordDone, setPasswordDone] = useState(false);

  const [tokenName, setTokenName] = useState('');
  const [newToken, setNewToken] = useState<string | null>(null);

  const [photoError, setPhotoError] = useState<string | null>(null);

  /** FR-10.1 / GAP-13 - upload and remove the profile photo. */
  const uploadPhoto = useMutation({
    mutationFn: (file: File) => {
      const form = new FormData();
      form.append('photo', file);
      return api.upload<unknown>('/auth/profile/photo', form);
    },
    onSuccess: () => refresh(),
    onError: (caught) =>
      setPhotoError(
        caught instanceof ApiError ? caught.message : 'That photo could not be uploaded.',
      ),
  });

  const removePhoto = useMutation({
    mutationFn: () => api.delete<unknown>('/auth/profile/photo'),
    onSuccess: () => refresh(),
    onError: (caught) =>
      setPhotoError(caught instanceof ApiError ? caught.message : 'Could not remove that photo.'),
  });

  const sessions = useQuery({
    queryKey: ['auth', 'sessions'],
    queryFn: () => api.get<{ data: BrowserSession[] }>('/auth/sessions'),
  });

  const tokens = useQuery({
    queryKey: ['auth', 'tokens'],
    queryFn: () => api.get<{ data: ApiTokenRow[] }>('/auth/tokens'),
  });

  const saveProfile = useMutation({
    mutationFn: () =>
      api.patch<unknown>('/auth/profile', {
        name: name.trim(),
        email: email.trim(),
        ...(emailChanged ? { currentPassword: emailPassword } : {}),
      }),
    onSuccess: async () => {
      setEmailPassword('');
      setProfileMessage('Saved.');
      await refresh();
    },
    onError: (caught) =>
      setProfileMessage(caught instanceof ApiError ? caught.message : 'Could not save that.'),
  });

  const changePassword = useMutation({
    mutationFn: () =>
      api.put<void>('/auth/password', {
        currentPassword,
        password,
        passwordConfirmation: confirmation,
      }),
    onSuccess: () => {
      setPasswordError(null);
      setPasswordDone(true);
      setCurrentPassword('');
      setPassword('');
      setConfirmation('');
      void queryClient.invalidateQueries({ queryKey: ['auth', 'sessions'] });
    },
    onError: (caught) =>
      setPasswordError(
        caught instanceof ApiError ? caught.message : 'Could not change your password.',
      ),
  });

  const revokeSession = useMutation({
    mutationFn: (id: string) => api.delete<void>(`/auth/sessions/${id}`),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['auth', 'sessions'] }),
  });

  const createToken = useMutation({
    mutationFn: () => api.post<{ token: string }>('/auth/tokens', { name: tokenName.trim() }),
    onSuccess: async (result) => {
      setNewToken(result.token);
      setTokenName('');
      await queryClient.invalidateQueries({ queryKey: ['auth', 'tokens'] });
    },
  });

  const revokeToken = useMutation({
    mutationFn: (id: string) => api.delete<void>(`/auth/tokens/${id}`),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['auth', 'tokens'] }),
  });

  const disableTwoFactor = useMutation({
    mutationFn: () =>
      api.post<void>('/auth/two-factor/disable', {
        currentPassword: disablePassword,
        code: disableCode.trim(),
      }),
    onSuccess: () => {
      setDisabling(false);
      setDisablePassword('');
      setDisableCode('');
      void refresh();
    },
    onError: (caught) =>
      setDisableError(
        caught instanceof ApiError ? caught.message : 'Could not turn off two-factor.',
      ),
  });

  const twoFactorOptional = user.role === 'user';

  return (
    <Page>
      <PageHeader
        title="My profile and security"
        subtitle={
          <>
            Signed in as {user.email} ·{' '}
            {user.role === 'admin'
              ? 'Administrator'
              : user.role === 'dev'
                ? 'Developer'
                : 'Reporter'}
          </>
        }
      />

      <div className="max-w-3xl space-y-5">
        {/* FR-10.1 / GAP-13 - the profile photo. */}
        <Card title="Photo">
          <div className="flex flex-wrap items-center gap-5">
            <Avatar
              name={user.name}
              userId={user.id}
              hasPhoto={Boolean(user.profilePhoto)}
              size="lg"
              // Re-request after a change, so the new image replaces the cached one.
              key={user.profilePhoto ?? 'none'}
            />

            <div className="min-w-0 flex-1">
              {photoError && (
                <div className="mb-2">
                  <Alert tone="error">{photoError}</Alert>
                </div>
              )}

              <p className="text-sm text-slate-600">
                Shown beside your name on issues and comments. PNG, JPG, WebP or GIF, up to 2 MB.
              </p>

              <div className="mt-3 flex flex-wrap items-center gap-2">
                <label
                  className={`inline-flex cursor-pointer items-center rounded-full border border-[#E3E8EB] bg-white px-4 py-2 text-sm font-medium text-slate-700 transition hover:border-slate-300 hover:bg-slate-50 focus-within:ring-2 focus-within:ring-primary focus-within:ring-offset-1 ${
                    uploadPhoto.isPending ? 'pointer-events-none opacity-50' : ''
                  }`}
                >
                  <input
                    type="file"
                    accept="image/png,image/jpeg,image/webp,image/gif"
                    className="sr-only"
                    onChange={(event) => {
                      const file = event.target.files?.[0];
                      event.target.value = '';
                      if (!file) return;
                      setPhotoError(null);
                      uploadPhoto.mutate(file);
                    }}
                  />
                  {uploadPhoto.isPending
                    ? 'Uploading…'
                    : user.profilePhoto
                      ? 'Change photo'
                      : 'Upload a photo'}
                </label>

                {user.profilePhoto && (
                  <Button
                    size="sm"
                    variant="danger"
                    disabled={removePhoto.isPending}
                    onClick={() => {
                      setPhotoError(null);
                      removePhoto.mutate();
                    }}
                  >
                    {removePhoto.isPending ? 'Removing…' : 'Remove'}
                  </Button>
                )}
              </div>
            </div>
          </div>
        </Card>

        <Card title="Details">
          <form
            onSubmit={(event) => {
              event.preventDefault();
              setProfileMessage(null);
              saveProfile.mutate();
            }}
            className="space-y-3"
          >
            {profileMessage && (
              <Alert tone={profileMessage === 'Saved.' ? 'success' : 'error'}>
                {profileMessage}
              </Alert>
            )}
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
            {emailChanged && (
              <Field
                label="Current password"
                hint="Needed to change your email address."
                required
              >
                <input
                  type="password"
                  className={inputClass}
                  value={emailPassword}
                  onChange={(event) => setEmailPassword(event.target.value)}
                  autoComplete="current-password"
                  required
                />
              </Field>
            )}
            <Button
              type="submit"
              variant="primary"
              size="sm"
              disabled={
                saveProfile.isPending ||
                (name === user.name && !emailChanged) ||
                (emailChanged && emailPassword === '')
              }
            >
              Save changes
            </Button>
          </form>
        </Card>

        <Card title="Password">
          <form
            onSubmit={(event) => {
              event.preventDefault();
              setPasswordError(null);
              setPasswordDone(false);
              changePassword.mutate();
            }}
            className="space-y-3"
          >
            {passwordError && <Alert tone="error">{passwordError}</Alert>}
            {passwordDone && (
              <Alert tone="success">
                Your password is updated. Your other browsers have been signed out.
              </Alert>
            )}
            <Field label="Current password" required>
              <input
                type="password"
                className={inputClass}
                value={currentPassword}
                onChange={(event) => setCurrentPassword(event.target.value)}
                autoComplete="current-password"
                required
              />
            </Field>
            <Field
              label="New password"
              hint="At least 12 characters, with an uppercase letter, a lowercase letter and a digit."
              required
            >
              <input
                type="password"
                className={inputClass}
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                autoComplete="new-password"
                required
              />
            </Field>
            <Field label="Confirm new password" required>
              <input
                type="password"
                className={inputClass}
                value={confirmation}
                onChange={(event) => setConfirmation(event.target.value)}
                autoComplete="new-password"
                required
              />
            </Field>
            <Button type="submit" variant="primary" size="sm" disabled={changePassword.isPending}>
              Change password
            </Button>
          </form>
        </Card>

        {/* NFR-2 - required for admins and developers, optional for reporters. */}
        <Card title="Two-factor authentication">
          {user.twoFactorEnabled ? (
            <div className="space-y-3">
              <Alert tone="success">Two-factor authentication is on for this account.</Alert>
              <p className="text-sm text-slate-600">
                Lost your recovery codes, or used some?{' '}
                <Link to="/two-factor/setup" className="font-medium text-secondary hover:underline">
                  Get new recovery codes
                </Link>{' '}
                (needs your password and a current code; it also replaces your authenticator).
              </p>
              {twoFactorOptional ? (
                disabling ? (
                  <form
                    className="space-y-3"
                    onSubmit={(event) => {
                      event.preventDefault();
                      setDisableError(null);
                      disableTwoFactor.mutate();
                    }}
                  >
                    {disableError && <Alert tone="error">{disableError}</Alert>}
                    <Field label="Confirm your password" required>
                      <input
                        type="password"
                        className={inputClass}
                        value={disablePassword}
                        onChange={(event) => setDisablePassword(event.target.value)}
                        autoComplete="current-password"
                        autoFocus
                        required
                      />
                    </Field>
                    <Field
                      label="Current authenticator code"
                      hint="A code from your authenticator app, or one of your recovery codes."
                      required
                    >
                      <input
                        type="text"
                        inputMode="text"
                        autoComplete="one-time-code"
                        autoCapitalize="none"
                        spellCheck={false}
                        className={inputClass}
                        value={disableCode}
                        onChange={(event) => setDisableCode(event.target.value)}
                        maxLength={20}
                        required
                      />
                    </Field>
                    <div className="flex flex-wrap gap-2">
                      <Button
                        type="submit"
                        size="sm"
                        variant="danger"
                        disabled={disableTwoFactor.isPending}
                      >
                        {disableTwoFactor.isPending ? 'Turning off…' : 'Turn off two-factor'}
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        onClick={() => {
                          setDisabling(false);
                          setDisableError(null);
                        }}
                      >
                        Cancel
                      </Button>
                    </div>
                  </form>
                ) : (
                  <Button size="sm" variant="danger" onClick={() => setDisabling(true)}>
                    Turn it off
                  </Button>
                )
              ) : (
                <p className="text-sm text-slate-600">
                  Your role requires it, so it cannot be turned off.
                </p>
              )}
            </div>
          ) : (
            <div className="space-y-3">
              <p className="text-sm text-slate-600">
                {twoFactorOptional
                  ? 'Optional for your role, but worth turning on.'
                  : 'Required for your role.'}
              </p>
              <Link
                to="/two-factor/setup"
                className={`inline-flex items-center rounded-full bg-primary px-4 py-2 text-sm font-medium text-primary-fg transition hover:bg-primary-hover ${focusRing}`}
              >
                Set it up
              </Link>
            </div>
          )}
        </Card>

        <Card title="Browser sessions">
          <ul className="-mx-5 divide-y divide-[#E3E8EB]">
            {(sessions.data?.data ?? []).map((row) => (
              <li key={row.id} className="flex items-center gap-3 px-5 py-2.5">
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm text-slate-800">
                    {row.userAgent ?? 'Unknown browser'}
                    {row.current && (
                      <span className="ml-2 rounded-full bg-emerald-50 px-2 py-0.5 text-xs font-medium text-emerald-700">
                        this browser
                      </span>
                    )}
                  </p>
                  <p className="text-xs text-slate-500">
                    {row.ipAddress ?? 'unknown address'} · last active{' '}
                    {formatDistanceToNow(new Date(row.lastSeenAt), {
                      addSuffix: true,
                    })}
                  </p>
                </div>
                {!row.current && (
                  <button
                    type="button"
                    onClick={() => revokeSession.mutate(row.id)}
                    className={`shrink-0 rounded-full px-3 py-1 text-xs font-medium text-red-700 hover:bg-red-50 ${focusRing}`}
                  >
                    Sign out
                  </button>
                )}
              </li>
            ))}
          </ul>
        </Card>

        {/* FR-10.1 / FR-11.1 - personal API tokens. */}
        <Card title="API tokens">
          <div className="space-y-4">
            <p className="text-sm text-slate-600">
              A token acts as you, with your role. Revoking one takes effect immediately.
            </p>

            {newToken && (
              <Alert tone="warning" title="Copy this token now">
                <code className="mt-1 block break-all rounded bg-white px-2 py-1 font-mono text-xs text-slate-800">
                  {newToken}
                </code>
                <p className="mt-1 text-xs">It is not shown again.</p>
              </Alert>
            )}

            <form
              onSubmit={(event) => {
                event.preventDefault();
                createToken.mutate();
              }}
              className="flex flex-wrap items-end gap-2"
            >
              <label className="min-w-[12rem] flex-1">
                <span className="mb-1.5 block text-sm font-semibold text-[#171717]">
                  Token name
                </span>
                <input
                  className={inputClass}
                  placeholder="Reporting script"
                  value={tokenName}
                  onChange={(event) => setTokenName(event.target.value)}
                  maxLength={60}
                  required
                />
              </label>
              <Button
                type="submit"
                size="sm"
                variant="primary"
                disabled={createToken.isPending || tokenName.trim().length === 0}
              >
                Create token
              </Button>
            </form>

            {(tokens.data?.data ?? []).length > 0 && (
              <ul className="-mx-5 divide-y divide-[#E3E8EB] border-t border-[#E3E8EB]">
                {tokens.data!.data.map((token) => (
                  <li key={token.id} className="flex items-center gap-3 px-5 py-2.5">
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium text-slate-800">{token.name}</p>
                      <p className="text-xs text-slate-500">
                        created {format(new Date(token.createdAt), 'd MMM yyyy')} ·{' '}
                        {token.lastUsedAt
                          ? `last used ${formatDistanceToNow(new Date(token.lastUsedAt), {
                              addSuffix: true,
                            })}`
                          : 'never used'}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        if (window.confirm(`Revoke "${token.name}"? This cannot be undone.`)) {
                          revokeToken.mutate(token.id);
                        }
                      }}
                      className={`shrink-0 rounded-full px-3 py-1 text-xs font-medium text-red-700 hover:bg-red-50 ${focusRing}`}
                    >
                      Revoke
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </Card>
      </div>
    </Page>
  );
}
