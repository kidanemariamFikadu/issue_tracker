import { useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../auth/AuthContext';
import { ApiError } from '../lib/api';
import { Alert, Button, Field, inputClass } from '../components/ui';
import { card } from '../components/design';

const typeface = { fontFamily: "'Geist Variable', ui-sans-serif, system-ui, sans-serif" };

export function LoginPage() {
  const { login } = useAuth();
  const navigate = useNavigate();
  const notice = (useLocation().state as { notice?: string } | null)?.notice;

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [needsCode, setNeedsCode] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const result = await login(email, password, needsCode ? code : undefined);
      if ('twoFactorRequired' in result) {
        // The account has 2FA on; ask for the code without losing the password.
        setNeedsCode(true);
        return;
      }
      navigate(result.session.mustEnrollTwoFactor ? '/two-factor/setup' : '/', {
        replace: true,
        state:
          typeof result.recoveryCodesLeft === 'number'
            ? { recoveryCodesLeft: result.recoveryCodesLeft }
            : undefined,
      });
    } catch (caught) {
      setError(
        caught instanceof ApiError ? caught.message : 'Could not sign in. Please try again.',
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="flex min-h-screen items-center justify-center bg-[#F7F8F9] px-4 py-10 text-[#171717]"
      style={typeface}
    >
      <div className="w-full max-w-sm">
        <div className="mb-6 text-center">
          <span className="mx-auto mb-4 grid h-10 w-10 place-items-center rounded-[12px] bg-primary text-sm font-bold text-primary-fg">
            IT
          </span>
          <h1 className="text-2xl font-bold tracking-tight">Issue Tracker</h1>
          <p className="mt-1 text-sm text-slate-500">Sign in to report and track issues.</p>
        </div>

        <form onSubmit={(event) => void submit(event)} className={`${card} space-y-4 p-7`}>
          {notice && !needsCode && <Alert tone="success">{notice}</Alert>}
          {error && <Alert tone="error">{error}</Alert>}

          <Field label="Email address" required>
            <input
              type="email"
              className={inputClass}
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              autoComplete="username"
              required
              disabled={needsCode}
            />
          </Field>

          <Field label="Password" required>
            <input
              type="password"
              className={inputClass}
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              autoComplete="current-password"
              required
              disabled={needsCode}
            />
          </Field>

          {needsCode && (
            <Field
              label="Authenticator code or recovery code"
              hint="Lost your phone? Enter one of your recovery codes instead. Each works once."
              required
            >
              <input
                type="text"
                inputMode="text"
                autoComplete="one-time-code"
                className={inputClass}
                value={code}
                onChange={(event) => setCode(event.target.value)}
                maxLength={20}
                autoCapitalize="none"
                spellCheck={false}
                autoFocus
                required
              />
            </Field>
          )}

          <Button type="submit" variant="primary" className="w-full" disabled={busy}>
            {busy ? 'Signing in…' : needsCode ? 'Verify and sign in' : 'Sign in'}
          </Button>

          {needsCode && (
            <button
              type="button"
              onClick={() => {
                setNeedsCode(false);
                setCode('');
                setError(null);
              }}
              className="w-full text-xs text-slate-500 hover:underline"
            >
              Use a different account
            </button>
          )}
        </form>

        {/* Chapter 2 - accounts are created by invitation; there is no self-signup. */}
        <p className="mt-4 text-center text-xs text-slate-500">
          Accounts are created by invitation. If you need access, ask an administrator.
        </p>
      </div>
    </div>
  );
}
