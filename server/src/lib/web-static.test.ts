import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import supertest from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { serveWebApp } from './web-static.js';

describe('serveWebApp', () => {
  let dir: string;
  const app = express();
  beforeAll(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'webdist-'));
    fs.mkdirSync(path.join(dir, 'assets'));
    fs.writeFileSync(path.join(dir, 'index.html'), '<!doctype html><title>shell</title>');
    fs.writeFileSync(path.join(dir, 'assets', 'app-abc123.js'), 'console.log(1)');
    app.get('/health', (_req, res) => void res.json({ status: 'ok' }));
    app.use('/api', (_req, res) => void res.status(404).json({ error: 'api' }));
    expect(serveWebApp(app, dir)).toBe(true);
  });
  afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

  it('serves index.html uncached at / and for client routes', async () => {
    for (const p of ['/', '/issues', '/invite/abc123']) {
      const r = await supertest(app).get(p);
      expect(r.status).toBe(200);
      expect(r.text).toContain('shell');
      expect(r.headers['cache-control']).toBe('no-cache');
    }
  });
  it('caches hashed assets for a year', async () => {
    const r = await supertest(app).get('/assets/app-abc123.js');
    expect(r.status).toBe(200);
    expect(r.headers['cache-control']).toContain('immutable');
  });
  it('leaves /api, /health, missing files and non-GET alone', async () => {
    expect((await supertest(app).get('/api/nope')).body).toEqual({ error: 'api' });
    expect((await supertest(app).get('/health')).body).toEqual({ status: 'ok' });
    expect((await supertest(app).get('/assets/missing.js')).text).not.toContain('shell');
    expect((await supertest(app).post('/issues')).text).not.toContain('shell');
  });
  it('does nothing when the directory has no index.html', () => {
    expect(serveWebApp(express(), os.tmpdir() + path.sep + 'does-not-exist')).toBe(false);
  });
});
