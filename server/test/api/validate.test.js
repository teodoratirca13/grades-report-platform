import express from 'express';
import request from 'supertest';
import { z } from 'zod';
import { describe, expect, it } from 'vitest';
import { createErrorHandler } from '../../src/api/middleware/error-handler.js';
import { validate } from '../../src/api/middleware/validate.js';
import {
  cursorPagination,
  csvList,
  idParams,
  isoDate,
  sortQuery,
} from '../../src/api/schemas/common.js';
import { silentLogger } from '../../src/logger.js';

/** Aplicație mică: ruta întoarce ce a pus validate() în req.validated. */
function appWith(path, method, schemas) {
  const app = express();
  app.use(express.json());
  app[method](path, validate(schemas), (req, res) => res.json(req.validated));
  app.use(createErrorHandler({ logger: silentLogger }));
  return app;
}

const gradesQuery = z.object({
  sessionId: z
    .string()
    .regex(/^[1-9][0-9]*$/)
    .transform(Number),
  sort: sortQuery(['studentName', 'value'], 'studentName'),
  ...cursorPagination,
});

const loginBody = z.object({
  email: z.email({ error: 'Emailul nu este valid.' }),
  password: z.string().min(8),
});

describe('validate()', () => {
  it('pune valorile convertite și valorile implicite în req.validated', async () => {
    const app = appWith('/grades', 'get', { query: gradesQuery });
    const res = await request(app).get('/grades?sessionId=3').expect(200);
    expect(res.body).toEqual({
      query: { sessionId: 3, sort: { field: 'studentName', direction: 'ASC' }, limit: 50 },
    });
  });

  it('respinge un parametru de query necunoscut (ex. sesionId)', async () => {
    const app = appWith('/grades', 'get', { query: gradesQuery });
    const res = await request(app).get('/grades?sessionId=3&sesionId=3').expect(400);
    expect(res.body).toEqual({
      error: {
        code: 'VALIDATION_ERROR',
        message: 'Datele trimise nu sunt valide.',
        details: [{ field: 'sesionId', code: 'UNKNOWN_FIELD', message: 'Parametru necunoscut.' }],
      },
    });
  });

  it('face strictă automat o schemă-obiect scrisă fără .strict()', async () => {
    const app = appWith('/x', 'post', { body: z.object({ a: z.string() }) });
    const res = await request(app).post('/x').send({ a: 'ok', b: 1 }).expect(400);
    expect(res.body.error.details).toEqual([
      { field: 'b', code: 'UNKNOWN_FIELD', message: 'Parametru necunoscut.' },
    ]);
  });

  it('marchează câmpurile lipsă cu REQUIRED, ca în exemplul din Contracte', async () => {
    const app = appWith('/login', 'post', { body: loginBody });
    const res = await request(app).post('/login').send({ password: 'parola-lunga' }).expect(400);
    expect(res.body.error.details).toEqual([
      { field: 'email', code: 'REQUIRED', message: 'Câmpul este obligatoriu.' },
    ]);
  });

  it('tratează o cerere fără corp ca un obiect gol', async () => {
    const app = appWith('/login', 'post', { body: loginBody });
    const res = await request(app).post('/login').expect(400);
    expect(res.body.error.details.map((d) => [d.field, d.code])).toEqual([
      ['email', 'REQUIRED'],
      ['password', 'REQUIRED'],
    ]);
  });

  it('folosește mesajele scrise în schemă, iar pe celelalte le dă în română', async () => {
    const app = appWith('/login', 'post', { body: loginBody });
    const res = await request(app)
      .post('/login')
      .send({ email: 'nu-e-email', password: 'scurt' })
      .expect(400);
    const [email, password] = res.body.error.details;
    expect(email).toEqual({
      field: 'email',
      code: 'INVALID_FORMAT',
      message: 'Emailul nu este valid.',
    });
    expect(password).toMatchObject({ field: 'password', code: 'TOO_SMALL' });
    expect(password.message).not.toMatch(/Too small/);
  });

  it('raportează INVALID_TYPE pentru un tip greșit și un corp care nu e obiect', async () => {
    const app = appWith('/login', 'post', { body: loginBody });
    const wrongType = await request(app)
      .post('/login')
      .send({ email: 'a@b.ro', password: 12345678 });
    expect(wrongType.body.error.details).toEqual([
      expect.objectContaining({ field: 'password', code: 'INVALID_TYPE' }),
    ]);
    const array = await request(app).post('/login').send([1, 2]).expect(400);
    expect(array.body.error.details).toEqual([
      expect.objectContaining({ field: 'body', code: 'INVALID_TYPE' }),
    ]);
  });

  it('validează params, query și body împreună și adună toate erorile', async () => {
    const app = appWith('/imports/:id', 'post', {
      params: idParams,
      query: z.object({ dryRun: z.enum(['true', 'false']).optional() }),
      body: z.object({ note: z.string() }),
    });
    const ok = await request(app).post('/imports/7?dryRun=true').send({ note: 'x' }).expect(200);
    expect(ok.body).toEqual({ params: { id: 7 }, query: { dryRun: 'true' }, body: { note: 'x' } });

    const bad = await request(app).post('/imports/abc?dryRun=poate&x=1').send({}).expect(400);
    expect(bad.body.error.details.map((d) => [d.field, d.code])).toEqual([
      ['id', 'INVALID_FORMAT'],
      ['dryRun', 'INVALID_VALUE'],
      ['x', 'UNKNOWN_FIELD'],
      ['note', 'REQUIRED'],
    ]);
  });

  it('respinge un parametru de query repetat (devine listă, nu text)', async () => {
    const app = appWith('/grades', 'get', { query: gradesQuery });
    const res = await request(app).get('/grades?sessionId=1&sessionId=2').expect(400);
    expect(res.body.error.details[0]).toMatchObject({ field: 'sessionId', code: 'INVALID_TYPE' });
  });

  it('refuză o locație necunoscută la definirea rutei', () => {
    expect(() => validate({ headers: z.object({}) })).toThrow(/locații necunoscute/);
  });
});

