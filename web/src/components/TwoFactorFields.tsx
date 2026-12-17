import { useState, type Ref } from 'react';
import { Field, inputClass } from './ui';
import { passkeysSupported, prefetchStepUp, stepUpAssertion } from '../lib/passkeys';
import type { SecondFactorMethod } from '../lib/types';

/**
 * FR-10.1 / NFR-2 - the pieces every two-factor form shares, sized for phones:
 * inputs and buttons at least 44px tall, 16px text on small screens (iOS zooms
 * into anything smaller), and a number pad for six-digit codes.
 */

/** Added to inputs and buttons on the sign-in and security screens. */
export const touchTarget = 'min-h-[44px] text-base sm:text-sm';

/** A text button that switches between ways of proving the second factor. */
export function SwitchLink({ onClick, children }: { onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="min-h-[44px] text-left text-sm font-medium text-secondary hover:underline sm:min-h-0"
    >
      {children}
    </button>
  );
}

/**
 * A six-digit authenticator code (number pad, one-time-code autofill so a code
 * from SMS-style autofill or a password manager drops straight in), with a switch
 * to a recovery code, which has letters and so needs the full keyboard.
 */
export function CodeInput({
  value,
  onChange,
  totp = true,
  recovery = true,
  label = 'Authenticator code',
  hint,
  autoFocus,
  inputRef,
}: {
  value: string;
  onChange: (value: string) => void;
  /** The account has an authenticator app; false means only a recovery code is possible. */
  totp?: boolean;
  /** Offer the recovery-code switch. */
  recovery?: boolean;
  label?: string;
  hint?: string;
  autoFocus?: boolean;
  inputRef?: Ref<HTMLInputElement>;
}) {
  const [recoveryMode, setRecoveryMode] = useState(!totp);
  return (
    <div className="space-y-1">
      <Field
        label={recoveryMode ? 'Recovery code' : label}
        hint={
          hint ??
          (recoveryMode
            ? 'One of the codes you saved when you set up two-factor. Each works once.'
            : 'The 6-digit code your authenticator app shows now.')
        }
        required
      >
        <input
          ref={inputRef}
          type="text"
          inputMode={recoveryMode ? 'text' : 'numeric'}
          autoComplete="one-time-code"
          autoCapitalize={recoveryMode ? 'characters' : 'none'}
          autoCorrect="off"
          spellCheck={false}
          className={`${inputClass} ${touchTarget} font-mono tracking-[0.2em]`}
          value={value}
          onChange={(event) => onChange(event.target.value)}
          maxLength={recoveryMode ? 20 : 7}
          placeholder={recoveryMode ? 'XXXXX-XXXXX' : '123456'}
          autoFocus={autoFocus}
          required
        />
      </Field>
      {totp && recovery && (
        <SwitchLink
          onClick={() => {
            setRecoveryMode((on) => !on);
            onChange('');
          }}
        >
          {recoveryMode ? 'Use a code from my authenticator app' : 'Lost your phone? Use a recovery code'}
        </SwitchLink>
      )}
    </div>
  );
}

/**
 * FR-10.2 - the second factor for a sensitive change (step-up): a passkey where
 * the account has one and the browser supports it, otherwise a code. `proof()`
 * returns what the API expects beside `currentPassword`: `{ passkey }`,
 * `{ code }`, or nothing when the account has no second factor.
 *
 * Call `prepare()` when the form's password box gets focus: it fetches the
 * passkey challenge ahead of the tap, so a phone still treats the prompt as the
 * user's own action.
 */
export function useStepUp(methods: SecondFactorMethod[]) {
  const canPasskey = methods.includes('passkey') && passkeysSupported();
  const needed = methods.length > 0;
  const [usePasskey, setUsePasskey] = useState(true);
  const [code, setCode] = useState('');
  const viaPasskey = needed && canPasskey && usePasskey;

  const prepare = () => {
    if (viaPasskey) void prefetchStepUp().catch(() => undefined);
  };

  const field = !needed ? null : viaPasskey ? (
    <div className="rounded-xl border border-[#E3E8EB] bg-[#F7F8F9] px-4 py-3 text-sm text-slate-700">
      <p>
        When you continue, your device asks for your fingerprint, face or screen lock to confirm
        it is you.
      </p>
      <SwitchLink onClick={() => setUsePasskey(false)}>Use a code instead</SwitchLink>
    </div>
  ) : (
    <div className="space-y-1">
      <CodeInput value={code} onChange={setCode} totp={methods.includes('totp')} />
      {canPasskey && (
        <SwitchLink
          onClick={() => {
            setUsePasskey(true);
            setCode('');
            void prefetchStepUp().catch(() => undefined);
          }}
        >
          Use my passkey instead
        </SwitchLink>
      )}
    </div>
  );

  return {
    field,
    viaPasskey,
    /** Enough has been entered to submit. */
    ready: !needed || viaPasskey || code.trim() !== '',
    prepare,
    reset: () => setCode(''),
    proof: async (): Promise<Record<string, unknown>> => {
      if (!needed) return {};
      if (viaPasskey) return stepUpAssertion();
      return { code: code.trim() };
    },
  };
}
