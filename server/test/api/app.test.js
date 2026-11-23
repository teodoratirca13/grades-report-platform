import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createTestApp, memoryLogger } from '../helpers/test-app.js';

let ctx;
let log;

beforeEach(async () => {
  log = memoryLogger();
  ctx = await createTestApp({ logger: log.logger });
});

afterEach(async () => {
  await ctx.db.destroy().catch(() => {});
});

describe('GET /api/health', () => {
  it('răspunde { status: "ok", db: "ok" }', async () => {
    const res = await request(ctx.app).get('/api/health').expect(200);
    expect(res.body).toEqual({ status: 'ok', db: 'ok' });
    expect(res.headers['content-type']).toMatch(/application\/json/);
  });

  it('dă 500 INTERNAL_ERROR, fără detalii interne, când baza de date nu răspunde', async () => {
    await ctx.db.close();
    const res = await request(ctx.app).get('/api/health').expect(500);
    expect(res.body).toEqual({
      error: { code: 'INTERNAL_ERROR', message: expect.any(String) },
    });
    expect(JSON.stringify(res.body)).not.toMatch(/stack|sequelize|at /i);
    expect(log.entries.some((e) => e.level === 'error' && e.error?.stack)).toBe(true);
  });
});

describe('aplicația', () => {
  it('dă 404 NOT_FOUND în formatul comun pentru o rută /api necunoscută', async () => {
    const res = await request(ctx.app).get('/api/nu-exista').expect(404);
    expect(res.body).toEqual({
      error: { code: 'NOT_FOUND', message: 'Ruta GET /api/nu-exista nu există.' },
    });
  });

  it('dă 404 și pentru o metodă nedeclarată pe o rută existentă', async () => {
    const res = await request(ctx.app).delete('/api/health').expect(404);
    expect(res.body.error.code).toBe('NOT_FOUND');
  });

  it('dă 400 VALIDATION_ERROR pentru JSON invalid', async () => {
    const res = await request(ctx.app)
      .post('/api/health')
      .set('Content-Type', 'application/json')
      .send('{"email": ')
      .expect(400);
    expect(res.body.error).toMatchObject({
      code: 'VALIDATION_ERROR',
      details: [{ field: 'body', code: 'INVALID_JSON' }],
    });
  });

  it('dă 400 pentru un corp JSON prea mare', async () => {
    const res = await request(ctx.app)
      .post('/api/health')
      .send({ text: 'x'.repeat(200_000) })
      .expect(400);
    expect(res.body.error.details[0]).toMatchObject({ field: 'body', code: 'TOO_LARGE' });
  });

  it('nu trimite X-Powered-By și nu permite cache pe răspunsurile API', async () => {
    const res = await request(ctx.app).get('/api/health');
    expect(res.headers['x-powered-by']).toBeUndefined();
    expect(res.headers['cache-control']).toBe('no-store');
  });
});
