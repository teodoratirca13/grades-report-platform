// Catalogul (R4): paginarea cu cursor (C18: nicio notă sărită sau dublată, nici cu valori repetate la
// granița paginilor, nici cu inserări între cereri), filtrele, vizibilitatea pe profesor și exportul
// în streaming.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createGradeQueryService } from '../../src/services/grade-query-service.js';
import { detailCodes, loginAs } from '../helpers/agents.js';
import { createFactories } from '../helpers/factories.js';
import { insertGrades } from '../helpers/grade-data.js';
import { createTestApp } from '../helpers/test-app.js';

let ctx;
let make;
let admin;
let data;

const asText = (res, callback) => {
  res.setEncoding('utf8');
  let text = '';
  res.on('data', (chunk) => {
    text += chunk;
  });
  res.on('end', () => callback(null, text));
};

/**
 * O sesiune cu 12 note la TW-3 (profA) și 3 la ALG-1 (profB). Valorile se repetă (multe de 9) și
 * studenții au nume de familie comune, ca granițele dintre pagini să cadă pe valori egale.
 */
async function seedCatalog() {
  const profA = await make.professor();
  const profB = await make.professor();
  const session = await make.session({ academicYear: '2025-2026' });
  const otherSession = await make.session({ academicYear: '2024-2025' });
  const tw = await make.discipline({ code: 'TW-3', name: 'Tehnologii web', professorId: profA.id });
  const alg = await make.discipline({ code: 'ALG-1', name: 'Algebră', professorId: profB.id });
  const students = [];
  const lastNames = ['Popescu', 'Popescu', 'Ionescu', 'Popescu', 'Avram', 'Ionescu'];
  for (let i = 0; i < 12; i += 1) {
    students.push(
      await make.student({
        matricol: `${i < 8 ? 'IE' : 'EC'}${10100 + i}`,
        lastName: lastNames[i % lastNames.length],
        firstName: i % 2 === 0 ? 'Ana' : 'Radu',
        groupCode: i < 6 ? '1051' : '1052',
      }),
    );
  }
  const values = [9, 9, 9, 7, 9, 4, 9, 10, 9, 5, 9, 8];
  const twGrades = students.map((student, i) => ({
    student,
    discipline: tw,
    session,
    value: values[i],
    examDate: `2026-01-${String(15 + (i % 3)).padStart(2, '0')}`,
  }));
  const algGrades = students.slice(0, 3).map((student) => ({
    student,
    discipline: alg,
    session,
    value: 6,
  }));
  await insertGrades(ctx.db, make, [
    ...twGrades,
    ...algGrades,
    { student: students[0], discipline: tw, session: otherSession, value: 3 },
  ]);
  return { profA, profB, session, otherSession, tw, alg, students };
}

beforeEach(async () => {
  ctx = await createTestApp();
  make = createFactories(ctx.db);
  admin = await make.admin();
  data = await seedCatalog();
});

afterEach(async () => {
  await ctx.db.destroy();
});

/** Parcurge toate paginile cu `limit` și întoarce notele în ordinea primită. */
async function walk(agent, query, limit) {
  const items = [];
  let cursor = null;
  let pages = 0;
  do {
    const url = `/api/grades?${query}&limit=${limit}${cursor ? `&cursor=${cursor}` : ''}`;
    const res = await agent.get(url).expect(200);
    items.push(...res.body.items);
    cursor = res.body.nextCursor;
    pages += 1;
    if (pages > 100) throw new Error('paginarea nu se termină');
  } while (cursor);
  return items;
}

const ids = (items) => items.map((item) => item.id);

/** Ordinea așteptată, calculată separat, în JS, pe toate notele întoarse fără paginare. */
function sorted(items, field, direction) {
  const key = {
    studentName: (g) => [g.student.lastName, g.student.firstName],
    value: (g) => [g.value],
    examDate: (g) => [g.examDate],
  }[field];
  const sign = direction === 'DESC' ? -1 : 1;
  return [...items].sort((a, b) => {
    const [ka, kb] = [
      [...key(a), a.id],
      [...key(b), b.id],
    ];
    for (let i = 0; i < ka.length; i += 1) {
      if (ka[i] < kb[i]) return -sign;
      if (ka[i] > kb[i]) return sign;
    }
    return 0;
  });
}

