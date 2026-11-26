// Criteriul de acceptare F4: un profesor care apelează ORICE endpoint de administrare primește 403,
// oricât de greșită ar fi cererea (rolul se verifică înaintea validării). Fără cookie: 401.
// Și: nu există rute DELETE (ștergerea fizică e exclusă prin design).
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { loginAs } from '../helpers/agents.js';
import { createFactories } from '../helpers/factories.js';
import { createTestApp } from '../helpers/test-app.js';

let ctx;
let make;

beforeEach(async () => {
  ctx = await createTestApp();
  make = createFactories(ctx.db);
});

afterEach(async () => {
  await ctx.db.destroy();
});

/** Rutele doar pentru Admin, cu un corp valid (403 nu trebuie să depindă de corp). */
const ADMIN_ROUTES = [
  ['get', '/api/users'],
  ['get', '/api/users/:self'],
  ['get', '/api/students/:student'],
  ['post', '/api/users', { email: 'x@uni.test', name: 'X Y', role: 'ADMIN', password: '12345678' }],
  ['patch', '/api/users/:self', { role: 'ADMIN' }],
  ['get', '/api/students'],
  [
    'post',
    '/api/students',
    { matricol: 'IE10234', lastName: 'A', firstName: 'B', groupCode: '1051', studyYear: 1 },
  ],
  ['patch', '/api/students/:student', { studyYear: 2 }],
  [
    'post',
    '/api/disciplines',
    { code: 'X-1', name: 'X', studyYear: 1, semester: 1, credits: 5, professorId: ':self' },
  ],
  ['patch', '/api/disciplines/:discipline', { credits: 6 }],
  [
    'post',
    '/api/sessions',
    { academicYear: '2027-2028', type: 'IARNA', startDate: '2028-01-10', endDate: '2028-02-10' },
  ],
  ['patch', '/api/sessions/:session', { endDate: '2026-02-15' }],
];

async function fixtures() {
  const prof = await make.professor();
  return {
    prof,
    ids: {
      self: prof.id,
      student: (await make.student()).id,
      // Chiar și disciplina proprie: modificarea e doar pentru admin.
      discipline: (await make.discipline({ professorId: prof.id })).id,
      session: (await make.session()).id,
    },
  };
}

const resolve = (path, ids) => path.replace(/:(\w+)/g, (_m, key) => ids[key]);

function resolveBody(body, ids) {
  if (!body) return body;
  return Object.fromEntries(
    Object.entries(body).map(([key, value]) => [
      key,
      typeof value === 'string' && value.startsWith(':') ? ids[value.slice(1)] : value,
    ]),
  );
}

describe('rutele de administrare (F4)', () => {
  it.each(ADMIN_ROUTES)('profesorul primește 403 pe %s %s', async (method, path, body) => {
    const { prof, ids } = await fixtures();
    const agent = await loginAs(ctx.app, prof);

    const valid = await agent[method](resolve(path, ids)).send(resolveBody(body, ids));
    expect(valid.status).toBe(403);
    expect(valid.body.error.code).toBe('FORBIDDEN');

    // Cerere invalidă (parametru necunoscut, corp greșit): tot 403, nu 400.
    const invalid = await agent[method](`${resolve(path, ids)}?necunoscut=1`).send({ x: 1 });
    expect(invalid.status).toBe(403);
  });

  it.each(ADMIN_ROUTES)('fără autentificare: 401 pe %s %s', async (method, path) => {
    const res = await request(ctx.app)[method](path.replace(/:\w+/, '1'));
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('UNAUTHENTICATED');
  });

  it('nicio modificare făcută de profesor nu ajunge în baza de date', async () => {
    const { prof, ids } = await fixtures();
    const agent = await loginAs(ctx.app, prof);
    for (const [method, path, body] of ADMIN_ROUTES) {
      await agent[method](resolve(path, ids)).send(resolveBody(body, ids));
    }
    const { User, Student, Discipline, Session } = ctx.db.models;
    expect((await User.findByPk(prof.id)).role).toBe('PROFESSOR');
    expect((await Student.findByPk(ids.student)).studyYear).toBe(1);
    expect((await Discipline.findByPk(ids.discipline)).credits).toBe(5);
    expect(await Student.count()).toBe(1);
    expect(await Session.count()).toBe(1);
  });

  it.each(['users', 'students', 'disciplines', 'sessions'])(
    'nu există DELETE /api/%s/:id (nici pentru admin)',
    async (resource) => {
      const agent = await loginAs(ctx.app, await make.admin());
      const res = await agent.delete(`/api/${resource}/1`);
      expect(res.status).toBe(404);
      expect(res.body.error.code).toBe('NOT_FOUND');
    },
  );
});
