/**
 * First administrator at deployment time (the `create-admin` command).
 *
 * Pure rules only, so they can be unit-tested without a database. The command
 * never takes a password: it creates the account in the invited state and hands
 * out a one-time setup link, exactly as the admin Users screen does.
 */

export type BootstrapInput = { name: string; email: string; reissue: boolean };

export type ParsedArgs =
  | { ok: true; name?: string; email?: string; reissue: boolean; fromEnv: boolean }
  | { ok: false; message: string };

/** Reads `--email x`, `--email=x`, `--name x`, `--reissue`, `--from-env`. Anything else is refused. */
export function parseArgs(argv: string[]): ParsedArgs {
  let name: string | undefined;
  let email: string | undefined;
  let reissue = false;
  let fromEnv = false;
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]!;
    const [flag, inline] = arg.startsWith('--') && arg.includes('=') ? [arg.slice(0, arg.indexOf('=')), arg.slice(arg.indexOf('=') + 1)] : [arg, undefined];
    const value = () => {
      if (inline !== undefined) return inline;
      const next = argv[i + 1];
      if (next === undefined || next.startsWith('--')) return undefined;
      i += 1;
      return next;
    };
    if (flag === '--email') {
      email = value();
      if (email === undefined) return { ok: false, message: '--email needs a value.' };
    } else if (flag === '--name') {
      name = value();
      if (name === undefined) return { ok: false, message: '--name needs a value.' };
    } else if (flag === '--reissue') {
      reissue = true;
    } else if (flag === '--from-env') {
      fromEnv = true;
    } else {
      return { ok: false, message: `Unknown argument "${flag}". Use --email, --name, --reissue or --from-env.` };
    }
  }
  return { ok: true, name, email, reissue, fromEnv };
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function normaliseEmail(raw: string): string {
  return raw.trim().toLowerCase();
}

export function validateInput(input: { name?: string | undefined; email?: string | undefined }): { problems: string[]; name: string; email: string } {
  const problems: string[] = [];
  const email = normaliseEmail(input.email ?? '');
  const name = (input.name ?? '').trim().replace(/\s+/g, ' ');
  if (!EMAIL.test(email) || email.length > 254) problems.push('Give a valid email address with --email.');
  if (name.length < 1 || name.length > 120) problems.push('Give a name of 1 to 120 characters with --name.');
  return { problems, name, email };
}

/** Minimal view of the accounts the decision needs. */
export type AdminState = {
  activeAdmins: { email: string; hasPassword: boolean }[];
  /** The account that already uses the requested address, whatever its role. */
  emailOwner: { role: string; status: string; hasPassword: boolean } | null;
};

export type Plan =
  | { action: 'create' }
  | { action: 'reissue'; email: string }
  | { action: 'refuse'; message: string };

export function planBootstrap(state: AdminState, input: BootstrapInput): Plan {
  if (input.reissue) {
    const target = state.activeAdmins.find((a) => a.email === input.email);
    if (!target) return { action: 'refuse', message: 'There is no active administrator with that email, so there is nothing to reissue.' };
    if (target.hasPassword) {
      return {
        action: 'refuse',
        message: 'That administrator has already set a password. Use "Reset password" on the Users screen, or sign in with the account.',
      };
    }
    return { action: 'reissue', email: target.email };
  }
  if (state.activeAdmins.length > 0) {
    const pending = state.activeAdmins.some((a) => !a.hasPassword);
    return {
      action: 'refuse',
      message:
        'An active administrator already exists, so no account was created.' +
        (pending ? ' One of them has not set a password yet: run again with --reissue --email <their email> for a fresh link.' : ''),
    };
  }
  if (state.emailOwner) {
    return { action: 'refuse', message: 'That email address already belongs to another account that is not an active administrator. Use a different address.' };
  }
  return { action: 'create' };
}

/** The link to hand over. The origin comes from PUBLIC_URL (or WEB_ORIGIN); the token is never stored. */
export function buildSetupLink(publicUrl: string, raw: string): string {
  return `${publicUrl.trim().replace(/\/+$/, '')}/invite/${raw}`;
}
