import { Suspense, lazy } from 'react';
import { Navigate, Route, Routes } from 'react-router-dom';
import { useAuth } from './auth/AuthContext';
import { Spinner } from './components/ui';
import { AppLayout } from './layout/AppLayout';
import { RequirePermission, RequireSession } from './layout/guards';
import { LoginPage } from './pages/LoginPage';
import { InvitePage } from './pages/InvitePage';
import { TwoFactorSetupPage } from './pages/TwoFactorSetupPage';
import { DashboardPage } from './pages/DashboardPage';
import { IssueListPage } from './pages/IssueListPage';
import { IssueCreatePage } from './pages/IssueCreatePage';
import { IssueDetailPage } from './pages/IssueDetailPage';
import { NotificationsPage } from './pages/NotificationsPage';
import { ManualsPage } from './pages/ManualsPage';
import { GuidePage } from './pages/GuidePage';
import { ProfilePage } from './pages/ProfilePage';

/**
 * Reports and Settings are admin-only and Reports pulls in the charting
 * library, so neither belongs in the bundle a reporter downloads to file an
 * issue (NFR-4).
 */
const ReportsPage = lazy(() =>
  import('./pages/ReportsPage').then((m) => ({ default: m.ReportsPage })),
);
const SettingsPage = lazy(() =>
  import('./pages/SettingsPage').then((m) => ({ default: m.SettingsPage })),
);
/* FR-13 - the incident screens are loaded only by someone who opens them (NFR-4). */
const IncidentListPage = lazy(() =>
  import('./pages/IncidentListPage').then((m) => ({ default: m.IncidentListPage })),
);
const IncidentCreatePage = lazy(() =>
  import('./pages/IncidentCreatePage').then((m) => ({ default: m.IncidentCreatePage })),
);
const IncidentDetailPage = lazy(() =>
  import('./pages/IncidentDetailPage').then((m) => ({ default: m.IncidentDetailPage })),
);

const incidentPage = (page: React.ReactNode) => (
  <Suspense fallback={<Spinner label="Loading incidents" />}>{page}</Suspense>
);

export function App() {
  const { session, loading } = useAuth();

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center">
        <Spinner label="Loading Issue Tracker" />
      </div>
    );
  }

  return (
    <Routes>
      {/* Chapter 2 - the only unauthenticated screens. */}
      <Route path="/login" element={session ? <Navigate to="/" replace /> : <LoginPage />} />
      <Route path="/invite/:token" element={<InvitePage />} />

      {/* NFR-2 - admins and developers enrol in 2FA before reaching the app. */}
      <Route
        path="/two-factor/setup"
        element={
          <RequireSession>
            <TwoFactorSetupPage />
          </RequireSession>
        }
      />

      <Route
        element={
          <RequireSession>
            <AppLayout />
          </RequireSession>
        }
      >
        <Route path="/" element={<DashboardPage />} />
        <Route path="/issues" element={<IssueListPage />} />
        <Route path="/issues/new" element={<IssueCreatePage />} />
        <Route path="/issues/:id" element={<IssueDetailPage />} />
        <Route path="/incidents" element={incidentPage(<IncidentListPage />)} />
        <Route path="/incidents/new" element={incidentPage(<IncidentCreatePage />)} />
        <Route path="/incidents/:id" element={incidentPage(<IncidentDetailPage />)} />
        <Route path="/notifications" element={<NotificationsPage />} />
        <Route path="/manuals" element={<ManualsPage />} />
        <Route path="/manuals/:slug" element={<GuidePage />} />
        <Route path="/profile" element={<ProfilePage />} />

        {/* FR-7 - admin only. Each report is its own route (a sidebar sub-menu entry). */}
        <Route path="/reports" element={<Navigate to="/reports/general" replace />} />
        <Route
          path="/reports/:report"
          element={
            <RequirePermission permission="report.view">
              <Suspense fallback={<Spinner label="Loading reports" />}>
                <ReportsPage />
              </Suspense>
            </RequirePermission>
          }
        />
        {/* FR-8 - admin only. Each section is its own route. */}
        <Route path="/settings" element={<Navigate to="/settings/users" replace />} />
        <Route
          path="/settings/:section"
          element={
            <RequirePermission permission="settings.manage">
              <Suspense fallback={<Spinner label="Loading settings" />}>
                <SettingsPage />
              </Suspense>
            </RequirePermission>
          }
        />
      </Route>

      <Route path="*" element={<Navigate to={session ? '/' : '/login'} replace />} />
    </Routes>
  );
}
