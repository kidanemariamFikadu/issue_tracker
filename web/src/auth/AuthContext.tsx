import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import { ApiError, api } from '../lib/api';
import type { AuthenticationResponseJSON } from '../lib/passkeys';
import type { Permission, SecondFactorMethod, Session } from '../lib/types';

/** The second step of sign-in: an authenticator or recovery code, or a passkey. */
export type SecondFactor = { twoFactorCode: string } | { passkey: AuthenticationResponseJSON };

type AuthState = {
  session: Session | null;
  loading: boolean;
  /** Chapter 2 / NFR-2 - the UI hides what the role cannot do; the server still decides. */
  can: (permission: Permission) => boolean;
  login: (
    email: string,
    password: string,
    second?: SecondFactor,
  ) => Promise<
    | { twoFactorRequired: true; methods: SecondFactorMethod[] }
    | { session: Session; recoveryCodesLeft?: number }
  >;
  logout: () => Promise<void>;
  refresh: () => Promise<void>;
  setSession: (session: Session) => void;
};

const AuthContext = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSessionState] = useState<Session | null>(null);
  const [loading, setLoading] = useState(true);

  const refresh = useCallback(async () => {
    try {
      setSessionState(await api.get<Session>('/auth/me'));
    } catch (error) {
      // 401 and 403 both mean "not usable session"; anything else is a real fault.
      if (error instanceof ApiError && (error.status === 401 || error.status === 403)) {
        setSessionState(null);
      } else {
        throw error;
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh().catch(() => setLoading(false));
  }, [refresh]);

  const login = useCallback<AuthState['login']>(async (email, password, second) => {
    const result = await api.post<
      Session | { twoFactorRequired: true; methods: SecondFactorMethod[] }
    >('/auth/login', { email, password, ...(second ?? {}) });

    if ('twoFactorRequired' in result) {
      return { twoFactorRequired: true, methods: result.methods ?? ['totp'] };
    }
    const { recoveryCodesLeft, ...rest } = result;
    setSessionState(rest);
    return {
      session: rest,
      ...(typeof recoveryCodesLeft === 'number' ? { recoveryCodesLeft } : {}),
    };
  }, []);

  const logout = useCallback(async () => {
    await api.post('/auth/logout').catch(() => undefined);
    setSessionState(null);
  }, []);

  const value = useMemo<AuthState>(
    () => ({
      session,
      loading,
      can: (permission) => session?.permissions.includes(permission) ?? false,
      login,
      logout,
      refresh,
      setSession: setSessionState,
    }),
    [session, loading, login, logout, refresh],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthState {
  const context = useContext(AuthContext);
  if (!context) throw new Error('useAuth must be used inside an AuthProvider.');
  return context;
}

/** The signed-in user, for screens that only render behind a guard. */
export function useCurrentUser() {
  const { session } = useAuth();
  if (!session) throw new Error('No session.');
  return session.user;
}