describe('GET /api/grades (R4)', () => {
  it('întoarce obiectul notă din Contracte, sortat implicit după numele studentului', async () => {
    const agent = await loginAs(ctx.app, admin);
    const res = await agent.get(`/api/grades?sessionId=${data.session.id}&limit=100`).expect(200);
    expect(res.body.nextCursor).toBeNull();
    expect(res.body.items).toHaveLength(15);
    const first = res.body.items[0];
    expect(first).toEqual({
      id: expect.any(Number),
      value: expect.any(Number),
      examDate: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/),
      student: {
        id: expect.any(Number),
        matricol: expect.any(String),
        lastName: 'Avram',
        firstName: 'Ana',
        groupCode: expect.any(String),
      },
      discipline: { id: expect.any(Number), code: expect.any(String), name: expect.any(String) },
      importId: expect.any(Number),
    });
    expect(ids(res.body.items)).toEqual(ids(sorted(res.body.items, 'studentName', 'ASC')));
  });

  it.each([
    ['studentName', 'ASC'],
    ['studentName', 'DESC'],
    ['value', 'ASC'],
    ['value', 'DESC'],
    ['examDate', 'ASC'],
    ['examDate', 'DESC'],
  ])(
    'sort=%s %s: parcurgerea pe pagini de 2 nu sare și nu repetă nicio notă (C18)',
    async (field, direction) => {
      const agent = await loginAs(ctx.app, admin);
      const sort = direction === 'DESC' ? `-${field}` : field;
      const query = `sessionId=${data.session.id}&sort=${sort}`;
      const all = (await agent.get(`/api/grades?${query}&limit=100`).expect(200)).body.items;
      const paged = await walk(agent, query, 2);
      expect(ids(paged)).toEqual(ids(sorted(all, field, direction)));
      expect(new Set(ids(paged)).size).toBe(15);
    },
  );

  it('o notă inserată între cereri apare o singură dată, iar nicio notă nu se pierde', async () => {
    const agent = await loginAs(ctx.app, admin);
    const query = `sessionId=${data.session.id}&sort=value`;
    const first = (await agent.get(`/api/grades?${query}&limit=5`).expect(200)).body;

    // O notă care se sortează ÎNAINTEA cursorului (nu trebuie să apară) și una DUPĂ (trebuie).
    const [before, after] = [await make.student(), await make.student()];
    await insertGrades(ctx.db, make, [
      { student: before, discipline: data.tw, session: data.session, value: 1 },
      { student: after, discipline: data.tw, session: data.session, value: 10 },
    ]);

    const rest = [];
    let cursor = first.nextCursor;
    while (cursor) {
      const page = (await agent.get(`/api/grades?${query}&limit=5&cursor=${cursor}`).expect(200))
        .body;
      rest.push(...page.items);
      cursor = page.nextCursor;
    }
    const seen = [...first.items, ...rest];
    expect(new Set(ids(seen)).size).toBe(seen.length);
    expect(seen).toHaveLength(16); // cele 15 + nota de 10
    expect(seen.at(-1).student.id).toBe(after.id);
    expect(seen.some((grade) => grade.student.id === before.id)).toBe(false);
  });

  it('filtrează după disciplină, grupă, interval de note și prefix de matricol', async () => {
    const agent = await loginAs(ctx.app, admin);
    const base = `/api/grades?sessionId=${data.session.id}&limit=100`;
    const get = async (filters) => (await agent.get(`${base}&${filters}`).expect(200)).body.items;

    expect(await get(`disciplineId=${data.alg.id}`)).toHaveLength(3);
    const group = await get('groupCode=1052');
    expect(group).toHaveLength(6);
    expect(group.every((grade) => grade.student.groupCode === '1052')).toBe(true);
    const range = await get('minValue=5&maxValue=8');
    expect(range.map((grade) => grade.value).sort()).toEqual([5, 6, 6, 6, 7, 8]);
    const prefix = await get('matricol=ec');
    expect(prefix.map((grade) => grade.student.matricol).sort()).toEqual([
      'EC10108',
      'EC10109',
      'EC10110',
      'EC10111',
    ]);
    // Prefix, nu „conține”.
    expect(await get('matricol=101')).toEqual([]);
    // Altă sesiune: doar nota ei.
    const other = await agent.get(`/api/grades?sessionId=${data.otherSession.id}`).expect(200);
    expect(other.body.items.map((grade) => grade.value)).toEqual([3]);
  });

  it('validează parametrii: sessionId obligatoriu, interval de note, matricol, sortare', async () => {
    const agent = await loginAs(ctx.app, admin);
    expect(detailCodes(await agent.get('/api/grades').expect(400))).toEqual(['sessionId:REQUIRED']);
    const s = `sessionId=${data.session.id}`;
    expect(
      detailCodes(await agent.get(`/api/grades?${s}&minValue=8&maxValue=5`).expect(400)),
    ).toEqual(['maxValue:INVALID_RANGE']);
    expect(detailCodes(await agent.get(`/api/grades?${s}&minValue=0`).expect(400))).toEqual([
      'minValue:TOO_SMALL',
    ]);
    expect(detailCodes(await agent.get(`/api/grades?${s}&matricol=IE%25`).expect(400))).toEqual([
      'matricol:INVALID_FORMAT',
    ]);
    expect(detailCodes(await agent.get(`/api/grades?${s}&sort=matricol`).expect(400))).toEqual([
      'sort:INVALID_VALUE',
    ]);
    await agent.get('/api/grades?sessionId=9999').expect(404);
  });

  it('un cursor modificat sau folosit cu alte filtre / altă sortare dă 400', async () => {
    const agent = await loginAs(ctx.app, admin);
    const base = `sessionId=${data.session.id}&limit=2`;
    const { nextCursor } = (await agent.get(`/api/grades?${base}`).expect(200)).body;

    for (const query of [
      `${base}&cursor=${nextCursor}&groupCode=1051`,
      `${base}&cursor=${nextCursor}&sort=value`,
      `${base}&cursor=${nextCursor.slice(0, -2)}xx`,
    ]) {
      const res = await agent.get(`/api/grades?${query}`).expect(400);
      expect(detailCodes(res)).toEqual(['cursor:INVALID_CURSOR']);
    }
    // Un limit diferit nu schimbă interogarea: cursorul rămâne valabil.
    await agent
      .get(`/api/grades?sessionId=${data.session.id}&limit=5&cursor=${nextCursor}`)
      .expect(200);
  });

  it('profesorul vede doar notele de la disciplinele lui; disciplina altuia dă 404', async () => {
    const agent = await loginAs(ctx.app, data.profA);
    const items = await walk(agent, `sessionId=${data.session.id}`, 4);
    expect(items).toHaveLength(12);
    expect(items.every((grade) => grade.discipline.code === 'TW-3')).toBe(true);

    const foreign = await agent
      .get(`/api/grades?sessionId=${data.session.id}&disciplineId=${data.alg.id}`)
      .expect(404);
    expect(foreign.body.error.code).toBe('NOT_FOUND');

    // Un cursor obținut de admin nu e valabil pentru profesor (alt set de note vizibile).
    const adminAgent = await loginAs(ctx.app, admin);
    const { nextCursor } = (
      await adminAgent.get(`/api/grades?sessionId=${data.session.id}&limit=2`).expect(200)
    ).body;
    await agent
      .get(`/api/grades?sessionId=${data.session.id}&limit=2&cursor=${nextCursor}`)
      .expect(400);
  });
});

