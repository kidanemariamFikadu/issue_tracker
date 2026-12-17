/**
 * NFR-9 - a fixed-window request counter, kept as a pure function over a Map so
 * the rule can be tested without a clock or a server.
 *
 * The counters live in this process's memory. With more than one server process
 * (or after a restart) every process counts on its own, so the effective ceiling
 * is the limit times the number of processes. NFR-9 does not ask for a shared
 * store; if one is ever added, only `consume`'s Map needs replacing.
 */
export type Window = { count: number; resetAt: number };
export type Decision = { allowed: boolean; remaining: number; resetAt: number; retryAfterSeconds: number };

export function consume(
  windows: Map<string, Window>,
  key: string,
  limit: number,
  windowMs: number,
  now: number,
): Decision {
  let w = windows.get(key);
  if (!w || w.resetAt <= now) {
    w = { count: 0, resetAt: now + windowMs };
    windows.set(key, w);
  }
  if (w.count >= limit) {
    return { allowed: false, remaining: 0, resetAt: w.resetAt, retryAfterSeconds: Math.max(1, Math.ceil((w.resetAt - now) / 1000)) };
  }
  w.count += 1;
  return { allowed: true, remaining: limit - w.count, resetAt: w.resetAt, retryAfterSeconds: 0 };
}

/** Drops windows that have ended, so the map cannot grow with every address ever seen. */
export function prune(windows: Map<string, Window>, now: number): void {
  for (const [key, w] of windows) if (w.resetAt <= now) windows.delete(key);
}

/**
 * NFR-9 - the embed limits.
 *
 * - `appPerMinute` 600: the PRD's figure, per app key, whoever calls.
 * - `ipPerMinute` 3000: abuse protection only. An app's backend (or a gateway for
 *   several apps) calls from one address on behalf of all its users, so this must
 *   not bind before the per-app cap does: 3000 is five apps' worth at full budget,
 *   far above any legitimate integrator and still a hard stop for one address
 *   spraying random keys or tokens (each of those costs a database read).
 * - `issuesPerReporterPerHour` 20: unchanged.
 */
export const EMBED_LIMITS = {
  appPerMinute: 600,
  ipPerMinute: 3000,
  issuesPerReporterPerHour: 20,
} as const;
