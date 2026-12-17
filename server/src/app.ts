import express from 'express';
import cookieParser from 'cookie-parser';
import cors from 'cors';
import helmet from 'helmet';
import { env } from './env.js';
import { authenticate, requireTwoFactor } from './middleware/auth.js';
import { errorHandler, notFoundHandler } from './middleware/error.js';
import { sameOriginWrites } from './middleware/csrf.js';
import { authRouter } from './modules/auth/routes.js';
import { issuesRouter } from './modules/issues/routes.js';
import { commentsRouter } from './modules/comments/routes.js';
import { attachmentsRouter } from './modules/attachments/routes.js';
import { notificationsRouter } from './modules/notifications/routes.js';
import { dashboardRouter } from './modules/dashboard/routes.js';
import { reportsRouter } from './modules/reports/routes.js';
import { adminRouter } from './modules/admin/routes.js';
import {
  externalReportersRouter,
  integrationsRouter,
} from './modules/admin/integrations.js';
import { languagesRouter } from './modules/admin/languages.js';
import { backupRouter } from './modules/admin/backup-runs.js';
import { brandingRouter } from './modules/admin/branding.js';
import { catalogRouter } from './modules/catalog/routes.js';
import { embedRouter } from './modules/embed/routes.js';
import { incidentsRouter } from './modules/incidents/routes.js';
import { incidentReportRouter } from './modules/incidents/report.js';
import { incidentTypesRouter } from './modules/incidents/types.js';
import { serveWebApp } from './lib/web-static.js';

export function createApp() {
  const app = express();

  app.set('trust proxy', env.TRUST_PROXY_HOPS);
  app.use(helmet({ crossOriginResourcePolicy: { policy: 'same-site' } }));
  /**
   * The web app's CORS. Not for the module API: that answers its own preflight
   * and sets its own headers from each app's allowed-origin list (FR-12.4,
   * modules/embed/context.ts), which this would otherwise overrule.
   */
  const webCors = cors({ origin: env.WEB_ORIGIN, credentials: true });
  app.use((req, res, next) => (/^\/api\/embed(\/|$)/i.test(req.path) ? next() : webCors(req, res, next)));
  app.use(express.json({ limit: '1mb' }));
  app.use(express.urlencoded({ extended: true, limit: '1mb' }));
  app.use(cookieParser());

  app.get('/health', (_req, res) => {
    res.json({ status: 'ok', version: '1.1.0' });
  });

  // The only unauthenticated surface: login and the invite screens (Chapter 2).
  // A write from another site is refused (CSRF); see middleware/csrf.ts.
  app.use('/api/auth', sameOriginWrites, authRouter);

  /**
   * FR-12 / NFR-9 - the embedded reporting module. Reachable by people with no
   * tracker account, so it authenticates on its own terms: an app's public key
   * plus an identity token that app's backend signed. It never sees a staff
   * session, and every query inside it is scoped to the calling reporter.
   */
  app.use('/api/embed', embedRouter);

  /**
   * NFR-2 - everything past this point requires an authenticated, verified,
   * active session, and admins and developers must have 2FA enrolled. The
   * per-action role checks live on the routes themselves; this is the floor,
   * not the whole gate.
   */
  const guarded = express.Router();
  guarded.use(sameOriginWrites, authenticate, requireTwoFactor);

  guarded.use('/issues', issuesRouter);
  guarded.use('/issues', commentsRouter); // /issues/:issueId/comments
  guarded.use('/', commentsRouter); // /comments/:id
  guarded.use('/attachments', attachmentsRouter);
  guarded.use('/notifications', notificationsRouter);
  guarded.use('/dashboard', dashboardRouter);
  // FR-13 - incidents. Staff accounts only: the embed module above never reaches them.
  guarded.use('/incidents', incidentsRouter);
  guarded.use('/reports/incidents', incidentReportRouter);
  guarded.use('/admin/incident-types', incidentTypesRouter);
  guarded.use('/reports', reportsRouter);
  guarded.use('/admin', adminRouter);
  guarded.use('/admin', integrationsRouter); // FR-12.1 app registration
  guarded.use('/admin', languagesRouter); // FR-12.12 module translations
  guarded.use('/admin', backupRouter); // NFR-6 backup status
  guarded.use(brandingRouter); // product name and logo (signed-in users read, admins change)
  guarded.use('/external-reporters', externalReportersRouter); // FR-4.2
  guarded.use('/', catalogRouter);

  app.use('/api', guarded);

  // Production only: serve the built web app from this process (WEB_DIST).
  if (env.WEB_DIST) serveWebApp(app, env.WEB_DIST);

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
