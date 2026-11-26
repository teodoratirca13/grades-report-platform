// /api/disciplines: ambele roluri citesc (profesorul doar disciplinele lui, 404 pe ale altuia),
// adminul creează și modifică (DISCIPLINE_CODE_TAKEN, titularul trebuie să fie profesor activ).
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { detailCodes, loginAs } from '../helpers/agents.js';
import { createFactories } from '../helpers/factories.js';
import { createTestApp } from '../helpers/test-app.js';

let ctx;
let make;
let admin;
let agent;

beforeEach(async () => {
  ctx = await createTestApp();
  make = createFactories(ctx.db);
  admin = await make.admin();
  agent = await loginAs(ctx.app, admin);
});

afterEach(async () => {
  await ctx.db.destroy();
});

const codes = (res) => res.body.items.map((discipline) => discipline.code);

describe('GET /api/disciplines', () => {
  let profA;
  let profB;

  beforeEach(async () => {
    profA = await make.professor({ name: 'Popescu Ana' });
    profB = await make.professor({ name: 'Ionescu Dan' });
    await make.discipline({ code: 'TW-3', name: 'Tehnologii web', professorId: profA.id });
    await make.discipline({
      code: 'BD-2',
      name: 'Baze de date',
      professorId: profA.id,
      studyYear: 2,
      semester: 2,
    });
    await make.discipline({ code: 'ALG-1', name: 'Algebră', professorId: profB.id });
  });

  it('adminul vede toate disciplinele, sortate după cod, cu titularul inclus', async () => {
    const res = await agent.get('/api/disciplines').expect(200);
    expect(res.body).toMatchObject({ page: 1, pageSize: 20, total: 3 });
    expect(codes(res)).toEqual(['ALG-1', 'BD-2', 'TW-3']);
    expect(res.body.items[2]).toEqual({
      id: expect.any(Number),
      code: 'TW-3',
      name: 'Tehnologii web',
      studyYear: 1,
      semester: 1,
      credits: 5,
      professor: { id: profA.id, name: 'Popescu Ana' },
    });
  });

  it('adminul filtrează după titular, an, semestru și caută după cod sau nume', async () => {
    expect(codes(await agent.get(`/api/disciplines?professorId=${profB.id}`).expect(200))).toEqual([
      'ALG-1',
    ]);
    expect(codes(await agent.get('/api/disciplines?studyYear=2&semester=2').expect(200))).toEqual([
      'BD-2',
    ]);
    expect(codes(await agent.get('/api/disciplines?search=tw').expect(200))).toEqual(['TW-3']);
    expect(codes(await agent.get('/api/disciplines?search=date').expect(200))).toEqual(['BD-2']);
    expect(codes(await agent.get('/api/disciplines?sort=-name').expect(200))).toEqual([
      'TW-3',
      'BD-2',
      'ALG-1',
    ]);
  });

  it('profesorul primește doar disciplinele lui, indiferent de professorId', async () => {
    const profAgent = await loginAs(ctx.app, profA);
    expect(codes(await profAgent.get('/api/disciplines').expect(200))).toEqual(['BD-2', 'TW-3']);
    const res = await profAgent.get(`/api/disciplines?professorId=${profB.id}`).expect(200);
    expect(res.body).toMatchObject({ items: [], total: 0 });
    expect(
      codes(await profAgent.get(`/api/disciplines?professorId=${profA.id}`).expect(200)),
    ).toEqual(['BD-2', 'TW-3']);
  });

  it('un professorId inexistent dă 404 (D17); unul existent, fără discipline, dă listă goală', async () => {
    const agent = await loginAs(ctx.app, admin);
    const res = await agent.get('/api/disciplines?professorId=9999').expect(404);
    expect(res.body.error.code).toBe('NOT_FOUND');
    const empty = await agent.get(`/api/disciplines?professorId=${admin.id}`).expect(200);
    expect(empty.body).toMatchObject({ items: [], total: 0 });
    await (await loginAs(ctx.app, profA)).get('/api/disciplines?professorId=9999').expect(404);
  });
});

describe('GET /api/disciplines/:id', () => {
  it('profesorul vede disciplina lui; a altuia dă 404 (I7); adminul le vede pe toate', async () => {
    const prof = await make.professor();
    const own = await make.discipline({ professorId: prof.id });
    const foreign = await make.discipline();
    const profAgent = await loginAs(ctx.app, prof);

    expect((await profAgent.get(`/api/disciplines/${own.id}`).expect(200)).body.code).toBe(
      own.code,
    );
    const res = await profAgent.get(`/api/disciplines/${foreign.id}`).expect(404);
    expect(res.body.error.code).toBe('NOT_FOUND');
    await agent.get(`/api/disciplines/${foreign.id}`).expect(200);
    await agent.get('/api/disciplines/9999').expect(404);
  });
});

