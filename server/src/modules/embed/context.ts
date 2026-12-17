import type { NextFunction, Request, Response } from 'express';
import rateLimit from 'express-rate-limit';
import { prisma } from '../../prisma.js';
import { env } from '../../env.js';
import { forbidden, unauthorized } from '../../lib/errors.js';
import { verifyIdentityToken } from '../../domain/integrations.js';
import { consume, EMBED_LIMITS, prune, type Window } from '../../domain/rate-window.js';

export { clientContextSchema } from './client-context.js';

/**
 * FR-12.2 / FR-12.3 / NFR-9 - the module's front door.
 *
 * This is the only part of the tracker reachable by someone without an account,
 * so nothing here trusts the caller: the app is identified by its public key,
 * the user by a token its backend signed, and every later query is scoped to
 * that reporter's own issues.
 */

export type EmbedContext = {
  integration: {
    id: number;
    applicationId: number;
    publicKey: string;
    allowedOrigins: string[];
    webhookUrl: string | null;
  };
  application: { id: number; name: string };
  reporter: { id: string; externalUserId: string; name: string };
};

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      embed?: EmbedContext;
    }
  }
}

/**
 * NFR-9 - rate limits. The module is public-facing, so the limits are applied
 * before any heavy work, in this order:
 *
 *  1. per client address (EMBED_LIMITS.ipPerMinute) - abuse protection, first,
 *     so one address cannot spray random app keys or tokens. It is set well above
 *     the per-app cap (see domain/rate-window.ts) so an integrator calling from
 *     one server address is limited only by its app's cap;
 *  2. per app key (EMBED_LIMITS.appPerMinute = 600/min, the PRD's figure) - a real
 *     per-app cap, counted AFTER the identity token has been verified. The public
 *     key is public by design, so counting unauthenticated requests against it
 *     would let a stranger spend an app's whole budget; only a request signed by
 *     the app's own backend counts. (The hosted page itself, which carries no
 *     token, is covered by the address limit only.);
 *  3. new issues (20/hour) and comments (60/hour), per reporter, in the routes.
 *
 * The counters are in this process's memory: with several server processes each
 * counts alone, and a restart resets them.
 */
const ipWindows = new Map<string, Window>();
const appWindows = new Map<string, Window>();
setInterval(() => {
  prune(ipWindows, Date.now());
  prune(appWindows, Date.now());
}, 60_000).unref();

export const ipLimiterKey = (req: Request): string => `ip:${req.ip ?? 'unknown'}`;
export const appLimiterKey = (req: Request): string => `app:${req.embed?.integration.publicKey ?? appKeyOf(req) ?? '-'}`;

function windowLimiter(params: {
  windows: Map<string, Window>;
  limit: number;
  key: (req: Request) => string;
  message: string;
}) {
  return (req: Request, res: Response, next: NextFunction) => {
    if (env.isTest) return next();
    const decision = consume(params.windows, params.key(req), params.limit, 60_000, Date.now());
    if (decision.allowed) return next();
    res.setHeader('Retry-After', String(decision.retryAfterSeconds));
    res.status(429).json({ error: { code: 'rate_limited', message: params.message } });
    return undefined;
  };
}

export const embedIpLimiter = windowLimiter({
  windows: ipWindows,
  limit: EMBED_LIMITS.ipPerMinute,
  key: ipLimiterKey,
  message: 'Too many requests. Try again shortly.',
});

export const embedAppLimiter = windowLimiter({
  windows: appWindows,
  limit: EMBED_LIMITS.appPerMinute,
  key: appLimiterKey,
  message: 'Too many requests from this app. Try again shortly.',
});

/** NFR-9 - 20 new issues per reporter per hour. */
export const embedCreateLimiter = rateLimit({
  windowMs: 60 * 60_000,
  limit: env.isTest ? 100_000 : EMBED_LIMITS.issuesPerReporterPerHour,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => req.embed?.reporter.id ?? req.ip ?? 'unknown',
  message: {
    error: {
      code: 'rate_limited',
      message: 'You have reported a lot of issues in the last hour. Please try again later.',
    },
  },
});

/** NFR-9 - 60 comments per external reporter per hour. */
export const embedCommentLimiter = rateLimit({
  windowMs: 60 * 60_000,
  limit: env.isTest ? 100_000 : 60,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => `comment:${req.embed?.reporter.id ?? req.ip ?? 'unknown'}`,
  message: {
    error: {
      code: 'rate_limited',
      message: 'You have posted a lot of comments in the last hour. Please try again later.',
    },
  },
});

