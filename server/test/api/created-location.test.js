// Decizia D14: crearea unei resurse de administrare întoarce 201, obiectul direct (fără înveliș) și
// Location: /api/<resursa>/<id>. Corpul are exact forma de la GET /:id și de la PATCH (un singur
// serializer per resursă); la users, hash-ul parolei nu apare niciodată.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { loginAs } from '../helpers/agents.js';
import { createFactories } from '../helpers/factories.js';
import { createTestApp } from '../helpers/test-app.js';

let ctx;
let make;
let agent;

beforeEach(async () => {
  ctx = await createTestApp();
  make = createFactories(ctx.db);
  agent = await loginAs(ctx.app, await make.admin());
});

afterEach(async () => {
  await ctx.db.destroy();
});

const RESOURCES = [
  {
    resource: 'users',
    body: () => ({
      email: 'nou@uni.test',
      name: 'Nume Nou',
      role: 'PROFESSOR',
      password: 'parola-123',
    }),
    patch: { name: 'Alt Nume' },
  },
  {
    resource: 'students',
    body: () => ({
      matricol: 'IE10999',
      lastName: 'Popescu',
      firstName: 'Ana',
      groupCode: '1051',
      studyYear: 1,
    }),
    patch: { groupCode: '1052' },
  },
  {
    resource: 'disciplines',
    body: async () => ({
      code: 'TW-9',
      name: 'Tehnologii web',
      studyYear: 3,
      semester: 1,
      credits: 6,
      professorId: (await make.professor()).id,
    }),
    patch: { credits: 5 },
  },
  {
    resource: 'sessions',
    body: () => ({
      academicYear: '2027-2028',
      type: 'VARA',
      startDate: '2028-06-10',
      endDate: '2028-07-10',
    }),
    patch: { endDate: '2028-07-12' },
  },
];

describe.each(RESOURCES)('POST /api/$resource (D14)', ({ resource, body, patch }) => {
  it('201, obiectul direct și Location; GET și PATCH au aceeași formă', async () => {
    const created = await agent
      .post(`/api/${resource}`)
      .send(await body())
      .expect(201);
    expect(created.headers.location).toBe(`/api/${resource}/${created.body.id}`);
    expect(created.body).not.toHaveProperty('user');
    expect(JSON.stringify(created.body)).not.toMatch(/password/i);

    const fetched = await agent.get(created.headers.location).expect(200);
    expect(fetched.body).toEqual(created.body);

    const patched = await agent.patch(created.headers.location).send(patch).expect(200);
    expect(Object.keys(patched.body).sort()).toEqual(Object.keys(created.body).sort());
    expect(patched.body).toMatchObject(patch);
  });

  it('GET /:id inexistent → 404', async () => {
    const res = await agent.get(`/api/${resource}/9999`).expect(404);
    expect(res.body.error.code).toBe('NOT_FOUND');
  });
});

describe('GET /:id pentru profesor', () => {
  it('sesiunile se citesc de ambele roluri; utilizatorii și studenții doar de admin', async () => {
    const session = await make.session();
    const student = await make.student();
    const prof = await make.professor();
    const profAgent = await loginAs(ctx.app, prof);
    await profAgent.get(`/api/sessions/${session.id}`).expect(200);
    await profAgent.get(`/api/students/${student.id}`).expect(403);
    await profAgent.get(`/api/users/${prof.id}`).expect(403);
  });
});
