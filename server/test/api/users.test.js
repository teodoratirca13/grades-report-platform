// /api/users: lista cu filtre, crearea (EMAIL_TAKEN) și modificarea, cu regulile
// CANNOT_MODIFY_SELF și USER_HAS_DISCIPLINES.
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { loginAs, detailCodes } from '../helpers/agents.js';
import { createFactories } from '../helpers/factories.js';
import { createTestApp } from '../helpers/test-app.js';

let ctx;
let make;
let admin;
let agent;

beforeEach(async () => {
  ctx = await createTestApp();
  make = createFactories(ctx.db);
  admin = await make.admin({ name: 'Admin Principal', email: 'admin@example.test' });
  agent = await loginAs(ctx.app, admin);
});

afterEach(async () => {
  await ctx.db.destroy();
});

const names = (res) => res.body.items.map((user) => user.name);

describe('GET /api/users', () => {
  it('întoarce obiectul user din Contracte, cu paginare offset, fără hash-ul parolei', async () => {
    await make.professor({ name: 'Popescu Ana' });
    const res = await agent.get('/api/users?pageSize=1').expect(200);
    expect(res.body).toMatchObject({ page: 1, pageSize: 1, total: 2 });
    expect(res.body.items).toHaveLength(1);
    expect(Object.keys(res.body.items[0]).sort()).toEqual(
      ['email', 'id', 'isActive', 'name', 'role'].sort(),
    );
  });

  it('filtrează după rol, stare și căutare (nume sau email), sortează după nume', async () => {
    await make.professor({ name: 'Popescu Ana', email: 'ana@uni.test' });
    await make.professor({ name: 'Ionescu Dan', email: 'dan.popa@uni.test' });
    await make.professor({ name: 'Vasile Inactiv', isActive: false });

    expect(names(await agent.get('/api/users?role=PROFESSOR&isActive=true').expect(200))).toEqual([
      'Ionescu Dan',
      'Popescu Ana',
    ]);
    expect(names(await agent.get('/api/users?isActive=false').expect(200))).toEqual([
      'Vasile Inactiv',
    ]);
    // „pop” se găsește în numele unuia și în emailul celuilalt; fără diferențe de majuscule.
    expect(names(await agent.get('/api/users?search=POP&sort=-name').expect(200))).toEqual([
      'Popescu Ana',
      'Ionescu Dan',
    ]);
  });

  it('caută textul exact: % și _ nu sunt wildcard-uri', async () => {
    await make.professor({ name: 'Ana Maria' });
    const res = await agent.get('/api/users?search=%25').expect(200);
    expect(res.body.total).toBe(0);
    expect((await agent.get('/api/users?search=_').expect(200)).body.total).toBe(0);
  });

  it('respinge filtrele și sortările necunoscute', async () => {
    const res = await agent.get('/api/users?rol=ADMIN&sort=password').expect(400);
    expect(detailCodes(res).sort()).toEqual(['rol:UNKNOWN_FIELD', 'sort:INVALID_VALUE']);
  });
});

describe('POST /api/users', () => {
  const body = {
    email: '  Ana.Pop@Uni.TEST ',
    name: ' Popescu Ana ',
    role: 'PROFESSOR',
    password: 'parola-noua-1',
  };

  it('creează contul (201), cu emailul normalizat, care se poate loga', async () => {
    const res = await agent.post('/api/users').send(body).expect(201);
    expect(res.body).toMatchObject({
      email: 'ana.pop@uni.test',
      name: 'Popescu Ana',
      role: 'PROFESSOR',
      isActive: true,
    });
    await loginAs(ctx.app, { email: 'ana.pop@uni.test' }, 'parola-noua-1');
  });

  it('409 EMAIL_TAKEN pentru același email scris altfel', async () => {
    await agent.post('/api/users').send(body).expect(201);
    const res = await agent
      .post('/api/users')
      .send({ ...body, email: 'ANA.POP@uni.test' })
      .expect(409);
    expect(res.body.error.code).toBe('EMAIL_TAKEN');
  });

  it('două cereri simultane cu același email: una creează, cealaltă primește 409', async () => {
    const results = await Promise.all(
      [1, 2, 3].map(() => agent.post('/api/users').send({ ...body, email: 'x@uni.test' })),
    );
    expect(results.map((res) => res.status).sort()).toEqual([201, 409, 409]);
    expect(await ctx.db.models.User.count({ where: { email: 'x@uni.test' } })).toBe(1);
  });

  it('validează câmpurile: email, nume, rol, parolă de minimum 8 caractere', async () => {
    const res = await agent
      .post('/api/users')
      .send({ email: 'nu-e-email', name: 'A', role: 'STUDENT', password: 'scurta' })
      .expect(400);
    expect(detailCodes(res).sort()).toEqual([
      'email:INVALID_FORMAT',
      'name:TOO_SMALL',
      'password:TOO_SMALL',
      'role:INVALID_VALUE',
    ]);
  });

  it('nu acceptă câmpuri în plus (ex. isActive sau passwordHash)', async () => {
    const res = await agent
      .post('/api/users')
      .send({ ...body, passwordHash: 'x' })
      .expect(400);
    expect(detailCodes(res)).toEqual(['passwordHash:UNKNOWN_FIELD']);
  });
});