function appKeyOf(req: Request): string | undefined {
  const header = req.header('x-app-key');
  return header?.trim() || undefined;
}

function identityTokenOf(req: Request): string | undefined {
  const auth = req.header('authorization');
  if (auth?.startsWith('Bearer ')) return auth.slice(7).trim();
  const header = req.header('x-identity-token');
  return header?.trim() || undefined;
}

/**
 * FR-12.3 - resolves the app and the end user, creating or refreshing the
 * external reporter record. Attaches the result to the request.
 */
export async function authenticateEmbed(req: Request, res: Response, next: NextFunction) {
  try {
    const publicKey = appKeyOf(req);
    if (!publicKey) throw unauthorized('Missing app key.');

    const integration = await prisma.appIntegration.findUnique({
      where: { publicKey },
      include: { application: { select: { id: true, name: true, active: true } } },
    });

    // One message for an unknown key and a disabled integration, so the
    // endpoint does not confirm which apps exist.
    if (!integration || !integration.enabled) {
      throw unauthorized('That app key is not valid.');
    }

    /**
     * FR-12.4 - the allowed-origin list governs two different things, and they
     * must not be confused:
     *
     *  - which sites may *frame* the hosted page, enforced by frame-ancestors
     *    where the page is served;
     *  - which sites may call this API *cross-origin*, enforced here, for an
     *    app that builds its own screens against the module API.
     *
     * The hosted page is served by the tracker, so its own calls carry the
     * tracker's origin. Browsers omit Origin on a same-origin GET but send it
     * on a same-origin POST, so without this the page could read but not write.
     */
    const origin = req.header('origin');
    const ownOrigin = `${req.protocol}://${req.get('host') ?? ''}`;

    if (origin && origin !== ownOrigin) {
      if (!integration.allowedOrigins.includes(origin)) {
        throw forbidden('This site is not allowed to use the reporting module for that app.');
      }
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Access-Control-Allow-Credentials', 'false');
      res.setHeader('Vary', 'Origin');
    }

    if (!integration.application.active) {
      throw forbidden('That application is no longer accepting issues.');
    }

    const token = identityTokenOf(req);
    if (!token) throw unauthorized('Missing identity token.');

    const identity = verifyIdentityToken(token, {
      publicKey: integration.publicKey,
      secretEncrypted: integration.secretEncrypted,
      previousSecretEncrypted: integration.previousSecretEncrypted,
      previousSecretExpiresAt: integration.previousSecretExpiresAt,
    });

    // FR-12.3 - the first valid token creates the reporter; later ones refresh
    // the name and contact details to whatever the app now holds.
    const reporter = await prisma.externalReporter.upsert({
      where: {
        applicationId_externalUserId: {
          applicationId: integration.applicationId,
          externalUserId: identity.externalUserId,
        },
      },
      create: {
        applicationId: integration.applicationId,
        externalUserId: identity.externalUserId,
        name: identity.name,
        email: identity.email,
        phone: identity.phone,
      },
      update: {
        name: identity.name,
        email: identity.email,
        phone: identity.phone,
        lastSeenAt: new Date(),
      },
      select: { id: true, externalUserId: true, name: true },
    });

    req.embed = {
      integration: {
        id: integration.id,
        applicationId: integration.applicationId,
        publicKey: integration.publicKey,
        allowedOrigins: integration.allowedOrigins,
        webhookUrl: integration.webhookUrl,
      },
      application: { id: integration.application.id, name: integration.application.name },
      reporter,
    };

    return next();
  } catch (error) {
    return next(error);
  }
}

export function embedContext(req: Request): EmbedContext {
  if (!req.embed) throw unauthorized();
  return req.embed;
}

/**
 * FR-12.4 - the preflight for an app that calls the module API from its own web
 * origin. A browser sends it without the app key, so it can only ask whether the
 * origin is on some registered, enabled app's list; the request that follows is
 * held to the list of the app whose key it carries (`authenticateEmbed`).
 * Credentials are never allowed: the module does not use cookies.
 */
export async function embedPreflight(req: Request, res: Response, next: NextFunction) {
  try {
    res.setHeader('Vary', 'Origin');
    const origin = req.header('origin');
    const known = origin
      ? await prisma.appIntegration.findFirst({
          where: { enabled: true, application: { active: true }, allowedOrigins: { has: origin } },
          select: { id: true },
        })
      : null;
    if (origin && known) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
      res.setHeader(
        'Access-Control-Allow-Headers',
        'authorization, content-type, x-app-key, x-identity-token',
      );
      res.setHeader('Access-Control-Max-Age', '600');
    }
    res.status(204).end();
  } catch (error) {
    next(error);
  }
}
