import { useEffect, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useMutation } from '@tanstack/react-query';
import type { PublicKeyCredentialCreationOptionsJSON } from '@simplewebauthn/browser';
import { api } from '../lib/api';
import { createCredential, messageOf, passkeysSupported } from '../lib/passkeys';
import { defaultPasskeyName, groupKey, isSixDigitCode, compactCode } from '../lib/two-factor';
import { useAuth } from '../auth/AuthContext';
import { Alert, Button, Field, inputClass } from '../components/ui';
import { CodeInput, touchTarget, useStepUp } from '../components/TwoFactorFields';
import { card } from '../components/design';

const shell = 'min-h-screen bg-[#F7F8F9] px-4 py-8 text-[#171717] sm:py-10';
const typeface = { fontFamily: "'Geist Variable', ui-sans-serif, system-ui, sans-serif" };

type Method = 'passkey' | 'app';
type AppStart = { secret: string; uri: string; qrCode: string };

/**
 * NFR-2 - two-factor authentication is required for admins and developers and
 * optional for reporters. A required user cannot reach the rest of the app
 * until a factor is confirmed; the server enforces that, not just this screen.
 *
 * FR-10.1 - two kinds of factor: a passkey (the phone's fingerprint, face or
 * screen lock, or a security key) and an authenticator app. For an app on the
 * same phone, "Open in my authenticator app" hands it the otpauth:// link, since
 * nobody can scan a QR code on their own screen; the QR code stays for desktop.
 * The first factor of either kind comes with recovery codes.
 */
