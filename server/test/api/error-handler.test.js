// Handler-ul de erori pe o aplicație mică, cu rute care aruncă în toate felurile.
import express from 'express';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import {
  INTERNAL_ERROR_MESSAGE,
  createErrorHandler,
  notFoundHandler,
} from '../../src/api/middleware/error-handler.js';
import {
  AppError,
  BadRequestError,
  ConflictError,
  FileTooLargeError,
  ForbiddenError,
  InvalidCredentialsError,
  NotFoundError,
  RateLimitedError,
  UnauthenticatedError,
  UnsupportedFileTypeError,
  ValidationError,
} from '../../src/errors.js';
import { memoryLogger } from '../helpers/test-app.js';

function makeApp(env = 'test') {
  const { logger, entries } = memoryLogger();
  const app = express();
  app.set('env', env);
  app.get('/sync', () => {
    throw new ConflictError('EMAIL_TAKEN', 'Emailul e deja folosit.');
  });
  // C9: în Express 5, o promisiune respinsă ajunge la handler-ul de erori.
  app.get('/async', async () => {
    await new Promise((resolve) => setTimeout(resolve, 1));
    throw new ForbiddenError();
  });
  app.get('/rejected', () => Promise.reject(new Error('conexiune pierdută la /var/db')));
  app.get('/details', () => {
    throw new BadRequestError('INVALID_CSV_HEADER', 'Antet invalid.', {
      missing: ['nota'],
      unknown: [],
      duplicated: [],
    });
  });
  app.get('/crash', () => {
    const value = undefined;
    return value.property; // TypeError
  });
  app.get('/server-app-error', () => {
    throw new AppError(503, 'INTERNAL_ERROR', 'Serviciu indisponibil.');
  });
  app.get('/stream', (_req, res) => {
    res.write('început');
    throw new Error('după antete');
  });
  app.use(notFoundHandler);
  app.use(createErrorHandler({ logger }));
  return { app, entries };
}

describe('createErrorHandler', () => {
  it('folosește statusul și codul unei AppError aruncate sincron', async () => {
    const res = await request(makeApp().app).get('/sync').expect(409);
    expect(res.body).toEqual({
      error: { code: 'EMAIL_TAKEN', message: 'Emailul e deja folosit.' },
    });
  });

  it('prinde erorile din rutele async (C9)', async () => {
    const res = await request(makeApp().app).get('/async').expect(403);
    expect(res.body.error.code).toBe('FORBIDDEN');
  });

  it('include details când eroarea le are', async () => {
    const res = await request(makeApp().app).get('/details').expect(400);
    expect(res.body.error).toEqual({
      code: 'INVALID_CSV_HEADER',
      message: 'Antet invalid.',
      details: { missing: ['nota'], unknown: [], duplicated: [] },
    });
  });

  it.each(['test', 'development', 'production'])(
    'transformă orice altă eroare în 500 INTERNAL_ERROR, fără stack sau mesaj intern (%s)',
    async (env) => {
      const { app, entries } = makeApp(env);
      for (const path of ['/crash', '/rejected']) {
        const res = await request(app).get(path).expect(500);
        expect(res.body).toEqual({
          error: { code: 'INTERNAL_ERROR', message: INTERNAL_ERROR_MESSAGE },
        });
        expect(res.text).not.toMatch(/TypeError|undefined|\/var\/db|stack/);
      }
      const logged = entries.filter((e) => e.level === 'error');
      expect(logged).toHaveLength(2);
      expect(logged[0].error.stack).toMatch(/TypeError/);
      expect(logged[1].error.message).toBe('conexiune pierdută la /var/db');
    },
  );

  it('loghează erorile AppError de tip 5xx, dar nu pe cele 4xx', async () => {
    const { app, entries } = makeApp();
    await request(app).get('/server-app-error').expect(503);
    await request(app).get('/sync').expect(409);
    expect(entries.filter((e) => e.level === 'error')).toHaveLength(1);
  });

  it('închide conexiunea dacă răspunsul a început deja', async () => {
    const { app, entries } = makeApp();
    await expect(request(app).get('/stream')).rejects.toThrow();
    expect(entries.some((e) => e.message === 'Eroare după trimiterea antetelor')).toBe(true);
  });

  it('notFoundHandler dă 404 NOT_FOUND cu metoda și ruta', async () => {
    const res = await request(makeApp().app).post('/nimic').expect(404);
    expect(res.body.error).toEqual({ code: 'NOT_FOUND', message: 'Ruta POST /nimic nu există.' });
  });
});

describe('clasele de eroare', () => {
  it.each([
    [new ValidationError([]), 400, 'VALIDATION_ERROR'],
    [new BadRequestError('EMPTY_FILE', 'Gol.'), 400, 'EMPTY_FILE'],
    [new UnauthenticatedError(), 401, 'UNAUTHENTICATED'],
    [new InvalidCredentialsError(), 401, 'INVALID_CREDENTIALS'],
    [new ForbiddenError(), 403, 'FORBIDDEN'],
    [new NotFoundError(), 404, 'NOT_FOUND'],
    [new ConflictError('MATRICOL_TAKEN', 'x'), 409, 'MATRICOL_TAKEN'],
    [new FileTooLargeError(50), 413, 'FILE_TOO_LARGE'],
    [new UnsupportedFileTypeError(), 415, 'UNSUPPORTED_FILE_TYPE'],
    [new RateLimitedError(), 429, 'RATE_LIMITED'],
  ])('%s → %i %s', (error, status, code) => {
    expect(error).toBeInstanceOf(AppError);
    expect(error).toMatchObject({ status, code });
    expect(error.message.length).toBeGreaterThan(0);
  });
});
