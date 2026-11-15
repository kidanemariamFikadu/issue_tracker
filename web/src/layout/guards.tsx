import type { ReactNode } from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { useAuth } from '../auth/AuthContext';
import { Alert } from '../components/ui';
import type { Permission } from '../lib/types';

/**
 * Chapter 2 - no unauthenticated surface beyond login and the invite screens.
 * These guards keep the user out of screens they cannot use; they are a
 * convenience, not the security boundary. The server checks every call (NFR-2).
 */
export function RequireSession({ children }: { children: ReactNode }) {
  const { session } = useAuth();
  const location = useLocation();

  if (!session) {
    return <Navigate to="/login" replace state={{ from: location.pathname }} />;
  }

  // NFR-2 - 2FA is required for admins and developers.
  if (session.mustEnrollTwoFactor && location.pathname !== '/two-factor/setup') {
    return <Navigate to="/two-factor/setup" replace />;
  }

  return <>{children}</>;
}

export function RequirePermission({
  permission,
  children,
}: {
  permission: Permission;
  children: ReactNode;
}) {
  const { can } = useAuth();

  if (!can(permission)) {
    return (
      <div className="mx-auto max-w-lg py-10">
        <Alert tone="error" title="Not available to your role">
          You do not have access to this page. If you think you should, ask an administrator.
        </Alert>
      </div>
    );
  }

  return <>{children}</>;
}