describe('sortarea după nume (D16)', () => {
  it('e binară: numele cu diacritice la început ajung după Z; -studentName inversează tot', async () => {
    const session = await make.session();
    const discipline = await make.discipline();
    const names = [
      ['Zamfir', 'Ana'],
      ['Ștefan', 'Ion'],
      ['Avram', 'Dan'],
      ['Ionescu', 'Radu'],
    ];
    const grades = [];
    for (const [lastName, firstName] of names) {
      grades.push({
        student: await make.student({ lastName, firstName }),
        discipline,
        session,
        value: 8,
      });
    }
    await insertGrades(ctx.db, make, grades);
    const agent = await loginAs(ctx.app, admin);
    const order = async (sort) =>
      (
        await agent.get(`/api/grades?sessionId=${session.id}&sort=${sort}`).expect(200)
      ).body.items.map((grade) => grade.student.lastName);
    expect(await order('studentName')).toEqual(['Avram', 'Ionescu', 'Zamfir', 'Ștefan']);
    expect(await order('-studentName')).toEqual(['Ștefan', 'Zamfir', 'Ionescu', 'Avram']);
    // Fără sort: implicit studentName.
    expect(
      (await agent.get(`/api/grades?sessionId=${session.id}`)).body.items[0].student.lastName,
    ).toBe('Avram');
  });
});

