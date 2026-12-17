import express from 'express';
import supertest from 'supertest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { errorHandler, safeErrorSummary } from './error.js';

/**
 * NFR-10 / NFR-2 - a bad request body is the client's mistake (400, nothing
 * logged), and an unexpected failure is logged without anything the client sent.
 * No database: a tiny app with the real error middleware.
 */

const SECRET_TEXT = 'Patient Abebe, phone 0911000000';

function app(thrown?: () => unknown) {
  const a = express();
  a.use(express.json({ limit: '1kb' }));
  a.post('/echo', (_req, res) => {
    if (thrown) throw thrown();
    res.json({ ok: true });
  });
  a.use(errorHandler);
  return a;
}

afterEach(() => vi.restoreAllMocks());

describe('the error middleware', () => {
  it('answers 400 for malformed JSON and logs nothing', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const res = await supertest(app())
      .post('/echo')
      .set('Content-Type', 'application/json')
      .send(`{"note": "${SECRET_TEXT}"`);
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('bad_request');
    expect(JSON.stringify(res.body)).not.toContain('Abebe');
    expect(log).not.toHaveBeenCalled();
  });

  it('answers 400 for an oversized body and logs nothing', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const res = await supertest(app())
      .post('/echo')
      .send({ note: SECRET_TEXT.repeat(100) });
    expect(res.status).toBe(400);
    expect(res.body.error.message).toMatch(/too large/);
    expect(log).not.toHaveBeenCalled();
  });

  it('logs an unexpected failure without its message or properties', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const res = await supertest(app(() => Object.assign(new Error(`could not save ${SECRET_TEXT}`), { body: SECRET_TEXT })))
      .post('/echo')
      .send({ note: SECRET_TEXT });
    expect(res.status).toBe(500);
    expect(log).toHaveBeenCalledTimes(1);
    const logged = log.mock.calls.flat().map(String).join(' ');
    expect(logged).toContain('[unhandled] POST /echo');
    expect(logged).not.toContain('Abebe');
  });

  it('summarises an error by name, code and frames only', () => {
    const error = Object.assign(new Error(`text ${SECRET_TEXT}`), { code: 'P2000' });
    const summary = safeErrorSummary(error);
    expect(summary.startsWith('Error P2000')).toBe(true);
    expect(summary).not.toContain('Abebe');
    expect(safeErrorSummary(SECRET_TEXT)).toBe('non-error value (string)');
  });
});
