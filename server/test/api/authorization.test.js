// requireRole (403) și findOwnedOr404 (404, invariantul I7), pe o aplicație mică cu rute de test,
// dar cu autentificarea reală (cookie, JWT, utilizator recitit din baza de date).
import express from 'express';
import cookieParser from 'cookie-parser';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { findOwnedOr404 } from '../../src/api/authorization.js';
import { createRequireAuth, requireRole } from '../../src/api/middleware/auth.js';
import { createErrorHandler } from '../../src/api/middleware/error-handler.js';
import { validate } from '../../src/api/middleware/validate.js';
import { idParams } from '../../src/api/schemas/common.js';
import { silentLogger } from '../../src/logger.js';
import { createAuthService } from '../../src/services/auth-service.js';
import { createFactories } from '../helpers/factories.js';
import { createTestDatabase } from '../helpers/test-db.js';
import { testConfig } from '../helpers/test-app.js';

let db;
let make;
let app;
let authService;

beforeEach(async () => {
  db = await createTestDatabase();
  make = createFactories(db);
  authService = createAuthService({ config: testConfig(), models: db.models });
  const requireAuth = createRequireAuth(authService);

  app = express();
  app.use(cookieParser());
  app.get('/admin-only', requireAuth, requireRole('ADMIN'), (req, res) => res.json(req.user));
  app.get('/both', requireAuth, requireRole('ADMIN', 'PROFESSOR'), (_req, res) => res.json({}));
  app.get('/no-auth-before', requireRole('ADMIN'), (_req, res) => res.json({}));
  app.get('/imports/:id', requireAuth, validate({ params: idParams }), async (req, res) => {
    const imp = await findOwnedOr404(db.models.Import, req.validated.params.id, req.user, {
      ownerField: 'uploaderId',
      attributes: ['id', 'status'],
      message: 'Importul nu există.',
    });
    res.json({ id: imp.id, status: imp.status });
  });
  app.use(createErrorHandler({ logger: silentLogger }));
});

afterEach(async () => {
  await db.destroy();
});

/** Cookie de sesiune valid pentru utilizator (ca după login). */
const cookieFor = (user) => `token=${authService.signToken(user)}`;

describe('requireRole', () => {
  it('lasă adminul pe o rută de admin', async () => {
    const admin = await make.admin();
    const res = await request(app).get('/admin-only').set('Cookie', cookieFor(admin)).expect(200);
    expect(res.body).toMatchObject({ id: admin.id, role: 'ADMIN' });
  });

  it('dă 403 FORBIDDEN unui profesor pe o rută de admin', async () => {
    const prof = await make.professor();
    const res = await request(app).get('/admin-only').set('Cookie', cookieFor(prof)).expect(403);
    expect(res.body).toEqual({ error: { code: 'FORBIDDEN', message: expect.any(String) } });
  });

  it('dă 401 (nu 403) fără autentificare', async () => {
    await request(app).get('/admin-only').expect(401);
  });

  it('acceptă mai multe roluri', async () => {
    const prof = await make.professor();
    await request(app).get('/both').set('Cookie', cookieFor(prof)).expect(200);
  });

  it('dă 401 dacă e folosit fără requireAuth înainte', async () => {
    await request(app).get('/no-auth-before').expect(401);
  });

  it('cere cel puțin un rol', () => {
    expect(() => requireRole()).toThrow(TypeError);
  });
});

describe('findOwnedOr404 (I7)', () => {
  it('dă proprietarului obiectul lui', async () => {
    const owner = await make.professor();
    const imp = await make.import({ uploaderId: owner.id });
    const res = await request(app).get(`/imports/${imp.id}`).set('Cookie', cookieFor(owner));
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ id: imp.id, status: 'QUEUED' });
  });

  it('dă 404 (nu 403) altui profesor, la fel ca pentru un import inexistent', async () => {
    const owner = await make.professor();
    const other = await make.professor();
    const imp = await make.import({ uploaderId: owner.id });
    const foreign = await request(app).get(`/imports/${imp.id}`).set('Cookie', cookieFor(other));
    const missing = await request(app).get('/imports/999999').set('Cookie', cookieFor(other));
    expect(foreign.status).toBe(404);
    expect(missing.status).toBe(404);
    expect(foreign.body).toEqual(missing.body);
    expect(foreign.body).toEqual({ error: { code: 'NOT_FOUND', message: 'Importul nu există.' } });
  });

  it('dă adminului orice obiect', async () => {
    const imp = await make.import();
    const admin = await make.admin();
    await request(app).get(`/imports/${imp.id}`).set('Cookie', cookieFor(admin)).expect(200);
  });

  it('verifică parametrii obligatorii', async () => {
    const user = await make.admin();
    await expect(findOwnedOr404(db.models.Import, 1, user, {})).rejects.toThrow(/ownerField/);
    await expect(
      findOwnedOr404(db.models.Import, 1, null, { ownerField: 'uploaderId' }),
    ).rejects.toThrow(/utilizatorul/);
  });
});
