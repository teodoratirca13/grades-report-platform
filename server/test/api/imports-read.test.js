// Rutele de import în afară de upload: istoricul, un import (I7), anulare / retry, erorile pe rând
// (cursor), exportul în streaming și șablonul.
import { Readable } from 'node:stream';
import { QueryTypes } from 'sequelize';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { analyzeCsv } from '@catalog/shared/csv.js';
import { toSqlDate } from '../../src/db/sql-date.js';
import { TEST_PASSWORD, createFactories } from '../helpers/factories.js';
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

async function loggedIn(user) {
  const agent = request.agent(ctx.app);
  await agent
    .post('/api/auth/login')
    .send({ email: user.email, password: TEST_PASSWORD })
    .expect(200);
  return agent;
}

/** Mută created_at al unui import (Sequelize suprascrie createdAt la creare). */
async function setCreatedAt(imp, date) {
  await ctx.db.sequelize.query('UPDATE imports SET created_at = :at WHERE id = :id', {
    replacements: { at: toSqlDate(date), id: imp.id },
    type: QueryTypes.UPDATE,
  });
}

const ids = (res) => res.body.items.map((item) => item.id);

/** Parsează răspunsul binar (supertest nu bufferizează text/csv ca text implicit). */
const asText = (res, callback) => {
  res.setEncoding('utf8');
  let data = '';
  res.on('data', (chunk) => {
    data += chunk;
  });
  res.on('end', () => callback(null, data));
};