export function TwoFactorSetupPage() {
  const { session, refresh, logout } = useAuth();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const supportsPasskeys = passkeysSupported();

  const [method, setMethod] = useState<Method>(
    params.get('method') === 'app' || !supportsPasskeys ? 'app' : 'passkey',
  );
  const [currentPassword, setCurrentPassword] = useState('');
  const passwordRef = useRef<HTMLInputElement>(null);
  const methods = session?.user.twoFactorMethods ?? [];
  const alreadyEnabled = session?.user.twoFactorEnabled ?? false;
  const stepUp = useStepUp(methods);

  const [code, setCode] = useState('');
  const [copied, setCopied] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [recoveryCodes, setRecoveryCodes] = useState<string[] | null>(null);
  const [passkeyAdded, setPasskeyAdded] = useState(false);

  const [passkeyName, setPasskeyName] = useState(() => defaultPasskeyName(navigator.userAgent));
  const [registration, setRegistration] = useState<PublicKeyCredentialCreationOptionsJSON | null>(
    null,
  );

  // Starting needs the password, and a current factor when two-factor is already
  // on, so a stolen session cannot add or swap one.
  const start = useMutation({
    mutationFn: async (): Promise<AppStart | null> => {
      const body = { currentPassword, ...(await stepUp.proof()) };
      if (method === 'app') return api.post<AppStart>('/auth/two-factor/start', body);
      const result = await api.post<{ options: PublicKeyCredentialCreationOptionsJSON }>(
        '/auth/passkeys/register/options',
        body,
      );
      setRegistration(result.options);
      return null;
    },
    onSuccess: () => {
      setCurrentPassword('');
      stepUp.reset();
    },
  });

  useEffect(() => {
    if (start.isError) passwordRef.current?.focus();
  }, [start.isError]);

  const confirm = useMutation({
    mutationFn: () =>
      api.post<{ recoveryCodes: string[] }>('/auth/two-factor/confirm', {
        code: compactCode(code),
      }),
    onSuccess: async (result) => {
      setRecoveryCodes(result.recoveryCodes);
      await refresh();
    },
    onError: (caught) => setError(messageOf(caught, 'That code was not accepted.')),
  });

  // The tap goes straight to the device's prompt: the options are already here.
  const createPasskey = useMutation({
    mutationFn: async () => {
      const response = await createCredential(registration!);
      return api.post<{ recoveryCodes?: string[] }>('/auth/passkeys/register/verify', {
        name: passkeyName.trim() || 'Passkey',
        response,
      });
    },
    onSuccess: async (result) => {
      if (result.recoveryCodes) setRecoveryCodes(result.recoveryCodes);
      else setPasskeyAdded(true);
      await refresh();
    },
    onError: (caught) => setError(messageOf(caught, 'The passkey could not be added.')),
  });

  const required = session?.mustEnrollTwoFactor ?? false;
  const copy = (label: string, text: string) => {
    void navigator.clipboard
      ?.writeText(text)
      .then(() => setCopied(label))
      .catch(() => setCopied(null));
  };
  const restart = () => {
    start.reset();
    createPasskey.reset();
    setRegistration(null);
    setError(null);
    setCode('');
  };

  if (recoveryCodes || passkeyAdded) {
    return (
      <div className={shell} style={typeface}>
        <div className="mx-auto max-w-lg">
          <h1 className="text-2xl font-bold tracking-tight">
            {recoveryCodes ? 'Two-factor authentication is on' : 'Passkey added'}
          </h1>
          <div className={`${card} mt-5 p-5 sm:p-7`}>
            {recoveryCodes ? (
              <>
                <p className="text-sm text-slate-600">
                  Save these recovery codes somewhere safe, away from your phone. They are not
                  shown again.
                </p>
                <p className="mt-2 text-sm text-slate-600">
                  If you lose your phone or passkey, each code signs you in once.
                </p>
                <ul className="mt-4 grid grid-cols-1 gap-2 rounded-xl border border-[#E3E8EB] bg-[#F7F8F9] p-4 font-mono text-base min-[360px]:grid-cols-2">
                  {recoveryCodes.map((recoveryCode) => (
                    <li key={recoveryCode} className="text-[#171717]">
                      {recoveryCode}
                    </li>
                  ))}
                </ul>
                <Button
                  className={`mt-4 w-full ${touchTarget}`}
                  onClick={() => copy('codes', recoveryCodes.join('\n'))}
                >
                  Copy the codes
                </Button>
                <p aria-live="polite" className="mt-1 text-xs text-slate-500">
                  {copied === 'codes' ? 'Copied to the clipboard.' : ''}
                </p>
              </>
            ) : (
              <p className="text-sm text-slate-600">
                Next time you sign in, choose “Use passkey” and confirm with your fingerprint, face
                or screen lock. Your recovery codes stay the same.
              </p>
            )}
            <Button
              variant="primary"
              className={`mt-4 w-full ${touchTarget}`}
              onClick={() => navigate(recoveryCodes ? '/' : '/profile', { replace: true })}
            >
              {recoveryCodes ? 'I have saved them, continue' : 'Continue'}
            </Button>
          </div>
        </div>
      </div>
    );
  }

  const appStart = start.data ?? null;

  return (
    <div className={shell} style={typeface}>
      <div className="mx-auto max-w-lg">
        <h1 className="text-2xl font-bold tracking-tight">
          {alreadyEnabled ? 'Add a second factor' : 'Set up two-factor authentication'}
        </h1>
        <p className="mt-2 text-sm text-slate-600">
          {required
            ? 'Your role requires two-factor authentication before you can use the tracker.'
            : alreadyEnabled
              ? 'Add a passkey, or set up (or replace) your authenticator app.'
              : 'Add a second step to your sign-in. This is optional for your role.'}
        </p>

        {!appStart && !registration ? (
          <form
            className={`${card} mt-6 space-y-4 p-5 sm:p-7`}
            onSubmit={(event) => {
              event.preventDefault();
              start.mutate();
            }}
          >
            {start.isError && (
              <Alert tone="error">{messageOf(start.error, 'Could not start setup.')}</Alert>
            )}

            {supportsPasskeys && (
              <fieldset className="space-y-2">
                <legend className="mb-1.5 text-sm font-semibold">Choose how to confirm it is you</legend>
                <MethodOption
                  checked={method === 'passkey'}
                  onChange={() => setMethod('passkey')}
                  title="Passkey"
                  text="Your phone’s fingerprint, face or screen lock, or a security key. Nothing to type."
                />
                <MethodOption
                  checked={method === 'app'}
                  onChange={() => setMethod('app')}
                  title={methods.includes('totp') ? 'Authenticator app (replace)' : 'Authenticator app'}
                  text="A 6-digit code from an app such as Google Authenticator or Microsoft Authenticator."
                />
              </fieldset>
            )}

            <Field label="Confirm your password" required>
              <input
                ref={passwordRef}
                type="password"
                className={`${inputClass} ${touchTarget}`}
                value={currentPassword}
                onChange={(event) => setCurrentPassword(event.target.value)}
                onFocus={stepUp.prepare}
                autoComplete="current-password"
                required
              />
            </Field>
            {stepUp.field}
            <Button
              type="submit"
              variant="primary"
              className={`w-full sm:w-auto ${touchTarget}`}
              disabled={start.isPending || !stepUp.ready}
            >
              {start.isPending ? 'Checking…' : 'Continue'}
            </Button>
          </form>
        ) : registration ? (
          <div className={`${card} mt-6 space-y-4 p-5 sm:p-7`}>
            {error && <Alert tone="error">{error}</Alert>}
            <Field label="Name this passkey" hint="So you can tell your passkeys apart later.">
              <input
                className={`${inputClass} ${touchTarget}`}
                value={passkeyName}
                onChange={(event) => setPasskeyName(event.target.value)}
                maxLength={60}
              />
            </Field>
            <p className="text-sm text-slate-600">
              When you tap the button, your device asks for your fingerprint, face or screen lock.
              To use a phone with this computer, choose your phone in the window that opens.
            </p>
            <Button
              variant="primary"
              className={`w-full ${touchTarget}`}
              disabled={createPasskey.isPending || createPasskey.isSuccess}
              onClick={() => {
                setError(null);
                createPasskey.mutate();
              }}
            >
              {createPasskey.isPending ? 'Waiting for your device…' : 'Create passkey'}
            </Button>
            {error && (
              <button type="button" onClick={restart} className="text-sm text-slate-500 hover:underline">
                Start again
              </button>
            )}
          </div>
        ) : (
          appStart && (
            <div className={`${card} mt-6 space-y-6 p-5 sm:p-7`}>
              <div className="flex flex-col gap-4">
                <p className="text-sm font-medium text-slate-800">1. Add this account to your authenticator app</p>

                {/* On the phone that has the app: open it directly. */}
                <a
                  href={appStart.uri}
                  className={`inline-flex w-full items-center justify-center rounded-full bg-primary px-4 py-2 font-medium text-primary-fg hover:bg-primary-hover ${touchTarget}`}
                >
                  Open in my authenticator app
                </a>
                <p className="-mt-2 text-xs text-slate-500">
                  Use this if the app is on this device. On a computer, scan the code below with
                  your phone instead.
                </p>

                <img
                  src={appStart.qrCode}
                  alt="QR code for your authenticator app"
                  className="h-44 w-44 self-center rounded-xl border border-[#E3E8EB] sm:self-start"
                />

                <div>
                  <p className="text-xs text-slate-500">Or type this key into the app:</p>
                  <div className="mt-1 flex flex-wrap items-center gap-2">
                    <code className="break-all rounded-md bg-[#F7F8F9] px-2 py-1.5 font-mono text-base tracking-wider text-[#171717]">
                      {groupKey(appStart.secret)}
                    </code>
                    <Button
                      type="button"
                      size="sm"
                      className="min-h-[44px] sm:min-h-0"
                      onClick={() => copy('key', appStart.secret)}
                    >
                      Copy key
                    </Button>
                  </div>
                  <p aria-live="polite" className="mt-1 text-xs text-slate-500">
                    {copied === 'key'
                      ? 'Key copied. Paste it into your authenticator app, then come back here.'
                      : 'Time-based, 6 digits, every 30 seconds.'}
                  </p>
                </div>
              </div>

              <form
                onSubmit={(event) => {
                  event.preventDefault();
                  setError(null);
                  confirm.mutate();
                }}
                className="space-y-3"
              >
                {error && <Alert tone="error">{error}</Alert>}
                <CodeInput
                  value={code}
                  onChange={setCode}
                  recovery={false}
                  label="2. Enter the 6-digit code it shows"
                  hint="Back here from the app? The code changes every 30 seconds."
                />
                <Button
                  type="submit"
                  variant="primary"
                  className={`w-full ${touchTarget}`}
                  disabled={confirm.isPending || !isSixDigitCode(code)}
                >
                  {confirm.isPending ? 'Checking…' : 'Turn on two-factor authentication'}
                </Button>
              </form>
            </div>
          )
        )}

        <div className="mt-6 text-sm">
          {required ? (
            <button
              type="button"
              onClick={() => void logout().then(() => navigate('/login', { replace: true }))}
              className="min-h-[44px] text-slate-500 hover:underline"
            >
              Sign out instead
            </button>
          ) : (
            <button
              type="button"
              onClick={() => navigate('/profile')}
              className="min-h-[44px] text-slate-500 hover:underline"
            >
              Not now, back to my profile
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

function MethodOption({
  checked,
  onChange,
  title,
  text,
}: {
  checked: boolean;
  onChange: () => void;
  title: string;
  text: string;
}) {
  return (
    <label
      className={`flex min-h-[44px] cursor-pointer gap-3 rounded-xl border px-4 py-3 ${
        checked ? 'border-primary bg-[#F7F8F9]' : 'border-[#E3E8EB]'
      }`}
    >
      <input type="radio" name="method" checked={checked} onChange={onChange} className="mt-1 h-4 w-4" />
      <span>
        <span className="block text-sm font-semibold">{title}</span>
        <span className="block text-xs text-slate-600">{text}</span>
      </span>
    </label>
  );
}
