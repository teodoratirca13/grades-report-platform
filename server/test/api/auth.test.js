import jwt from 'jsonwebtoken';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { TEST_PASSWORD, createFactories } from '../helpers/factories.js';
import { TEST_JWT_SECRET, createTestApp } from '../helpers/test-app.js';

let ctx;
let make;

beforeEach(async () => {
  ctx = await createTestApp();
  make = createFactories(ctx.db);
});

afterEach(async () => {
  await ctx.db.destroy();
});

const login = (agent, email, password = TEST_PASSWORD) =>
  agent.post('/api/auth/login').send({ email, password });

/** Cookie-ul `token` din răspuns, ca text („token=…; Path=/; …”). */
const tokenCookie = (res) => (res.headers['set-cookie'] ?? []).find((c) => c.startsWith('token='));
const tokenValue = (res) => /^token=([^;]*)/.exec(tokenCookie(res))[1];

const INVALID_CREDENTIALS = {
  error: { code: 'INVALID_CREDENTIALS', message: 'Emailul sau parola nu sunt corecte.' },
};
const UNAUTHENTICATED = { code: 'UNAUTHENTICATED', message: expect.any(String) };

describe('POST /api/auth/login', () => {
  it('întoarce utilizatorul și setează cookie-ul de sesiune', async () => {
    const prof = await make.professor({ name: 'Popescu Ana' });
    const res = await login(request(ctx.app), prof.email).expect(200);
    expect(res.body).toEqual({
      user: {
        id: prof.id,
        email: prof.email,
        name: 'Popescu Ana',
        role: 'PROFESSOR',
        isActive: true,
      },
    });
    const cookie = tokenCookie(res);
    expect(cookie).toMatch(/HttpOnly/);
    expect(cookie).toMatch(/SameSite=Lax/);
    expect(cookie).toMatch(/Max-Age=28800/); // 8 ore
    expect(cookie).toMatch(/Path=\//);
    expect(cookie).not.toMatch(/Secure/);
    expect(JSON.stringify(res.body)).not.toMatch(/passwordHash|password_hash/);
  });

  it('pune Secure pe cookie când COOKIE_SECURE=true', async () => {
    const secure = await createTestApp({ env: { COOKIE_SECURE: 'true' } });
    try {
      const user = await createFactories(secure.db).professor();
      const res = await login(request(secure.app), user.email).expect(200);
      expect(tokenCookie(res)).toMatch(/; Secure/);
    } finally {
      await secure.db.destroy();
    }
  });

  it('pune în token doar id-ul utilizatorului, nu rolul', async () => {
    const prof = await make.professor();
    const res = await login(request(ctx.app), prof.email).expect(200);
    const payload = jwt.verify(tokenValue(res), TEST_JWT_SECRET);
    expect(payload.sub).toBe(String(prof.id));
    expect(payload.exp - payload.iat).toBe(8 * 3600);
    expect(payload).not.toHaveProperty('role');
  });

  it('normalizează emailul (litere mari, spații la capete)', async () => {
    const prof = await make.professor({ email: 'ana.pop@example.test' });
    await login(request(ctx.app), '  Ana.Pop@EXAMPLE.test ').expect(200);
    expect(prof.email).toBe('ana.pop@example.test');
  });

  it('dă același 401 pentru parolă greșită, email inexistent și cont inactiv', async () => {
    const prof = await make.professor();
    const inactive = await make.professor({ isActive: false });
    const agent = request(ctx.app);
    const wrongPassword = await login(agent, prof.email, 'parola-gresita').expect(401);
    const unknownEmail = await login(agent, 'nimeni@example.test').expect(401);
    const inactiveAccount = await login(agent, inactive.email).expect(401);
    for (const res of [wrongPassword, unknownEmail, inactiveAccount]) {
      expect(res.body).toEqual(INVALID_CREDENTIALS);
      expect(tokenCookie(res)).toBeUndefined();
    }
  });

  it('dă 400 VALIDATION_ERROR pentru câmpuri lipsă sau necunoscute', async () => {
    const missing = await request(ctx.app)
      .post('/api/auth/login')
      .send({ email: 'a@b.ro' })
      .expect(400);
    expect(missing.body.error.details).toEqual([
      { field: 'password', code: 'REQUIRED', message: 'Câmpul este obligatoriu.' },
    ]);
    const extra = await request(ctx.app)
      .post('/api/auth/login')
      .send({ email: 'a@b.ro', password: 'x', role: 'ADMIN' })
      .expect(400);
    expect(extra.body.error.details).toEqual([
      expect.objectContaining({ field: 'role', code: 'UNKNOWN_FIELD' }),
    ]);
  });

  it('dă 429 RATE_LIMITED la a 11-a încercare din același minut, chiar cu parola corectă', async () => {
    const prof = await make.professor();
    const agent = request(ctx.app);
    for (let i = 1; i <= 10; i += 1) {
      await login(agent, prof.email, i % 2 ? 'gresit' : TEST_PASSWORD).expect(i % 2 ? 401 : 200);
    }
    const res = await login(agent, prof.email).expect(429);
    expect(res.body).toEqual({ error: { code: 'RATE_LIMITED', message: expect.any(String) } });
    expect(res.headers.ratelimit).toMatch(/r=0/);
    expect(tokenCookie(res)).toBeUndefined();
  });

  it('nu limitează celelalte rute de autentificare', async () => {
    const prof = await make.professor();
    const agent = request.agent(ctx.app);
    await login(agent, prof.email).expect(200);
    for (let i = 0; i < 15; i += 1) await agent.get('/api/auth/me').expect(200);
  });
});

describe('GET /api/auth/me și requireAuth', () => {
  it('întoarce utilizatorul autentificat', async () => {
    const admin = await make.admin();
    const agent = request.agent(ctx.app);
    await login(agent, admin.email).expect(200);
    const res = await agent.get('/api/auth/me').expect(200);
    expect(res.body.user).toMatchObject({ id: admin.id, role: 'ADMIN', isActive: true });
  });

  it('dă 401 fără cookie', async () => {
    const res = await request(ctx.app).get('/api/auth/me').expect(401);
    expect(res.body.error).toEqual(UNAUTHENTICATED);
  });

  it('dă 401 imediat după dezactivarea contului, cu același cookie', async () => {
    const prof = await make.professor();
    const agent = request.agent(ctx.app);
    await login(agent, prof.email).expect(200);
    await agent.get('/api/auth/me').expect(200);
    await prof.update({ isActive: false });
    const res = await agent.get('/api/auth/me').expect(401);
    expect(res.body.error.code).toBe('UNAUTHENTICATED');
  });

  it('vede imediat un rol schimbat (rolul se citește din baza de date)', async () => {
    const prof = await make.professor();
    const agent = request.agent(ctx.app);
    await login(agent, prof.email).expect(200);
    await prof.update({ role: 'ADMIN' });
    expect((await agent.get('/api/auth/me').expect(200)).body.user.role).toBe('ADMIN');
  });

  it.each([
    ['un token fals', () => 'nu.e.jwt'],
    [
      'un token semnat cu alt secret',
      (id) => jwt.sign({}, 'x'.repeat(40), { subject: String(id) }),
    ],
    [
      'un token expirat',
      (id) =>
        jwt.sign({ exp: Math.floor(Date.now() / 1000) - 60 }, TEST_JWT_SECRET, {
          subject: String(id),
        }),
    ],
    [
      'un token cu alg „none”',
      (id) => jwt.sign({}, null, { algorithm: 'none', subject: String(id) }),
    ],
    [
      'un token pentru un utilizator inexistent',
      () => jwt.sign({}, TEST_JWT_SECRET, { subject: '9999' }),
    ],
    ['un token fără sub', () => jwt.sign({}, TEST_JWT_SECRET)],
  ])('dă 401 pentru %s', async (_label, makeToken) => {
    const prof = await make.professor();
    const res = await request(ctx.app)
      .get('/api/auth/me')
      .set('Cookie', `token=${makeToken(prof.id)}`)
      .expect(401);
    expect(res.body.error).toEqual(UNAUTHENTICATED);
  });

  it('spune explicit că sesiunea a expirat', async () => {
    const prof = await make.professor();
    const expired = jwt.sign({ exp: Math.floor(Date.now() / 1000) - 1 }, TEST_JWT_SECRET, {
      subject: String(prof.id),
    });
    const res = await request(ctx.app).get('/api/auth/me').set('Cookie', `token=${expired}`);
    expect(res.body.error.message).toMatch(/expirat/);
  });

  it('dă 400 pentru un parametru de query necunoscut', async () => {
    const prof = await make.professor();
    const agent = request.agent(ctx.app);
    await login(agent, prof.email).expect(200);
    const res = await agent.get('/api/auth/me?sesionId=1').expect(400);
    expect(res.body.error.details[0]).toMatchObject({ field: 'sesionId', code: 'UNKNOWN_FIELD' });
  });
});

describe('POST /api/auth/logout', () => {
  it('dă 204, șterge cookie-ul, iar cererile următoare primesc 401', async () => {
    const prof = await make.professor();
    const agent = request.agent(ctx.app);
    await login(agent, prof.email).expect(200);
    const res = await agent.post('/api/auth/logout').expect(204);
    expect(res.text).toBe('');
    const cleared = tokenCookie(res);
    expect(cleared).toMatch(/^token=;/);
    expect(cleared).toMatch(/Expires=Thu, 01 Jan 1970/);
    expect(cleared).toMatch(/HttpOnly/);
    await agent.get('/api/auth/me').expect(401);
  });

  it('dă 401 fără sesiune', async () => {
    await request(ctx.app).post('/api/auth/logout').expect(401);
  });
});
