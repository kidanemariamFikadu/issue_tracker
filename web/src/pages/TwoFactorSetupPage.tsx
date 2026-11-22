import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useMutation } from '@tanstack/react-query';
import { ApiError, api } from '../lib/api';
import { useAuth } from '../auth/AuthContext';
import { Alert, Button, Field, inputClass } from '../components/ui';
import { card } from '../components/design';

const shell = 'min-h-screen bg-[#F7F8F9] px-4 py-10 text-[#171717]';
const typeface = { fontFamily: "'Geist Variable', ui-sans-serif, system-ui, sans-serif" };

/**
 * NFR-2 - two-factor authentication is required for admins and developers and
 * optional for reporters. A required user cannot reach the rest of the app
 * until this is confirmed; the server enforces that, not just this screen.
 */
export function TwoFactorSetupPage() {
  const { session, refresh, logout } = useAuth();
  const navigate = useNavigate();

  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [recoveryCodes, setRecoveryCodes] = useState<string[] | null>(null);

  const start = useMutation({
    mutationFn: () => api.post<{ secret: string; qrCode: string }>('/auth/two-factor/start'),
  });

  const confirm = useMutation({
    mutationFn: () =>
      api.post<{ recoveryCodes: string[] }>('/auth/two-factor/confirm', { code: code.trim() }),
    onSuccess: async (result) => {
      setRecoveryCodes(result.recoveryCodes);
      await refresh();
    },
    onError: (caught) =>
      setError(caught instanceof ApiError ? caught.message : 'That code was not accepted.'),
  });

  const required = session?.mustEnrollTwoFactor ?? false;

  if (recoveryCodes) {
    return (
      <div className={shell} style={typeface}>
        <div className="mx-auto max-w-lg">
          <h1 className="text-2xl font-bold tracking-tight">
            Two-factor authentication is on
          </h1>
          <div className={`${card} mt-5 p-7`}>
            <p className="text-sm text-slate-600">
              Save these recovery codes somewhere safe. Each one can be used once if you lose access
              to your authenticator app. They are not shown again.
            </p>
            <ul className="mt-4 grid grid-cols-2 gap-2 rounded-xl border border-[#E3E8EB] bg-[#F7F8F9] p-4 font-mono text-sm">
              {recoveryCodes.map((recoveryCode) => (
                <li key={recoveryCode} className="text-[#171717]">
                  {recoveryCode}
                </li>
              ))}
            </ul>
            <Button
              variant="primary"
              className="mt-6 w-full"
              onClick={() => navigate('/', { replace: true })}
            >
              I have saved them, continue
            </Button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className={shell} style={typeface}>
      <div className="mx-auto max-w-lg">
        <h1 className="text-2xl font-bold tracking-tight">Set up two-factor authentication</h1>
        <p className="mt-2 text-sm text-slate-600">
          {required
            ? 'Your role requires two-factor authentication before you can use the tracker.'
            : 'Add a second step to your sign-in. This is optional for your role.'}
        </p>

        {!start.data ? (
          <div className={`${card} mt-6 space-y-3 p-7`}>
            <Button variant="primary" onClick={() => start.mutate()} disabled={start.isPending}>
              {start.isPending ? 'Preparing…' : 'Start setup'}
            </Button>
            {start.isError && (
              <Alert tone="error">
                {start.error instanceof ApiError ? start.error.message : 'Could not start setup.'}
              </Alert>
            )}
          </div>
        ) : (
          <div className={`${card} mt-6 space-y-5 p-7`}>
            <div>
              <p className="text-sm font-medium text-slate-800">
                1. Scan this with your authenticator app
              </p>
              <img
                src={start.data.qrCode}
                alt="Two-factor setup QR code"
                className="mt-3 h-44 w-44 rounded-xl border border-[#E3E8EB]"
              />
              <p className="mt-2 text-xs text-slate-500">
                Cannot scan? Enter this key by hand:{' '}
                <code className="rounded-md bg-[#F7F8F9] px-1.5 py-0.5 font-mono text-[#171717]">
                  {start.data.secret}
                </code>
              </p>
            </div>

            <form
              onSubmit={(event) => {
                event.preventDefault();
                setError(null);
                confirm.mutate();
              }}
              className="space-y-3"
            >
              <Field label="2. Enter the 6-digit code it shows" error={error ?? undefined} required>
                <input
                  type="text"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  className={inputClass}
                  value={code}
                  onChange={(event) => setCode(event.target.value)}
                  maxLength={6}
                  required
                />
              </Field>
              <Button
                type="submit"
                variant="primary"
                disabled={confirm.isPending || code.trim().length < 6}
              >
                {confirm.isPending ? 'Checking…' : 'Turn on two-factor authentication'}
              </Button>
            </form>
          </div>
        )}

        <div className="mt-6 text-sm">
          {required ? (
            <button
              type="button"
              onClick={() => void logout().then(() => navigate('/login', { replace: true }))}
              className="text-slate-500 hover:underline"
            >
              Sign out instead
            </button>
          ) : (
            <button
              type="button"
              onClick={() => navigate('/profile')}
              className="text-slate-500 hover:underline"
            >
              Not now, back to my profile
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
