import { useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { ApiError, api } from '../lib/api';
import { useAuth } from '../auth/AuthContext';
import { Alert, Button, Field, Spinner, inputClass } from '../components/ui';
import { card } from '../components/design';
import type { Session } from '../lib/types';

type InviteInfo = {
  name: string;
  email: string;
  purpose: 'invite' | 'password_reset';
  role: 'user' | 'dev' | 'admin';
  twoFactorRequired: boolean;
};

const shell = 'flex min-h-screen items-center justify-center bg-[#F7F8F9] px-4 py-10 text-[#171717]';
const typeface = { fontFamily: "'Geist Variable', ui-sans-serif, system-ui, sans-serif" };

/**
 * Chapter 2 - the user sets their own password from the invite link, which also
 * verifies the address. The same screen serves admin-issued password resets
 * (FR-8.1); admins never see or set the password themselves.
 */
export function InvitePage() {
  const { token = '' } = useParams();
  const navigate = useNavigate();
  const { setSession } = useAuth();

  const [password, setPassword] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);

  const invite = useQuery({
    queryKey: ['invite', token],
    queryFn: () => api.get<InviteInfo>(`/auth/invite/${token}`),
    retry: false,
  });

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setError(null);
    setFieldErrors({});
    setBusy(true);
    try {
      const result = await api.post<Session | { passwordSet: true; mustSignIn: true }>(
        `/auth/invite/${token}`,
        { password, passwordConfirmation: confirmation },
      );
      if ('mustSignIn' in result) {
        // A reset creates no session; the user signs in again with the new password.
        navigate('/login', {
          replace: true,
          state: {
            notice:
              'Your password has been changed. Sign in with your new password and your authenticator code.',
          },
        });
        return;
      }
      const session = result;
      setSession(session);
      navigate(session.mustEnrollTwoFactor ? '/two-factor/setup' : '/', { replace: true });
    } catch (caught) {
      if (caught instanceof ApiError) {
        setError(caught.message);
        setFieldErrors(caught.fieldErrors);
      } else {
        setError('Could not set your password. Please try again.');
      }
    } finally {
      setBusy(false);
    }
  };

  if (invite.isLoading) {
    return (
      <div className={shell} style={typeface}>
        <Spinner label="Checking your link" />
      </div>
    );
  }

  if (invite.isError) {
    return (
      <div className={shell} style={typeface}>
        <div className="w-full max-w-sm space-y-4">
          <Alert tone="error" title="This link cannot be used">
            {invite.error instanceof ApiError
              ? invite.error.message
              : 'The link is no longer valid.'}
          </Alert>
          <Button onClick={() => navigate('/login')} className="w-full">
            Back to sign in
          </Button>
        </div>
      </div>
    );
  }

  const info = invite.data!;
  const isReset = info.purpose === 'password_reset';

  return (
    <div className={shell} style={typeface}>
      <div className="w-full max-w-sm">
        <div className="mb-6 text-center">
          <h1 className="text-2xl font-bold tracking-tight">
            {isReset ? 'Choose a new password' : `Welcome, ${info.name.split(' ')[0]}`}
          </h1>
          <p className="mt-1 text-sm text-slate-500">
            {isReset
              ? 'Set a new password for your account. Afterwards you will sign in again with your new password and your authenticator code.'
              : 'Set a password to finish setting up your account.'}
          </p>
          <p className="mt-2 text-sm font-medium text-slate-700">{info.email}</p>
        </div>

        <form onSubmit={(event) => void submit(event)} className={`${card} space-y-4 p-7`}>
          {error && <Alert tone="error">{error}</Alert>}

          <Field
            label="New password"
            hint="At least 12 characters, with an uppercase letter, a lowercase letter and a digit."
            error={fieldErrors.password}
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

          <Field label="Confirm password" error={fieldErrors.passwordConfirmation} required>
            <input
              type="password"
              className={inputClass}
              value={confirmation}
              onChange={(event) => setConfirmation(event.target.value)}
              autoComplete="new-password"
              required
            />
          </Field>

          {info.twoFactorRequired && (
            <Alert tone="info">
              Your role requires two-factor authentication. You will set it up on the next screen.
            </Alert>
          )}

          <Button type="submit" variant="primary" className="w-full" disabled={busy}>
            {busy ? 'Saving…' : 'Set password and continue'}
          </Button>
        </form>
      </div>
    </div>
  );
}
