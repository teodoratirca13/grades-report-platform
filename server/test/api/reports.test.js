// Rapoartele R1–R3 și exporturile lor: calculele în SQL (C10), vizibilitatea pe profesor (404 pe
// disciplina altuia) și testul de control F3 (valorile coincid cu un calcul SQL scris separat).
import { QueryTypes } from 'sequelize';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createRandom } from '../../../scripts/lib/random.js';
import { detailCodes, loginAs } from '../helpers/agents.js';
import { createFactories } from '../helpers/factories.js';
import { insertGrades } from '../helpers/grade-data.js';
import { createTestApp } from '../helpers/test-app.js';

let ctx;
let make;
let admin;
let data;

/** Parsează răspunsul binar (supertest nu bufferizează text/csv ca text implicit). */
const asText = (res, callback) => {
  res.setEncoding('utf8');
  let text = '';
  res.on('data', (chunk) => {
    text += chunk;
  });
  res.on('end', () => callback(null, text));
};

/**
 * Sesiunea 2025-2026-IARNA, cu:
 * - TW-3 (profA, an 1, sem 1): note 4, 7, 8 (grupa 1051) și 10 (grupa 1052);
 * - BD-2 (profA, an 2, sem 2): nota 5;
 * - ALG-1 (profB, an 1, sem 1): note 3, 3;
 * - POO-1 (profB): fără note în sesiune (dar cu o notă în altă sesiune).
 */
async function seedReportData() {
  const profA = await make.professor({ name: 'Popescu Ana' });
  const profB = await make.professor({ name: 'Ionescu Dan' });
  const session = await make.session({ academicYear: '2025-2026' });
  const otherSession = await make.session({ academicYear: '2024-2025' });
  const tw = await make.discipline({ code: 'TW-3', name: 'Tehnologii web', professorId: profA.id });
  const bd = await make.discipline({
    code: 'BD-2',
    name: 'Baze de date',
    professorId: profA.id,
    studyYear: 2,
    semester: 2,
  });
  const alg = await make.discipline({ code: 'ALG-1', name: 'Algebră', professorId: profB.id });
  const poo = await make.discipline({ code: 'POO-1', professorId: profB.id });
  const s = [];
  for (const groupCode of ['1051', '1051', '1051', '1052'])
    s.push(await make.student({ groupCode }));

  await insertGrades(ctx.db, make, [
    { student: s[0], discipline: tw, session, value: 4 },
    { student: s[1], discipline: tw, session, value: 7 },
    { student: s[2], discipline: tw, session, value: 8 },
    { student: s[3], discipline: tw, session, value: 10 },
    { student: s[0], discipline: bd, session, value: 5 },
    { student: s[0], discipline: alg, session, value: 3 },
    { student: s[1], discipline: alg, session, value: 3 },
    { student: s[0], discipline: poo, session: otherSession, value: 9 },
  ]);
  return { profA, profB, session, otherSession, tw, bd, alg, poo };
}

beforeEach(async () => {
  ctx = await createTestApp();
  make = createFactories(ctx.db);
  admin = await make.admin();
  data = await seedReportData();
});

afterEach(async () => {
  await ctx.db.destroy();
});

const codes = (res) => res.body.items.map((item) => item.discipline.code);