describe('GET /api/imports', () => {
  it('profesorul vede doar importurile lui, cu uploader și paginare offset', async () => {
    const prof = await make.professor({ name: 'Popescu Ana' });
    const other = await make.professor();
    const mine = [];
    for (let i = 0; i < 3; i += 1) mine.push(await make.import({ uploaderId: prof.id }));
    await make.import({ uploaderId: other.id });

    const res = await (await loggedIn(prof)).get('/api/imports').expect(200);

    expect(res.body).toMatchObject({ page: 1, pageSize: 20, total: 3 });
    expect(ids(res).sort()).toEqual(mine.map((imp) => imp.id).sort());
    expect(res.body.items[0]).toMatchObject({
      uploader: { id: prof.id, name: 'Popescu Ana' },
      canCancel: true,
    });
    expect(res.body.items[0]).not.toHaveProperty('storedPath');
  });

  it('profesorul nu poate vedea importurile altuia nici cu uploaderId', async () => {
    const prof = await make.professor();
    const other = await make.professor();
    await make.import({ uploaderId: other.id });
    const agent = await loggedIn(prof);
    const res = await agent.get(`/api/imports?uploaderId=${other.id}`).expect(200);
    expect(res.body).toMatchObject({ items: [], total: 0 });
    await make.import({ uploaderId: prof.id });
    const own = await agent.get(`/api/imports?uploaderId=${prof.id}`).expect(200);
    expect(own.body.total).toBe(1);
  });

  it('un uploaderId inexistent dă 404 (D17), pentru ambele roluri', async () => {
    for (const user of [await make.admin(), await make.professor()]) {
      const res = await (await loggedIn(user)).get('/api/imports?uploaderId=9999').expect(404);
      expect(res.body.error.code).toBe('NOT_FOUND');
    }
  });

  it('adminul vede tot și poate filtra după uploaderId', async () => {
    const admin = await make.admin();
    const a = await make.professor();
    const b = await make.professor();
    const impA = await make.import({ uploaderId: a.id });
    await make.import({ uploaderId: b.id });
    const agent = await loggedIn(admin);
    expect((await agent.get('/api/imports').expect(200)).body.total).toBe(2);
    const filtered = await agent.get(`/api/imports?uploaderId=${a.id}`).expect(200);
    expect(ids(filtered)).toEqual([impA.id]);
  });

  it('paginează stabil: fiecare import apare o singură dată', async () => {
    const prof = await make.professor();
    const created = [];
    for (let i = 0; i < 7; i += 1) created.push(await make.import({ uploaderId: prof.id }));
    // Același created_at pentru toate: ordinea trebuie să depindă de id (C18).
    for (const imp of created) await setCreatedAt(imp, new Date('2026-11-20T10:00:00Z'));
    const agent = await loggedIn(prof);
    const seen = [];
    for (let page = 1; page <= 3; page += 1) {
      const res = await agent.get(`/api/imports?page=${page}&pageSize=3`).expect(200);
      expect(res.body).toMatchObject({ page, pageSize: 3, total: 7 });
      seen.push(...ids(res));
    }
    expect(seen).toEqual(created.map((imp) => imp.id).reverse());
  });

  it('filtrează după status (listă)', async () => {
    const prof = await make.professor();
    const queued = await make.import({ uploaderId: prof.id, status: 'QUEUED' });
    const failed = await make.import({ uploaderId: prof.id, status: 'FAILED' });
    await make.import({ uploaderId: prof.id, status: 'COMPLETED' });
    const res = await (
      await loggedIn(prof)
    )
      .get('/api/imports?status=FAILED,QUEUED&sort=createdAt')
      .expect(200);
    expect(ids(res)).toEqual([queued.id, failed.id]);
  });

  it('filtrează după data creării, ca zi din România (from și to inclusiv)', async () => {
    const prof = await make.professor();
    const before = await make.import({ uploaderId: prof.id });
    const startOfDay = await make.import({ uploaderId: prof.id });
    const endOfDay = await make.import({ uploaderId: prof.id });
    const after = await make.import({ uploaderId: prof.id });
    // Ziua de 2027-01-25 în România = [2027-01-24T22:00Z, 2027-01-25T22:00Z).
    await setCreatedAt(before, new Date('2027-01-24T21:59:59.999Z'));
    await setCreatedAt(startOfDay, new Date('2027-01-24T22:00:00.000Z'));
    await setCreatedAt(endOfDay, new Date('2027-01-25T21:59:59.999Z'));
    await setCreatedAt(after, new Date('2027-01-25T22:00:00.000Z'));
    const agent = await loggedIn(prof);

    const day = await agent.get('/api/imports?from=2027-01-25&to=2027-01-25&sort=createdAt');
    expect(ids(day)).toEqual([startOfDay.id, endOfDay.id]);

    const instants = await agent
      .get('/api/imports')
      .query({
        from: '2027-01-24T22:00:00.000Z',
        to: '2027-01-25T22:00:00.000Z',
        sort: 'createdAt',
      })
      .expect(200);
    expect(ids(instants)).toEqual([startOfDay.id, endOfDay.id, after.id]);
  });

  it('sortează după invalidRows, cu id ca ultim criteriu', async () => {
    const prof = await make.professor();
    const a = await make.import({
      uploaderId: prof.id,
      status: 'COMPLETED',
      validRows: 90,
      invalidRows: 5,
    });
    const b = await make.import({
      uploaderId: prof.id,
      status: 'COMPLETED',
      validRows: 90,
      invalidRows: 1,
    });
    const c = await make.import({
      uploaderId: prof.id,
      status: 'COMPLETED',
      validRows: 90,
      invalidRows: 5,
    });
    const agent = await loggedIn(prof);
    expect(ids(await agent.get('/api/imports?sort=-invalidRows'))).toEqual([c.id, a.id, b.id]);
    expect(ids(await agent.get('/api/imports?sort=invalidRows'))).toEqual([b.id, a.id, c.id]);
  });

  it.each([
    ['status=GATA', 'status'],
    ['sort=uploader', 'sort'],
    ['pageSize=101', 'pageSize'],
    ['from=2027-02-30', 'from'],
    ['uploaderId=abc', 'uploaderId'],
    ['sesionId=1', 'sesionId'],
    ['from=2027-02-01&to=2027-01-01', 'to'],
  ])('dă 400 VALIDATION_ERROR pentru %s', async (query, field) => {
    const agent = await loggedIn(await make.professor());
    const res = await agent.get(`/api/imports?${query}`).expect(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
    expect(res.body.error.details.map((d) => d.field.split('.')[0])).toContain(field);
  });

  it('dă 401 fără autentificare', async () => {
    await request(ctx.app).get('/api/imports').expect(401);
  });
});

describe('GET /api/imports/:id (I7)', () => {
  it('întoarce importul proprietarului, cu progresul calculat', async () => {
    const prof = await make.professor();
    const imp = await make.import({
      uploaderId: prof.id,
      status: 'VALIDATING',
      totalRows: 200,
      processedRows: 50,
    });
    const res = await (await loggedIn(prof)).get(`/api/imports/${imp.id}`).expect(200);
    expect(res.body).toMatchObject({
      id: imp.id,
      status: 'VALIDATING',
      progress: { phase: 'VALIDATING', done: 50, total: 200 },
      canCancel: true,
    });
    expect(res.body).not.toHaveProperty('duplicate');
    expect(res.body).not.toHaveProperty('workerId');
  });

  it('profesorul B primește 404 pe importul profesorului A (nu 403)', async () => {
    const a = await make.professor();
    const b = await make.professor();
    const imp = await make.import({ uploaderId: a.id });
    const res = await (await loggedIn(b)).get(`/api/imports/${imp.id}`).expect(404);
    expect(res.body.error.code).toBe('NOT_FOUND');
    // Același răspuns ca pentru un import inexistent: nu dezvăluim că există.
    const missing = await (await loggedIn(b)).get('/api/imports/999999').expect(404);
    expect(missing.body).toEqual(res.body);
  });

  it('adminul vede orice import', async () => {
    const imp = await make.import();
    await (await loggedIn(await make.admin())).get(`/api/imports/${imp.id}`).expect(200);
  });

  it('dă 400 pentru un id invalid', async () => {
    const agent = await loggedIn(await make.professor());
    await agent.get('/api/imports/abc').expect(400);
    await agent.get('/api/imports/0').expect(400);
  });
});

describe('POST /api/imports/:id/cancel', () => {
  it('anulează un import QUEUED și întoarce importul', async () => {
    const prof = await make.professor();
    const imp = await make.import({ uploaderId: prof.id });
    const res = await (await loggedIn(prof)).post(`/api/imports/${imp.id}/cancel`).expect(200);
    expect(res.body).toMatchObject({
      id: imp.id,
      status: 'CANCELLED',
      canCancel: false,
      finishedAt: expect.any(String),
    });
    expect(await ctx.db.models.Notification.count({ where: { importId: imp.id } })).toBe(1);
  });

  it('anulează și în VALIDATING; a doua anulare întoarce 200, idempotent', async () => {
    const prof = await make.professor();
    const imp = await make.import({ uploaderId: prof.id, status: 'VALIDATING' });
    const agent = await loggedIn(prof);
    await agent.post(`/api/imports/${imp.id}/cancel`).expect(200);
    const again = await agent.post(`/api/imports/${imp.id}/cancel`).expect(200);
    expect(again.body.status).toBe('CANCELLED');
    expect(await ctx.db.models.Notification.count({ where: { importId: imp.id } })).toBe(1);
  });

  it.each(['APPLYING', 'COMPLETED', 'FAILED'])(
    'dă 409 INVALID_TRANSITION în %s, fără să schimbe importul',
    async (status) => {
      const prof = await make.professor();
      const imp = await make.import({ uploaderId: prof.id, status });
      const res = await (await loggedIn(prof)).post(`/api/imports/${imp.id}/cancel`).expect(409);
      expect(res.body.error.code).toBe('INVALID_TRANSITION');
      expect((await imp.reload()).status).toBe(status);
    },
  );

  it('dă 404 pentru importul altui profesor; adminul poate anula', async () => {
    const owner = await make.professor();
    const imp = await make.import({ uploaderId: owner.id });
    await (
      await loggedIn(await make.professor())
    )
      .post(`/api/imports/${imp.id}/cancel`)
      .expect(404);
    expect((await imp.reload()).status).toBe('QUEUED');
    await (await loggedIn(await make.admin())).post(`/api/imports/${imp.id}/cancel`).expect(200);
  });

  it('dă 400 pentru câmpuri în corp', async () => {
    const prof = await make.professor();
    const imp = await make.import({ uploaderId: prof.id });
    const res = await (
      await loggedIn(prof)
    )
      .post(`/api/imports/${imp.id}/cancel`)
      .send({ force: true })
      .expect(400);
    expect(res.body.error.details[0]).toMatchObject({ field: 'force', code: 'UNKNOWN_FIELD' });
  });
});

describe('POST /api/imports/:id/retry', () => {
  it('repune în coadă un import FAILED cu MAX_ATTEMPTS_EXCEEDED (D7)', async () => {
    const prof = await make.professor();
    const imp = await make.import({ uploaderId: prof.id, status: 'FAILED' });
    await make.rowError({ importId: imp.id });
    const res = await (await loggedIn(prof)).post(`/api/imports/${imp.id}/retry`).expect(200);
    expect(res.body).toMatchObject({
      status: 'QUEUED',
      runNumber: 2,
      attempts: 0,
      failureCode: null,
      errorCount: 0,
      canRetry: false,
      canCancel: true,
    });
    expect(await ctx.db.models.RowError.count({ where: { importId: imp.id } })).toBe(0);
  });

  it('dă 409 NOT_RETRYABLE pentru un eșec definitiv', async () => {
    const prof = await make.professor();
    const imp = await make.import({
      uploaderId: prof.id,
      status: 'FAILED',
      failureCode: 'VALIDATION_THRESHOLD_EXCEEDED',
    });
    const res = await (await loggedIn(prof)).post(`/api/imports/${imp.id}/retry`).expect(409);
    expect(res.body.error.code).toBe('NOT_RETRYABLE');
  });

  it('dă 409 INVALID_TRANSITION dacă importul nu e FAILED', async () => {
    const prof = await make.professor();
    const imp = await make.import({ uploaderId: prof.id, status: 'COMPLETED' });
    const res = await (await loggedIn(prof)).post(`/api/imports/${imp.id}/retry`).expect(409);
    expect(res.body.error.code).toBe('INVALID_TRANSITION');
  });

  it('dă 404 pentru importul altui profesor', async () => {
    const imp = await make.import({ status: 'FAILED' });
    await (await loggedIn(await make.professor())).post(`/api/imports/${imp.id}/retry`).expect(404);
    expect((await imp.reload()).status).toBe('FAILED');
  });
});

describe('GET /api/imports/:id/errors', () => {
  async function importWithErrors(prof) {
    const imp = await make.import({ uploaderId: prof.id, status: 'VALIDATING' });
    const errors = [];
    // Inserate în altă ordine decât cea de sortare; rândul 5 are 3 erori (rowNumber repetat).
    for (const [rowNumber, columnName, code] of [
      [9, 'nota', 'OUT_OF_RANGE'],
      [5, '', 'DUPLICATE_IN_FILE'],
      [5, 'matricol', 'INVALID_FORMAT'],
      [5, 'nota', 'REQUIRED'],
      [2, 'data_examen', 'DATE_IN_FUTURE'],
      [12, '', 'WRONG_COLUMN_COUNT'],
      [3, 'nota', 'OUT_OF_RANGE'],
    ]) {
      errors.push(
        await make.rowError({ importId: imp.id, rowNumber, columnName, code, rawValue: 'x' }),
      );
    }
    return { imp, errors };
  }

  it('întoarce erorile sortate după rowNumber, apoi id, cu column null pe tot rândul', async () => {
    const prof = await make.professor();
    const { imp } = await importWithErrors(prof);
    const res = await (await loggedIn(prof)).get(`/api/imports/${imp.id}/errors`).expect(200);
    expect(res.body.nextCursor).toBeNull();
    expect(res.body.items.map((e) => [e.rowNumber, e.column])).toEqual([
      [2, 'data_examen'],
      [3, 'nota'],
      [5, null],
      [5, 'matricol'],
      [5, 'nota'],
      [9, 'nota'],
      [12, null],
    ]);
    expect(Object.keys(res.body.items[0]).sort()).toEqual(
      ['id', 'rowNumber', 'column', 'code', 'message', 'rawValue', 'phase'].sort(),
    );
  });

  it('parcurge toate paginile fără erori lipsă sau dublate, și la granița unui rând repetat', async () => {
    const prof = await make.professor();
    const { imp, errors } = await importWithErrors(prof);
    const agent = await loggedIn(prof);
    const seen = [];
    let cursor;
    let pages = 0;
    do {
      const res = await agent
        .get(`/api/imports/${imp.id}/errors`)
        .query({ limit: 2, ...(cursor ? { cursor } : {}) })
        .expect(200);
      expect(res.body.items.length).toBeLessThanOrEqual(2);
      seen.push(...res.body.items.map((e) => e.id));
      cursor = res.body.nextCursor;
      pages += 1;
    } while (cursor);
    expect(pages).toBe(4);
    expect(seen).toHaveLength(errors.length);
    expect(new Set(seen).size).toBe(errors.length);
  });

  it('filtrează după code și column (liste)', async () => {
    const prof = await make.professor();
    const { imp } = await importWithErrors(prof);
    const agent = await loggedIn(prof);
    const byCode = await agent
      .get(`/api/imports/${imp.id}/errors?code=OUT_OF_RANGE,REQUIRED`)
      .expect(200);
    expect(byCode.body.items.map((e) => e.rowNumber)).toEqual([3, 5, 9]);
    const byColumn = await agent.get(`/api/imports/${imp.id}/errors?column=nota`).expect(200);
    expect(byColumn.body.items.every((e) => e.column === 'nota')).toBe(true);
    expect(byColumn.body.items).toHaveLength(3);
  });

  it('dă 400 pentru un cursor modificat sau folosit cu alte filtre / alt import', async () => {
    const prof = await make.professor();
    const { imp } = await importWithErrors(prof);
    const { imp: other } = await importWithErrors(prof);
    const agent = await loggedIn(prof);
    const first = await agent.get(`/api/imports/${imp.id}/errors?limit=2`).expect(200);
    const { nextCursor } = first.body;

    const tampered = Buffer.from(
      JSON.stringify({ ...JSON.parse(Buffer.from(nextCursor, 'base64url')), f: 'altceva' }),
    ).toString('base64url');
    for (const url of [
      `/api/imports/${imp.id}/errors?limit=2&cursor=${tampered}`,
      `/api/imports/${imp.id}/errors?limit=2&cursor=abc$`,
      `/api/imports/${imp.id}/errors?limit=2&code=REQUIRED&cursor=${nextCursor}`,
      `/api/imports/${other.id}/errors?limit=2&cursor=${nextCursor}`,
    ]) {
      const res = await agent.get(url).expect(400);
      expect(res.body.error.details).toEqual([
        expect.objectContaining({ field: 'cursor', code: 'INVALID_CURSOR' }),
      ]);
    }
    // Aceeași cerere cu alt `limit` e aceeași interogare: cursorul rămâne valabil.
    await agent.get(`/api/imports/${imp.id}/errors?limit=3&cursor=${nextCursor}`).expect(200);
  });

  it('dă 400 pentru coduri sau coloane necunoscute și limit > 100', async () => {
    const prof = await make.professor();
    const imp = await make.import({ uploaderId: prof.id });
    const agent = await loggedIn(prof);
    await agent.get(`/api/imports/${imp.id}/errors?code=ALTA`).expect(400);
    await agent.get(`/api/imports/${imp.id}/errors?column=observatii`).expect(400);
    await agent.get(`/api/imports/${imp.id}/errors?limit=101`).expect(400);
  });

  it('dă 404 pentru erorile importului altui profesor', async () => {
    const { imp } = await importWithErrors(await make.professor());
    const agent = await loggedIn(await make.professor());
    await agent.get(`/api/imports/${imp.id}/errors`).expect(404);
    await agent.get(`/api/imports/${imp.id}/errors/export`).expect(404);
  });
});

describe('GET /api/imports/:id/errors/export', () => {
  it('trimite CSV cu BOM, antet, column gol pe tot rândul și protecție la formule', async () => {
    const prof = await make.professor();
    const imp = await make.import({ uploaderId: prof.id, status: 'VALIDATING' });
    await make.rowError({
      importId: imp.id,
      rowNumber: 3,
      columnName: 'nota',
      code: 'INVALID_FORMAT',
      message: 'Nota trebuie să fie un număr întreg, ex. „9”.',
      rawValue: '=1+1',
    });
    await make.rowError({ importId: imp.id, rowNumber: 2, rawValue: null });

    const res = await (
      await loggedIn(prof)
    )
      .get(`/api/imports/${imp.id}/errors/export`)
      .buffer(true)
      .parse(asText)
      .expect(200);

    expect(res.headers['content-type']).toBe('text/csv; charset=utf-8');
    expect(res.headers['content-disposition']).toContain(`import-${imp.id}-erori.csv`);
    expect(res.headers['transfer-encoding']).toBe('chunked');
    expect(res.body.startsWith('﻿')).toBe(true);
    expect(res.body.slice(1).split('\r\n')).toEqual([
      'rand,coloana,cod_eroare,mesaj,valoare,faza',
      '2,,DUPLICATE_IN_FILE,Rândul se repetă în fișier.,,VALIDATION',
      `3,nota,INVALID_FORMAT,"Nota trebuie să fie un număr întreg, ex. „9”.",'=1+1,VALIDATION`,
      '',
    ]);
  });

  it('exportă toate erorile, în loturi, în ordine, cu filtrele aplicate', async () => {
    const big = await createTestApp();
    try {
      // Lot mic, ca exportul să treacă prin mai multe loturi chiar cu puține erori.
      const { createImportQueryService } =
        await import('../../src/services/import-query-service.js');
      const service = createImportQueryService({ models: big.db.models, exportBatchSize: 7 });
      const bigMake = createFactories(big.db);
      const imp = await bigMake.import({ status: 'VALIDATING' });
      const rows = Array.from({ length: 30 }, (_, i) => ({
        importId: imp.id,
        rowNumber: 100 - i,
        columnName: i % 3 === 0 ? 'nota' : '',
        code: i % 3 === 0 ? 'OUT_OF_RANGE' : 'DUPLICATE_IN_FILE',
        message: 'm',
        phase: 'VALIDATION',
      }));
      await big.db.models.RowError.bulkCreate(rows);

      const all = [];
      for await (const error of service.iterateErrors(imp.id, {})) all.push(error.rowNumber);
      expect(all).toEqual(rows.map((r) => r.rowNumber).sort((a, b) => a - b));

      const filtered = [];
      for await (const error of service.iterateErrors(imp.id, { column: ['nota'] })) {
        filtered.push(error);
      }
      expect(filtered).toHaveLength(10);
      expect(filtered.every((e) => e.column === 'nota')).toBe(true);
    } finally {
      await big.db.destroy();
    }
  });

  it('exportul prin HTTP conține toate cele 2.500 de erori, filtrate după cod', async () => {
    const prof = await make.professor();
    const imp = await make.import({ uploaderId: prof.id, status: 'VALIDATING', totalRows: 5000 });
    await ctx.db.models.RowError.bulkCreate(
      Array.from({ length: 2500 }, (_, i) => ({
        importId: imp.id,
        rowNumber: i + 2,
        columnName: 'nota',
        code: i % 2 ? 'OUT_OF_RANGE' : 'REQUIRED',
        message: 'm',
        phase: 'VALIDATION',
      })),
    );
    const res = await (
      await loggedIn(prof)
    )
      .get(`/api/imports/${imp.id}/errors/export?code=REQUIRED`)
      .buffer(true)
      .parse(asText)
      .expect(200);
    const lines = res.body.trimEnd().split('\r\n');
    expect(lines).toHaveLength(1 + 1250);
    expect(lines.slice(1).every((line) => line.includes(',REQUIRED,'))).toBe(true);
  });

  it('dă 400 pentru parametri de paginare (exportul nu are cursor)', async () => {
    const prof = await make.professor();
    const imp = await make.import({ uploaderId: prof.id });
    await (await loggedIn(prof)).get(`/api/imports/${imp.id}/errors/export?limit=5`).expect(400);
  });
});

describe('GET /api/imports/template', () => {
  it('descarcă un CSV cu antetul și două rânduri, acceptat de verificările de upload', async () => {
    const prof = await make.professor();
    const res = await (
      await loggedIn(prof)
    )
      .get('/api/imports/template')
      .buffer(true)
      .parse(asText)
      .expect(200);
    expect(res.headers['content-type']).toBe('text/csv; charset=utf-8');
    expect(res.headers['content-disposition']).toContain('sablon-import-note.csv');
    expect(res.body.slice(1).split('\r\n')[0]).toBe(
      'matricol,cod_disciplina,sesiune,nota,data_examen',
    );
    const analysis = await analyzeCsv(Readable.from([Buffer.from(res.body)]));
    expect(analysis).toMatchObject({ error: null, totalRows: 2, delimiter: ',' });
  });

  it('nu e tratat ca /:id și cere autentificare', async () => {
    await request(ctx.app).get('/api/imports/template').expect(401);
  });
});
