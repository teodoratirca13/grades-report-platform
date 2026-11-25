// /api/students: lista cu filtre, crearea și modificarea (MATRICOL_TAKEN, formatul matricolului).
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { detailCodes, loginAs } from '../helpers/agents.js';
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

const matricols = (res) => res.body.items.map((student) => student.matricol);

const body = {
  matricol: ' ie10234 ',
  lastName: ' Popescu ',
  firstName: 'Ana',
  groupCode: '1051',
  studyYear: 1,
};

describe('GET /api/students', () => {
  beforeEach(async () => {
    await make.student({ matricol: 'IE10002', lastName: 'Popescu', firstName: 'Ana' });
    await make.student({ matricol: 'IE10001', lastName: 'Ionescu', firstName: 'Dan' });
    await make.student({
      matricol: 'EC20001',
      lastName: 'Popa',
      firstName: 'Radu',
      groupCode: '2011',
      studyYear: 2,
    });
  });

  it('sortează implicit după nume, cu paginare offset', async () => {
    const res = await agent.get('/api/students?pageSize=2').expect(200);
    expect(res.body).toMatchObject({ page: 1, pageSize: 2, total: 3 });
    expect(matricols(res)).toEqual(['IE10001', 'EC20001']);
    expect(res.body.items[0]).toEqual({
      id: expect.any(Number),
      matricol: 'IE10001',
      lastName: 'Ionescu',
      firstName: 'Dan',
      groupCode: '1051',
      studyYear: 1,
    });
  });

  it('caută după prefix de matricol sau după nume', async () => {
    expect(
      matricols(await agent.get('/api/students?search=ie10&sort=matricol').expect(200)),
    ).toEqual(['IE10001', 'IE10002']);
    // Prefix, nu „conține”: „10001” nu e începutul niciunui matricol.
    expect((await agent.get('/api/students?search=10001').expect(200)).body.total).toBe(0);
    expect(
      matricols(await agent.get('/api/students?search=pop&sort=-matricol').expect(200)),
    ).toEqual(['IE10002', 'EC20001']);
    expect(matricols(await agent.get('/api/students?search=Ana%20Popescu').expect(200))).toEqual([
      'IE10002',
    ]);
    expect((await agent.get('/api/students?search=%25').expect(200)).body.total).toBe(0);
  });

  it('filtrează după grupă și an', async () => {
    expect(matricols(await agent.get('/api/students?groupCode=2011').expect(200))).toEqual([
      'EC20001',
    ]);
    expect(
      matricols(await agent.get('/api/students?studyYear=1&sort=matricol').expect(200)),
    ).toEqual(['IE10001', 'IE10002']);
    const res = await agent.get('/api/students?studyYear=4').expect(400);
    expect(detailCodes(res)).toEqual(['studyYear:TOO_BIG']);
  });
});

describe('POST /api/students', () => {
  it('creează studentul (201), cu matricolul normalizat', async () => {
    const res = await agent.post('/api/students').send(body).expect(201);
    expect(res.body).toMatchObject({ matricol: 'IE10234', lastName: 'Popescu' });
  });

  it('409 MATRICOL_TAKEN', async () => {
    await agent.post('/api/students').send(body).expect(201);
    const res = await agent
      .post('/api/students')
      .send({ ...body, matricol: 'IE10234', lastName: 'Altcineva' })
      .expect(409);
    expect(res.body.error.code).toBe('MATRICOL_TAKEN');
  });

  it.each(['IE1023', 'I310234', 'IE102345', 'IE 10234', ''])(
    'respinge matricolul în alt format: "%s"',
    async (matricol) => {
      const res = await agent
        .post('/api/students')
        .send({ ...body, matricol })
        .expect(400);
      expect(detailCodes(res)).toEqual(['matricol:INVALID_FORMAT']);
    },
  );

  it('validează anul de studiu, grupa și câmpurile obligatorii', async () => {
    const res = await agent
      .post('/api/students')
      .send({ matricol: 'IE10234', firstName: '', groupCode: '10 51', studyYear: 4 })
      .expect(400);
    expect(detailCodes(res).sort()).toEqual([
      'firstName:TOO_SMALL',
      'groupCode:INVALID_FORMAT',
      'lastName:REQUIRED',
      'studyYear:TOO_BIG',
    ]);
  });
});

describe('PATCH /api/students/:id', () => {
  it('modifică doar câmpurile trimise', async () => {
    const student = await make.student({ matricol: 'IE10500', groupCode: '1051' });
    const res = await agent
      .patch(`/api/students/${student.id}`)
      .send({ groupCode: '1052', studyYear: 2 })
      .expect(200);
    expect(res.body).toMatchObject({ matricol: 'IE10500', groupCode: '1052', studyYear: 2 });
  });

  it('409 MATRICOL_TAKEN când noul matricol e al altui student', async () => {
    await make.student({ matricol: 'IE10500' });
    const other = await make.student({ matricol: 'IE10501' });
    const res = await agent
      .patch(`/api/students/${other.id}`)
      .send({ matricol: 'ie10500' })
      .expect(409);
    expect(res.body.error.code).toBe('MATRICOL_TAKEN');
    // Același matricol pe același student nu e conflict.
    await agent.patch(`/api/students/${other.id}`).send({ matricol: 'IE10501' }).expect(200);
  });

  it('404 pentru un student inexistent; 400 pentru corp gol', async () => {
    await agent.patch('/api/students/9999').send({ studyYear: 2 }).expect(404);
    const student = await make.student();
    expect(
      detailCodes(await agent.patch(`/api/students/${student.id}`).send({}).expect(400)),
    ).toEqual(['body:EMPTY_BODY']);
  });
});