describe('PATCH /api/users/:id', () => {
  it('schimbă numele și parola; parola veche nu mai merge', async () => {
    const prof = await make.professor();
    const res = await agent
      .patch(`/api/users/${prof.id}`)
      .send({ name: 'Nume Nou', password: 'parola-schimbata' })
      .expect(200);
    expect(res.body).toMatchObject({ id: prof.id, name: 'Nume Nou' });
    await loginAs(ctx.app, prof, 'parola-schimbata');
    await request(ctx.app)
      .post('/api/auth/login')
      .send({ email: prof.email, password: 'parola-test-123' })
      .expect(401);
  });

  it('dezactivarea are efect imediat: sesiunea deschisă primește 401', async () => {
    const prof = await make.professor();
    const profAgent = await loginAs(ctx.app, prof);
    await profAgent.get('/api/auth/me').expect(200);

    const res = await agent.patch(`/api/users/${prof.id}`).send({ isActive: false }).expect(200);
    expect(res.body.isActive).toBe(false);
    await profAgent.get('/api/auth/me').expect(401);

    await agent.patch(`/api/users/${prof.id}`).send({ isActive: true }).expect(200);
    await profAgent.get('/api/auth/me').expect(200);
  });

  it('409 USER_HAS_DISCIPLINES: profesor titular dezactivat sau mutat la admin', async () => {
    const prof = await make.professor();
    await make.discipline({ professorId: prof.id });

    for (const change of [{ isActive: false }, { role: 'ADMIN' }]) {
      const res = await agent.patch(`/api/users/${prof.id}`).send(change).expect(409);
      expect(res.body.error).toMatchObject({
        code: 'USER_HAS_DISCIPLINES',
        details: { disciplineCount: 1 },
      });
    }
    const unchanged = await ctx.db.models.User.findByPk(prof.id);
    expect([unchanged.isActive, unchanged.role]).toEqual([true, 'PROFESSOR']);

    // Restul modificărilor rămân permise.
    await agent.patch(`/api/users/${prof.id}`).send({ name: 'Alt Nume' }).expect(200);
  });

  it('profesorul fără discipline poate fi dezactivat sau făcut admin', async () => {
    const a = await make.professor();
    const b = await make.professor();
    await agent.patch(`/api/users/${a.id}`).send({ isActive: false }).expect(200);
    const res = await agent.patch(`/api/users/${b.id}`).send({ role: 'ADMIN' }).expect(200);
    expect(res.body.role).toBe('ADMIN');
  });

  it('409 CANNOT_MODIFY_SELF: adminul nu își schimbă rolul și nu se dezactivează', async () => {
    for (const change of [{ role: 'PROFESSOR' }, { isActive: false }]) {
      const res = await agent.patch(`/api/users/${admin.id}`).send(change).expect(409);
      expect(res.body.error.code).toBe('CANNOT_MODIFY_SELF');
    }
    // Numele, parola sau același rol / aceeași stare: permise.
    await agent
      .patch(`/api/users/${admin.id}`)
      .send({ name: 'Admin Redenumit', role: 'ADMIN', isActive: true })
      .expect(200);
    await agent.get('/api/auth/me').expect(200);
  });

  it('un admin poate dezactiva alt admin', async () => {
    const other = await make.admin();
    await agent.patch(`/api/users/${other.id}`).send({ isActive: false }).expect(200);
  });

  it('404 pentru un utilizator inexistent; 400 pentru corp gol sau email (nemodificabil)', async () => {
    expect(
      (await agent.patch('/api/users/9999').send({ name: 'Cineva' }).expect(404)).body.error.code,
    ).toBe('NOT_FOUND');
    const empty = await agent.patch(`/api/users/${admin.id}`).send({}).expect(400);
    expect(detailCodes(empty)).toEqual(['body:EMPTY_BODY']);
    expect(empty.body.error).toMatchObject({
      code: 'VALIDATION_ERROR',
      message: 'Trimite cel puțin un câmp de modificat.',
    });
    expect(
      detailCodes(
        await agent.patch(`/api/users/${admin.id}`).send({ email: 'nou@uni.test' }).expect(400),
      ),
    ).toEqual(['email:UNKNOWN_FIELD', 'body:EMPTY_BODY']);
  });
});
