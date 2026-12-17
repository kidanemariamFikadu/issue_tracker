import { useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import type { PublicKeyCredentialRequestOptionsJSON } from '@simplewebauthn/browser';
import { useAuth, type SecondFactor } from '../auth/AuthContext';
import { api } from '../lib/api';
import { getAssertion, messageOf, passkeysSupported } from '../lib/passkeys';
import type { SecondFactorMethod } from '../lib/types';
import { Alert, Button, Field, inputClass } from '../components/ui';
import { CodeInput, SwitchLink, touchTarget } from '../components/TwoFactorFields';
import { card } from '../components/design';

const typeface = { fontFamily: "'Geist Variable', ui-sans-serif, system-ui, sans-serif" };

/**
 * Chapter 2 / NFR-2 - sign-in. With two-factor on, the password step is followed
 * by a second step: a passkey (the phone's fingerprint, face or screen lock) or
 * an authenticator or recovery code. The server checks the password again with
 * the second factor; a passkey alone never signs anyone in.
 */
export function LoginPage() {
  const { login } = useAuth();
  const navigate = useNavigate();
  const notice = (useLocation().state as { notice?: string } | null)?.notice;

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  /** Set once the password is right and the account has two-factor. */
  const [methods, setMethods] = useState<SecondFactorMethod[] | null>(null);
  const [mode, setMode] = useState<'passkey' | 'code'>('code');
  /** The passkey challenge, fetched before the tap so a phone shows its prompt. */
  const [passkeyOptions, setPasskeyOptions] = useState<PublicKeyCredentialRequestOptionsJSON | null>(
    null,
  );
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const second = methods !== null;
  const canPasskey = Boolean(methods?.includes('passkey')) && passkeysSupported();

  const loadPasskeyOptions = async () => {
    setPasskeyOptions(null);
    const result = await api.post<{ options: PublicKeyCredentialRequestOptionsJSON }>(
      '/auth/login/passkey-options',
      { email, password },
    );
    setPasskeyOptions(result.options);
    return result.options;
  };

  const finish = async (factor?: SecondFactor) => {
    const result = await login(email, password, factor);
    if ('twoFactorRequired' in result) {
      // The account has two-factor on; ask for it without losing the password.
      setMethods(result.methods);
      const passkey = result.methods.includes('passkey') && passkeysSupported();
      setMode(passkey ? 'passkey' : 'code');
      if (passkey) await loadPasskeyOptions().catch(() => undefined);
      return;
    }
    navigate(result.session.mustEnrollTwoFactor ? '/two-factor/setup' : '/', {
      replace: true,
      state:
        typeof result.recoveryCodesLeft === 'number'
          ? { recoveryCodesLeft: result.recoveryCodesLeft }
          : undefined,
    });
  };

  const run = async (work: () => Promise<void>) => {
    setError(null);
    setBusy(true);
    try {
      await work();
    } catch (caught) {
      setError(messageOf(caught, 'Could not sign in. Please try again.'));
    } finally {
      setBusy(false);
    }
  };

  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    if (second && mode === 'passkey' && canPasskey) {
      usePasskey();
      return;
    }
    void run(() => finish(second ? { twoFactorCode: code.trim() } : undefined));
  };

  const usePasskey = () =>
    void run(async () => {
      // Normally straight from the tap to the prompt: the options were fetched
      // after the password step. Only if that failed are they fetched now.
      const options = passkeyOptions ?? (await loadPasskeyOptions());
      setPasskeyOptions(null);
      try {
        await finish({ passkey: await getAssertion(options) });
      } catch (caught) {
        // Each challenge works once: have a fresh one ready for the next try.
        void loadPasskeyOptions().catch(() => undefined);
        throw caught;
      }
    });

  const startOver = () => {
    setMethods(null);
    setCode('');
    setPasskeyOptions(null);
    setError(null);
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

        <form onSubmit={submit} className={`${card} space-y-4 p-5 sm:p-7`}>
          {notice && !second && <Alert tone="success">{notice}</Alert>}
          {error && <Alert tone="error">{error}</Alert>}

          {!second ? (
            <>
              <Field label="Email address" required>
                <input
                  type="email"
                  inputMode="email"
                  className={`${inputClass} ${touchTarget}`}
                  value={email}
                  onChange={(event) => setEmail(event.target.value)}
                  autoComplete="username"
                  autoCapitalize="none"
                  required
                />
              </Field>

              <Field label="Password" required>
                <input
                  type="password"
                  className={`${inputClass} ${touchTarget}`}
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                  autoComplete="current-password"
                  required
                />
              </Field>

              <Button type="submit" variant="primary" className={`w-full ${touchTarget}`} disabled={busy}>
                {busy ? 'Signing in…' : 'Sign in'}
              </Button>
            </>
          ) : (
            <>
              <p className="break-words text-sm text-slate-600">
                Signing in as <span className="font-medium text-[#171717]">{email}</span>. Confirm
                it is you.
              </p>

              {mode === 'passkey' && canPasskey ? (
                <div className="space-y-3">
                  <Button
                    type="button"
                    variant="primary"
                    className={`w-full ${touchTarget}`}
                    onClick={usePasskey}
                    disabled={busy}
                    autoFocus
                  >
                    {busy ? 'Waiting for your passkey…' : 'Use passkey'}
                  </Button>
                  <p className="text-xs text-slate-500">
                    Your phone or computer asks for your fingerprint, face or screen lock.
                  </p>
                  <SwitchLink
                    onClick={() => {
                      setMode('code');
                      setError(null);
                    }}
                  >
                    {methods?.includes('totp')
                      ? 'Use an authenticator or recovery code instead'
                      : 'Use a recovery code instead'}
                  </SwitchLink>
                </div>
              ) : (
                <div className="space-y-3">
                  <CodeInput
                    value={code}
                    onChange={setCode}
                    totp={methods?.includes('totp') ?? true}
                    autoFocus
                  />
                  <Button
                    type="submit"
                    variant="primary"
                    className={`w-full ${touchTarget}`}
                    disabled={busy || code.trim() === ''}
                  >
                    {busy ? 'Signing in…' : 'Verify and sign in'}
                  </Button>
                  {canPasskey && (
                    <SwitchLink
                      onClick={() => {
                        setMode('passkey');
                        setError(null);
                        if (!passkeyOptions) void loadPasskeyOptions().catch(() => undefined);
                      }}
                    >
                      Use my passkey instead
                    </SwitchLink>
                  )}
                </div>
              )}

              <button
                type="button"
                onClick={startOver}
                className="min-h-[44px] w-full text-xs text-slate-500 hover:underline sm:min-h-0"
              >
                Use a different account
              </button>
            </>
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