describe('GET /api/reports/disciplines (R1)', () => {
  it('agregă în SQL: medie cu 2 zecimale, min, max, rată de promovare cu 4 zecimale', async () => {
    const agent = await loginAs(ctx.app, admin);
    const res = await agent
      .get(`/api/reports/disciplines?sessionId=${data.session.id}`)
      .expect(200);

    // Sortat după cod; POO-1 lipsește (nicio notă în sesiune).
    expect(res.body.items).toEqual([
      {
        discipline: { id: data.alg.id, code: 'ALG-1', name: 'Algebră' },
        gradeCount: 2,
        average: 3,
        min: 3,
        max: 3,
        passRate: 0,
      },
      {
        discipline: { id: data.bd.id, code: 'BD-2', name: 'Baze de date' },
        gradeCount: 1,
        average: 5,
        min: 5,
        max: 5,
        passRate: 1, // 5 e notă de trecere
      },
      {
        discipline: { id: data.tw.id, code: 'TW-3', name: 'Tehnologii web' },
        gradeCount: 4,
        average: 7.25,
        min: 4,
        max: 10,
        passRate: 0.75,
      },
    ]);
  });

  it('rotunjește media la 2 zecimale și rata la 4 (C10)', async () => {
    const session = await make.session();
    const discipline = await make.discipline();
    const grades = [];
    for (const value of [7, 7, 8, 4, 4, 9]) {
      grades.push({ student: await make.student(), discipline, session, value });
    }
    await insertGrades(ctx.db, make, grades);
    const agent = await loginAs(ctx.app, admin);
    const res = await agent.get(`/api/reports/disciplines?sessionId=${session.id}`).expect(200);
    // 39 / 6 = 6.5; 4 promovați din 6 = 0.666666… → 0.6667
    expect(res.body.items[0]).toMatchObject({ average: 6.5, passRate: 0.6667 });

    await insertGrades(ctx.db, make, [
      { student: await make.student(), discipline, session, value: 8 },
    ]);
    const again = await agent.get(`/api/reports/disciplines?sessionId=${session.id}`).expect(200);
    // 47 / 7 = 6.714285… → 6.71; 5 / 7 = 0.714285… → 0.7143
    expect(again.body.items[0]).toMatchObject({ average: 6.71, passRate: 0.7143 });
  });

  it('filtrează după an și semestru', async () => {
    const agent = await loginAs(ctx.app, admin);
    const base = `/api/reports/disciplines?sessionId=${data.session.id}`;
    expect(codes(await agent.get(`${base}&studyYear=2`).expect(200))).toEqual(['BD-2']);
    expect(codes(await agent.get(`${base}&semester=1`).expect(200))).toEqual(['ALG-1', 'TW-3']);
    expect(codes(await agent.get(`${base}&studyYear=3`).expect(200))).toEqual([]);
  });

  it('profesorul primește doar disciplinele lui', async () => {
    const agent = await loginAs(ctx.app, data.profA);
    const res = await agent.get(`/api/reports/disciplines?sessionId=${data.session.id}`);
    expect(codes(res)).toEqual(['BD-2', 'TW-3']);
  });

  it('sessionId e obligatoriu (D11); o sesiune inexistentă dă 404', async () => {
    const agent = await loginAs(ctx.app, admin);
    expect(detailCodes(await agent.get('/api/reports/disciplines').expect(400))).toEqual([
      'sessionId:REQUIRED',
    ]);
    await agent.get('/api/reports/disciplines?sessionId=9999').expect(404);
    const unknown = await agent
      .get(`/api/reports/disciplines?sessionId=${data.session.id}&sesionId=1`)
      .expect(400);
    expect(detailCodes(unknown)).toEqual(['sesionId:UNKNOWN_FIELD']);
  });

  it('fără autentificare: 401', async () => {
    await request(ctx.app).get(`/api/reports/disciplines?sessionId=${data.session.id}`).expect(401);
  });
});

