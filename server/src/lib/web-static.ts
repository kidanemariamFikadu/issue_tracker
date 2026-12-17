import fs from 'node:fs';
import path from 'node:path';
import express, { type Express } from 'express';

/**
 * Production single-origin serving: the API process also serves the built web
 * app, so the session cookie is first-party and no separate web server is needed.
 *
 * Mounted last, after /api and /health, and only for a directory that holds an
 * index.html (WEB_DIST). It serves the build output and nothing else: the
 * attachments disk is never under it, and /api, /health and unknown file paths
 * keep their own 404s instead of being answered with the app shell.
 */
const NO_CACHE = 'no-cache';
const IMMUTABLE = 'public, max-age=31536000, immutable';

export function serveWebApp(app: Express, dir: string): boolean {
  const root = path.resolve(dir);
  const indexFile = path.join(root, 'index.html');
  if (!fs.existsSync(indexFile)) return false;

  app.use(
    express.static(root, {
      index: false,
      dotfiles: 'ignore',
      setHeaders(res, filePath) {
        const rel = path.relative(root, filePath).split(path.sep).join('/');
        if (rel === 'index.html') res.setHeader('Cache-Control', NO_CACHE);
        // Vite names everything under assets/ by content hash.
        else if (rel.startsWith('assets/')) res.setHeader('Cache-Control', IMMUTABLE);
        else res.setHeader('Cache-Control', 'public, max-age=3600');
      },
    }),
  );

  // SPA fallback: a browser navigation to a client route such as /issues.
  app.get(/^\/(?!api(\/|$)|health$)(?!.*\.[A-Za-z0-9]+$).*/, (_req, res) => {
    res.setHeader('Cache-Control', NO_CACHE);
    res.sendFile(indexFile);
  });
  return true;
}
