import express from 'express';
import cookieParser from 'cookie-parser';
import cors from 'cors';
import helmet from 'helmet';
import { env } from './env.js';
import { authenticate, requireTwoFactor } from './middleware/auth.js';
import { errorHandler, notFoundHandler } from './middleware/error.js';
import { authRouter } from './modules/auth/routes.js';
import { issuesRouter } from './modules/issues/routes.js';
import { commentsRouter } from './modules/comments/routes.js';
import { attachmentsRouter } from './modules/attachments/routes.js';
import { notificationsRouter } from './modules/notifications/routes.js';
import { dashboardRouter } from './modules/dashboard/routes.js';
import { reportsRouter } from './modules/reports/routes.js';
import { adminRouter } from './modules/admin/routes.js';
import { catalogRouter } from './modules/catalog/routes.js';

export function createApp() {
  const app = express();

  app.set('trust proxy', 1);
  app.use(helmet({ crossOriginResourcePolicy: { policy: 'same-site' } }));
  app.use(cors({ origin: env.WEB_ORIGIN, credentials: true }));
  app.use(express.json({ limit: '1mb' }));
  app.use(express.urlencoded({ extended: true, limit: '1mb' }));
  app.use(cookieParser());

  app.get('/health', (_req, res) => {
    res.json({ status: 'ok', version: '1.1.0' });
  });

  // The only unauthenticated surface: login and the invite screens (Chapter 2).
  app.use('/api/auth', authRouter);

  /**
   * NFR-2 - everything past this point requires an authenticated, verified,
   * active session, and admins and developers must have 2FA enrolled. The
   * per-action role checks live on the routes themselves; this is the floor,
   * not the whole gate.
   */
  const guarded = express.Router();
  guarded.use(authenticate, requireTwoFactor);

  guarded.use('/issues', issuesRouter);
  guarded.use('/issues', commentsRouter); // /issues/:issueId/comments
  guarded.use('/', commentsRouter); // /comments/:id
  guarded.use('/attachments', attachmentsRouter);
  guarded.use('/notifications', notificationsRouter);
  guarded.use('/dashboard', dashboardRouter);
  guarded.use('/reports', reportsRouter);
  guarded.use('/admin', adminRouter);
  guarded.use('/', catalogRouter);

  app.use('/api', guarded);

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