describe('GET /api/grades/export', () => {
  it('trimite catalogul filtrat în streaming (chunked), cu BOM, în ordinea cerută', async () => {
    const agent = await loginAs(ctx.app, data.profA);
    const res = await agent
      .get(`/api/grades/export?sessionId=${data.session.id}&sort=-value&maxValue=9`)
      .buffer(true)
      .parse(asText)
      .expect(200);
    expect(res.headers['transfer-encoding']).toBe('chunked');
    expect(res.headers['content-length']).toBeUndefined();
    expect(res.headers['content-disposition']).toContain(`catalog-${data.session.code}.csv`);

    const lines = res.body.split('\r\n').filter(Boolean);
    expect(lines[0]).toBe(
      '﻿matricol,nume,prenume,grupa,cod_disciplina,disciplina,sesiune,nota,data_examen',
    );
    const rows = lines.slice(1).map((line) => line.split(','));
    expect(rows).toHaveLength(11); // 12 note la TW-3, fără nota de 10
    expect(rows.every((row) => row[4] === 'TW-3' && row[6] === data.session.code)).toBe(true);
    const values = rows.map((row) => Number(row[7]));
    expect(values).toEqual([...values].sort((a, b) => b - a));
  });

  it('nu acceptă cursor sau limit; disciplina altuia dă 404 JSON', async () => {
    const agent = await loginAs(ctx.app, data.profA);
    const res = await agent
      .get(`/api/grades/export?sessionId=${data.session.id}&limit=10`)
      .expect(400);
    expect(detailCodes(res)).toEqual(['limit:UNKNOWN_FIELD']);
    const foreign = await agent
      .get(`/api/grades/export?sessionId=${data.session.id}&disciplineId=${data.alg.id}`)
      .expect(404);
    expect(foreign.body.error.code).toBe('NOT_FOUND');
  });

  it('serviciul citește pe loturi cu keyset: toate notele, o singură dată, în ordinea listei', async () => {
    const queries = [];
    const service = createGradeQueryService({ models: ctx.db.models, exportBatchSize: 4 });
    const query = {
      sessionId: data.session.id,
      sort: { field: 'studentName', direction: 'ASC' },
    };
    const logging = ctx.db.sequelize.options.logging;
    ctx.db.sequelize.options.logging = (sql) => queries.push(sql);
    const exported = [];
    try {
      for await (const grade of service.iterate(admin, query)) exported.push(grade);
    } finally {
      ctx.db.sequelize.options.logging = logging;
    }

    const agent = await loginAs(ctx.app, admin);
    const listed = (await agent.get(`/api/grades?sessionId=${data.session.id}&limit=100`)).body
      .items;
    expect(ids(exported)).toEqual(ids(listed));
    // 15 note în loturi de 4: 4 interogări (4 + 4 + 4 + 3), fiecare cu LIMIT 4, fără OFFSET.
    expect(queries).toHaveLength(4);
    expect(queries.every((sql) => /LIMIT 4\b/.test(sql) && !/OFFSET/i.test(sql))).toBe(true);
  });
});

it('returnează opțiuni distincte de catalog și respectă vizibilitatea profesorului', async () => {
  const agent = await loginAs(ctx.app, data.profB);
  const scope = '/api/grades/filter-options?sessionId=' + data.session.id;
  const visible = await agent.get(scope).expect(200);
  expect(visible.body).toEqual({ groups: ['1051'], matricolPrefixes: ['IE101'] });
  await agent.get(scope + '&disciplineId=' + data.tw.id).expect(404);
  const empty = await agent
    .get('/api/grades/filter-options?sessionId=' + data.otherSession.id)
    .expect(200);
  expect(empty.body).toEqual({ groups: [], matricolPrefixes: [] });
});