describe('POST /api/disciplines', () => {
  let prof;
  let body;

  beforeEach(async () => {
    prof = await make.professor({ name: 'Popescu Ana' });
    body = {
      code: ' tw-3 ',
      name: 'Tehnologii web',
      studyYear: 3,
      semester: 1,
      credits: 6,
      professorId: prof.id,
    };
  });

  it('creează disciplina (201), cu codul normalizat și titularul alocat', async () => {
    const res = await agent.post('/api/disciplines').send(body).expect(201);
    expect(res.body).toMatchObject({
      code: 'TW-3',
      credits: 6,
      professor: { id: prof.id, name: 'Popescu Ana' },
    });
    expect(res.headers.location).toBe(`/api/disciplines/${res.body.id}`);
    // Titularul o vede imediat.
    const profAgent = await loginAs(ctx.app, prof);
    await profAgent.get(`/api/disciplines/${res.body.id}`).expect(200);
  });

  it('409 DISCIPLINE_CODE_TAKEN pentru un cod duplicat (criteriu F4)', async () => {
    await agent.post('/api/disciplines').send(body).expect(201);
    const res = await agent
      .post('/api/disciplines')
      .send({ ...body, code: 'TW-3', name: 'Alt nume' })
      .expect(409);
    expect(res.body.error.code).toBe('DISCIPLINE_CODE_TAKEN');
  });

  it('400 dacă titularul nu e un profesor activ (admin, inactiv sau inexistent)', async () => {
    const inactive = await make.professor({ isActive: false });
    for (const professorId of [admin.id, inactive.id, 9999]) {
      const res = await agent
        .post('/api/disciplines')
        .send({ ...body, professorId })
        .expect(400);
      expect(res.body.error.code).toBe('VALIDATION_ERROR');
      expect(detailCodes(res)).toEqual(['professorId:INVALID_PROFESSOR']);
    }
    expect(await ctx.db.models.Discipline.count()).toBe(0);
  });

  it('validează codul, semestrul, creditele și anul', async () => {
    const res = await agent
      .post('/api/disciplines')
      .send({ ...body, code: 'TW 3', semester: 3, credits: 31, studyYear: 0 })
      .expect(400);
    expect(detailCodes(res).sort()).toEqual([
      'code:INVALID_FORMAT',
      'credits:TOO_BIG',
      'semester:INVALID_VALUE',
      'studyYear:TOO_SMALL',
    ]);
  });
});

describe('PATCH /api/disciplines/:id', () => {
  it('schimbarea titularului mută accesul; importurile vechi rămân ale celui care le-a făcut', async () => {
    const oldProf = await make.professor();
    const newProf = await make.professor({ name: 'Titular Nou' });
    const discipline = await make.discipline({ professorId: oldProf.id });
    const oldImport = await make.import({ uploaderId: oldProf.id, status: 'COMPLETED' });
    const oldAgent = await loginAs(ctx.app, oldProf);
    const newAgent = await loginAs(ctx.app, newProf);

    const res = await agent
      .patch(`/api/disciplines/${discipline.id}`)
      .send({ professorId: newProf.id })
      .expect(200);
    expect(res.body.professor).toEqual({ id: newProf.id, name: 'Titular Nou' });

    await oldAgent.get(`/api/disciplines/${discipline.id}`).expect(404);
    await newAgent.get(`/api/disciplines/${discipline.id}`).expect(200);
    expect((await oldAgent.get(`/api/imports/${oldImport.id}`).expect(200)).body.uploader.id).toBe(
      oldProf.id,
    );
    await newAgent.get(`/api/imports/${oldImport.id}`).expect(404);

    // Fără discipline, vechiul titular poate fi acum dezactivat.
    await agent.patch(`/api/users/${oldProf.id}`).send({ isActive: false }).expect(200);
  });

  it('400 dacă noul titular nu e profesor activ; 409 pentru un cod luat; 404', async () => {
    const discipline = await make.discipline({ code: 'TW-3' });
    await make.discipline({ code: 'BD-2' });
    const inactive = await make.professor({ isActive: false });

    const invalid = await agent
      .patch(`/api/disciplines/${discipline.id}`)
      .send({ professorId: inactive.id })
      .expect(400);
    expect(detailCodes(invalid)).toEqual(['professorId:INVALID_PROFESSOR']);

    const taken = await agent
      .patch(`/api/disciplines/${discipline.id}`)
      .send({ code: 'bd-2' })
      .expect(409);
    expect(taken.body.error.code).toBe('DISCIPLINE_CODE_TAKEN');

    await agent.patch('/api/disciplines/9999').send({ name: 'X' }).expect(404);
  });

  it('modifică doar câmpurile trimise; titularul existent nu se reverifică', async () => {
    const prof = await make.professor();
    const discipline = await make.discipline({ professorId: prof.id, credits: 5 });
    const res = await agent
      .patch(`/api/disciplines/${discipline.id}`)
      .send({ credits: 6, professorId: prof.id })
      .expect(200);
    expect(res.body).toMatchObject({ code: discipline.code, credits: 6 });
  });
});