describe('schemele comune', () => {
  const parse = (schema, value) => schema.safeParse(value);

  it('idParams acceptă doar id-uri numerice pozitive', () => {
    expect(idParams.parse({ id: '42' })).toEqual({ id: 42 });
    for (const bad of ['0', '-1', '1e3', '12abc', '', '01']) {
      expect(parse(idParams, { id: bad }).success).toBe(false);
    }
  });

  it('paginarea cu cursor are limit implicit 50, maximum 100', () => {
    const schema = z.object(cursorPagination);
    expect(schema.parse({})).toEqual({ limit: 50 });
    expect(schema.parse({ limit: '100', cursor: 'abc' })).toEqual({ limit: 100, cursor: 'abc' });
    expect(parse(schema, { limit: '101' }).success).toBe(false);
    expect(parse(schema, { limit: '0' }).success).toBe(false);
    expect(parse(schema, { limit: '2.5' }).success).toBe(false);
  });

  it('csvList desparte, elimină dublurile și verifică valorile', () => {
    const status = csvList(['QUEUED', 'FAILED', 'COMPLETED']);
    expect(status.parse('QUEUED,FAILED,QUEUED')).toEqual(['QUEUED', 'FAILED']);
    expect(parse(status, 'QUEUED,DONE').success).toBe(false);
    expect(parse(status, '').success).toBe(false);
  });

  it('sortQuery acceptă câmpurile permise, cu minus pentru descrescător', () => {
    const sort = sortQuery(['createdAt', 'invalidRows'], '-createdAt');
    expect(sort.parse(undefined)).toEqual({ field: 'createdAt', direction: 'DESC' });
    expect(sort.parse('invalidRows')).toEqual({ field: 'invalidRows', direction: 'ASC' });
    expect(parse(sort, 'storedPath').success).toBe(false);
  });

  it('isoDate respinge datele care nu există', () => {
    expect(isoDate.parse('2027-02-28')).toBe('2027-02-28');
    expect(parse(isoDate, '2027-02-30').success).toBe(false);
    expect(parse(isoDate, '28.02.2027').success).toBe(false);
  });
});