describe('GET /api/reports/distribution (R2)', () => {
  it('întoarce mereu 10 elemente, cu count 0 unde lipsesc', async () => {
    const agent = await loginAs(ctx.app, admin);
    const res = await agent
      .get(`/api/reports/distribution?sessionId=${data.session.id}&disciplineId=${data.tw.id}`)
      .expect(200);
    expect(res.body.items).toEqual(
      [1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((value) => ({
        value,
        count: [4, 7, 8, 10].includes(value) ? 1 : 0,
      })),
    );
  });

  it('o disciplină fără note în sesiune dă 10 zerouri', async () => {
    const agent = await loginAs(ctx.app, admin);
    const res = await agent
      .get(`/api/reports/distribution?sessionId=${data.session.id}&disciplineId=${data.poo.id}`)
      .expect(200);
    expect(res.body.items.map((item) => item.count)).toEqual(Array(10).fill(0));
  });

  it('profesorul: 404 pe disciplina altuia (I7); ambele id-uri sunt obligatorii', async () => {
    const agent = await loginAs(ctx.app, data.profA);
    const foreign = await agent
      .get(`/api/reports/distribution?sessionId=${data.session.id}&disciplineId=${data.alg.id}`)
      .expect(404);
    expect(foreign.body.error.code).toBe('NOT_FOUND');
    await agent
      .get(`/api/reports/distribution?sessionId=${data.session.id}&disciplineId=${data.tw.id}`)
      .expect(200);
    expect(
      detailCodes(await agent.get(`/api/reports/distribution?sessionId=${data.session.id}`)),
    ).toEqual(['disciplineId:REQUIRED']);
  });
});

describe('GET /api/reports/groups (R3)', () => {
  it('media și rata de promovare pe grupă, sortate după grupă', async () => {
    const agent = await loginAs(ctx.app, data.profA);
    const res = await agent
      .get(`/api/reports/groups?sessionId=${data.session.id}&disciplineId=${data.tw.id}`)
      .expect(200);
    expect(res.body.items).toEqual([
      // 4, 7, 8 → 6.33; 2 din 3 → 0.6667
      { groupCode: '1051', gradeCount: 3, average: 6.33, passRate: 0.6667 },
      { groupCode: '1052', gradeCount: 1, average: 10, passRate: 1 },
    ]);
  });

  it('profesorul: 404 pe disciplina altuia', async () => {
    const agent = await loginAs(ctx.app, data.profB);
    await agent
      .get(`/api/reports/groups?sessionId=${data.session.id}&disciplineId=${data.tw.id}`)
      .expect(404);
  });
});

describe('GET /api/reports/:type/export', () => {
  it('R1 în CSV: BOM, virgulă, aceleași valori ca raportul', async () => {
    const agent = await loginAs(ctx.app, admin);
    const res = await agent
      .get(`/api/reports/disciplines/export?sessionId=${data.session.id}`)
      .buffer(true)
      .parse(asText)
      .expect(200);
    expect(res.headers['content-type']).toBe('text/csv; charset=utf-8');
    expect(res.headers['content-disposition']).toContain(
      `raport-discipline-${data.session.code}.csv`,
    );
    expect(res.body.split('\r\n')).toEqual([
      '﻿cod_disciplina,disciplina,numar_note,media,nota_minima,nota_maxima,rata_promovare',
      'ALG-1,Algebră,2,3,3,3,0',
      'BD-2,Baze de date,1,5,5,5,1',
      'TW-3,Tehnologii web,4,7.25,4,10,0.75',
      '',
    ]);
  });

  it('R2 și R3 în CSV, cu aceleași reguli de acces', async () => {
    const agent = await loginAs(ctx.app, data.profA);
    const query = `sessionId=${data.session.id}&disciplineId=${data.tw.id}`;
    const distribution = await agent
      .get(`/api/reports/distribution/export?${query}`)
      .buffer(true)
      .parse(asText)
      .expect(200);
    const lines = distribution.body.split('\r\n');
    expect(lines[0]).toBe('﻿nota,numar_note');
    expect(lines.slice(1, 11)).toEqual([
      '1,0',
      '2,0',
      '3,0',
      '4,1',
      '5,0',
      '6,0',
      '7,1',
      '8,1',
      '9,0',
      '10,1',
    ]);
    expect(distribution.headers['content-disposition']).toContain(
      `raport-distributie-${data.session.code}-TW-3.csv`,
    );

    const groups = await agent
      .get(`/api/reports/groups/export?${query}`)
      .buffer(true)
      .parse(asText)
      .expect(200);
    expect(groups.body.split('\r\n').slice(0, 3)).toEqual([
      '﻿grupa,numar_note,media,rata_promovare',
      '1051,3,6.33,0.6667',
      '1052,1,10,1',
    ]);

    // Disciplina altuia: 404 în formatul JSON comun, nu un CSV gol.
    const foreign = await agent
      .get(`/api/reports/groups/export?sessionId=${data.session.id}&disciplineId=${data.alg.id}`)
      .expect(404);
    expect(foreign.body.error.code).toBe('NOT_FOUND');
  });

  it('un tip de raport necunoscut sau un query greșit pentru tipul cerut dă 400', async () => {
    const agent = await loginAs(ctx.app, admin);
    expect(
      detailCodes(await agent.get(`/api/reports/medii/export?sessionId=${data.session.id}`)),
    ).toEqual(['type:INVALID_VALUE']);
    expect(
      detailCodes(await agent.get(`/api/reports/groups/export?sessionId=${data.session.id}`)),
    ).toEqual(['disciplineId:REQUIRED']);
    expect(
      detailCodes(
        await agent.get(
          `/api/reports/disciplines/export?sessionId=${data.session.id}&disciplineId=1`,
        ),
      ),
    ).toEqual(['disciplineId:UNKNOWN_FIELD']);
  });
});

describe('testul de control (F3): R1–R3 coincid cu un calcul SQL scris separat', () => {
  it('pe 600 de note aleatoare, în 2 sesiuni și 5 discipline', async () => {
    const random = createRandom(7);
    const sessions = [await make.session(), await make.session()];
    const disciplines = [];
    for (let i = 0; i < 5; i += 1) disciplines.push(await make.discipline());
    const students = [];
    for (let i = 0; i < 60; i += 1) {
      students.push(await make.student({ groupCode: String(1050 + (i % 4)) }));
    }
    const grades = [];
    for (const session of sessions) {
      for (const discipline of disciplines) {
        for (const student of students) {
          if (random.next() < 0.5) {
            grades.push({ student, discipline, session, value: random.int(1, 10) });
          }
        }
      }
    }
    await insertGrades(ctx.db, make, grades);

    // Calculul de control: SUM / COUNT și CASE, nu AVG; rotunjirea în JS.
    const control = await ctx.db.sequelize.query(
      `SELECT discipline_id AS disciplineId, s.group_code AS groupCode, value,
              COUNT(*) AS n, SUM(value) AS total,
              SUM(CASE WHEN value >= 5 THEN 1 ELSE 0 END) AS passed
         FROM grades JOIN students s ON s.id = grades.student_id
        WHERE session_id = :sessionId
        GROUP BY discipline_id, s.group_code, value`,
      { type: QueryTypes.SELECT, replacements: { sessionId: sessions[0].id } },
    );
    const round = (value, digits) => Number(value.toFixed(digits));
    const summarize = (rows) => {
      const n = rows.reduce((sum, row) => sum + row.n, 0);
      const total = rows.reduce((sum, row) => sum + row.total, 0);
      const passed = rows.reduce((sum, row) => sum + row.passed, 0);
      return { gradeCount: n, average: round(total / n, 2), passRate: round(passed / n, 4) };
    };

    const agent = await loginAs(ctx.app, admin);
    const sessionId = sessions[0].id;
    const r1 = await agent.get(`/api/reports/disciplines?sessionId=${sessionId}`).expect(200);
    expect(r1.body.items).toHaveLength(disciplines.length);
    for (const item of r1.body.items) {
      const rows = control.filter((row) => row.disciplineId === item.discipline.id);
      expect(item).toMatchObject({
        ...summarize(rows),
        min: Math.min(...rows.map((row) => row.value)),
        max: Math.max(...rows.map((row) => row.value)),
      });
    }

    const discipline = disciplines[2];
    const query = `sessionId=${sessionId}&disciplineId=${discipline.id}`;
    const r2 = await agent.get(`/api/reports/distribution?${query}`).expect(200);
    for (const { value, count } of r2.body.items) {
      const expected = control
        .filter((row) => row.disciplineId === discipline.id && row.value === value)
        .reduce((sum, row) => sum + row.n, 0);
      expect(count, `nota ${value}`).toBe(expected);
    }

    const r3 = await agent.get(`/api/reports/groups?${query}`).expect(200);
    expect(r3.body.items.map((item) => item.groupCode)).toEqual(['1050', '1051', '1052', '1053']);
    for (const item of r3.body.items) {
      const rows = control.filter(
        (row) => row.disciplineId === discipline.id && row.groupCode === item.groupCode,
      );
      expect(item).toEqual({ groupCode: item.groupCode, ...summarize(rows) });
    }
  });
});
