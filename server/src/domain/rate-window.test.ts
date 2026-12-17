import { describe, expect, it } from 'vitest';
import { consume, EMBED_LIMITS, prune, type Window } from './rate-window.js';

describe('NFR-9 - fixed-window counter', () => {
  it('allows up to the limit, then refuses until the window ends', () => {
    const w = new Map<string, Window>();
    for (let i = 0; i < 3; i++) expect(consume(w, 'k', 3, 60_000, 1000).allowed).toBe(true);
    const refused = consume(w, 'k', 3, 60_000, 2000);
    expect(refused).toMatchObject({ allowed: false, remaining: 0 });
    expect(refused.retryAfterSeconds).toBe(59);
    expect(consume(w, 'k', 3, 60_000, 61_001).allowed).toBe(true);
  });

  it('counts each key on its own', () => {
    const w = new Map<string, Window>();
    consume(w, 'a', 1, 60_000, 0);
    expect(consume(w, 'a', 1, 60_000, 1).allowed).toBe(false);
    expect(consume(w, 'b', 1, 60_000, 1).allowed).toBe(true);
  });

  it('prunes ended windows', () => {
    const w = new Map<string, Window>();
    consume(w, 'a', 1, 1000, 0);
    prune(w, 5000);
    expect(w.size).toBe(0);
  });

  it('lets one server integrator reach the per-app cap before the per-address cap bites', () => {
    expect(EMBED_LIMITS.appPerMinute).toBe(600);
    expect(EMBED_LIMITS.ipPerMinute).toBeGreaterThan(EMBED_LIMITS.appPerMinute);
    const app = new Map<string, Window>();
    const ip = new Map<string, Window>();
    let served = 0;
    for (let i = 0; i < 1000; i++) {
      if (!consume(ip, 'ip:10.0.0.1', EMBED_LIMITS.ipPerMinute, 60_000, 0).allowed) break;
      if (!consume(app, 'app:pk_one', EMBED_LIMITS.appPerMinute, 60_000, 0).allowed) break;
      served++;
    }
    expect(served).toBe(600);
  });

  it('keeps 20 new issues per reporter per hour', () => {
    expect(EMBED_LIMITS.issuesPerReporterPerHour).toBe(20);
  });
});
