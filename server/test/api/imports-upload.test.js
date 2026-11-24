// POST /api/imports: ordinea fixă a verificărilor (Contracte → „Upload, caz cu caz”), stocarea pe disc
// (C8) și invariantul I1 (aceeași cerere, trimisă de mai multe ori, creează un singur import).
import { createHash, randomUUID } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createImportStateService } from '../../src/services/import-state-service.js';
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

const HEADER = 'matricol,cod_disciplina,sesiune,nota,data_examen';
const VALID_CSV = `${HEADER}\nIE10001,TW-3,2025-2026-IARNA,9,2026-01-20\nIE10002,TW-3,2025-2026-IARNA,7,2026-01-21\n`;

const sha256 = (content) => createHash('sha256').update(content).digest('hex');

/** Un agent autentificat (cookie-ul de sesiune e păstrat între cereri). */
async function loggedIn(user) {
  const agent = request.agent(ctx.app);
  await agent
    .post('/api/auth/login')
    .send({ email: user.email, password: TEST_PASSWORD })
    .expect(200);
  return agent;
}

/** Trimite un upload. `key: null` omite header-ul Idempotency-Key. */
function upload(agent, { content = VALID_CSV, filename = 'note.csv', key = randomUUID() } = {}) {
  const req = agent.post('/api/imports');
  if (key !== null) req.set('Idempotency-Key', key);
  return req.attach('file', Buffer.from(content), filename);
}

const listDir = async (dir) =>
  readdir(dir).catch((error) => (error.code === 'ENOENT' ? [] : Promise.reject(error)));
const tmpFiles = () => listDir(ctx.config.upload.tmpDir);
const storedFiles = () => listDir(ctx.config.upload.dir);
const importCount = () => ctx.db.models.Import.count();

describe('POST /api/imports — import nou', () => {
  it('răspunde 202 cu importul QUEUED și Location, și mută fișierul la uploads/<id>.csv', async () => {
    const prof = await make.professor({ name: 'Popescu Ana' });
    const agent = await loggedIn(prof);
    const key = randomUUID();

    const res = await upload(agent, { key, filename: 'note-iarnă-2026.csv' }).expect(202);

    expect(res.headers.location).toBe(`/api/imports/${res.body.id}`);
    expect(res.body).toEqual({
      id: expect.any(Number),
      status: 'QUEUED',
      originalFilename: 'note-iarnă-2026.csv',
      fileSize: Buffer.byteLength(VALID_CSV),
      uploader: { id: prof.id, name: 'Popescu Ana' },
      runNumber: 1,
      totalRows: 2,
      progress: null,
      validRows: 0,
      invalidRows: 0,
      skippedRows: 0,
      appliedRows: 0,
      errorCount: 0,
      attempts: 0,
      failureCode: null,
      failureMessage: null,
      createdAt: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T.*Z$/),
      startedAt: null,
      validatedAt: null,
      finishedAt: null,
      canCancel: true,
      canRetry: false,
      duplicate: false,
    });

    const row = await ctx.db.models.Import.findByPk(res.body.id);
    expect(row).toMatchObject({
      uploaderId: prof.id,
      idempotencyKey: key,
      fileHash: sha256(VALID_CSV),
      delimiter: ',',
      storedPath: `${res.body.id}.csv`,
    });
    const stored = path.join(ctx.config.upload.dir, `${res.body.id}.csv`);
    expect(await readFile(stored, 'utf8')).toBe(VALID_CSV);
    expect(await tmpFiles()).toEqual([]);
  });

  it('acceptă fișierul din Excel: BOM, punct și virgulă, CRLF, rânduri goale la final', async () => {
    const prof = await make.professor();
    const agent = await loggedIn(prof);
    const content =
      '﻿Matricol;Nota;Sesiune;Data_Examen;Cod_Disciplina\r\n' +
      'IE10001;9;2025-2026-IARNA;2026-01-20;TW-3\r\n' +
      'IE10002;8;2025-2026-IARNA;2026-01-20;TW-3\r\n' +
      'IE10003;7;2025-2026-IARNA;2026-01-20;TW-3\r\n' +
      ';;;;\r\n;;;;\r\n';

    const res = await upload(agent, { content, filename: 'NOTE.CSV' }).expect(202);

    expect(res.body.totalRows).toBe(3);
    const row = await ctx.db.models.Import.findByPk(res.body.id);
    expect(row.delimiter).toBe(';');
    expect(row.fileHash).toBe(sha256(content));
  });

  it('nu expune niciodată câmpurile interne', async () => {
    const agent = await loggedIn(await make.professor());
    const res = await upload(agent).expect(202);
    for (const field of ['storedPath', 'fileHash', 'idempotencyKey', 'workerId', 'leaseUntil']) {
      expect(res.body).not.toHaveProperty(field);
    }
    expect(JSON.stringify(res.body)).not.toContain(sha256(VALID_CSV));
  });

  it('permite și adminului să încarce', async () => {
    const agent = await loggedIn(await make.admin());
    await upload(agent).expect(202);
  });

  it('trece cheia de idempotență la litere mici (aceeași cheie, scrisă altfel, e recunoscută)', async () => {
    const agent = await loggedIn(await make.professor());
    const key = randomUUID();
    const first = await upload(agent, { key: key.toUpperCase() }).expect(202);
    const again = await upload(agent, { key }).expect(200);
    expect(again.body.id).toBe(first.body.id);
  });
});

describe('POST /api/imports — pasul 1: Idempotency-Key', () => {
  it('dă 401 fără autentificare, înainte de orice altă verificare', async () => {
    const res = await upload(request(ctx.app), { key: null }).expect(401);
    expect(res.body.error.code).toBe('UNAUTHENTICATED');
    expect(await tmpFiles()).toEqual([]);
  });

  it('dă 400 MISSING_IDEMPOTENCY_KEY fără header și nu scrie fișierul pe disc', async () => {
    const agent = await loggedIn(await make.professor());
    const res = await upload(agent, { key: null }).expect(400);
    expect(res.body.error).toEqual({
      code: 'MISSING_IDEMPOTENCY_KEY',
      message: expect.any(String),
    });
    expect(await tmpFiles()).toEqual([]);
    expect(await importCount()).toBe(0);
  });

  it('dă 400 MISSING_IDEMPOTENCY_KEY și pentru un header gol', async () => {
    const agent = await loggedIn(await make.professor());
    const res = await upload(agent, { key: '   ' }).expect(400);
    expect(res.body.error.code).toBe('MISSING_IDEMPOTENCY_KEY');
  });

  it('dă 400 VALIDATION_ERROR pentru o cheie care nu e UUID, chiar dacă fișierul e și el invalid', async () => {
    const agent = await loggedIn(await make.professor());
    const res = await upload(agent, { key: 'nu-e-uuid', filename: 'note.txt' }).expect(400);
    expect(res.body.error).toEqual({
      code: 'VALIDATION_ERROR',
      message: expect.any(String),
      details: [{ field: 'Idempotency-Key', code: 'INVALID_FORMAT', message: expect.any(String) }],
    });
  });

  it('dă 400 VALIDATION_ERROR pentru parametri de query necunoscuți', async () => {
    const agent = await loggedIn(await make.professor());
    const res = await agent
      .post('/api/imports?sesionId=1')
      .set('Idempotency-Key', randomUUID())
      .attach('file', Buffer.from(VALID_CSV), 'note.csv')
      .expect(400);
    expect(res.body.error.details).toEqual([
      expect.objectContaining({ field: 'sesionId', code: 'UNKNOWN_FIELD' }),
    ]);
  });
});

describe('POST /api/imports — corpul multipart', () => {
  it('dă 400 VALIDATION_ERROR (file REQUIRED) fără fișier', async () => {
    const agent = await loggedIn(await make.professor());
    const res = await agent.post('/api/imports').set('Idempotency-Key', randomUUID()).expect(400);
    expect(res.body.error).toMatchObject({
      code: 'VALIDATION_ERROR',
      details: [{ field: 'file', code: 'REQUIRED', message: expect.any(String) }],
    });
  });

  it('dă 400 pentru un fișier trimis în alt câmp', async () => {
    const agent = await loggedIn(await make.professor());
    const res = await agent
      .post('/api/imports')
      .set('Idempotency-Key', randomUUID())
      .attach('csv', Buffer.from(VALID_CSV), 'note.csv')
      .expect(400);
    expect(res.body.error.details).toEqual([
      expect.objectContaining({ field: 'csv', code: 'UNKNOWN_FIELD' }),
    ]);
    expect(await tmpFiles()).toEqual([]);
  });

  it('dă 400 pentru câmpuri text în plus', async () => {
    const agent = await loggedIn(await make.professor());
    const res = await agent
      .post('/api/imports')
      .set('Idempotency-Key', randomUUID())
      .field('sessionId', '1')
      .attach('file', Buffer.from(VALID_CSV), 'note.csv')
      .expect(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
    expect(await importCount()).toBe(0);
  });

  it('dă 400 pentru două fișiere', async () => {
    const agent = await loggedIn(await make.professor());
    const res = await agent
      .post('/api/imports')
      .set('Idempotency-Key', randomUUID())
      .attach('file', Buffer.from(VALID_CSV), 'a.csv')
      .attach('file', Buffer.from(VALID_CSV), 'b.csv')
      .expect(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
    expect(await importCount()).toBe(0);
    expect(await tmpFiles()).toEqual([]);
  });
});

describe('POST /api/imports — pasul 2: aceeași cheie de idempotență', () => {
  it('întoarce 200 cu importul existent și duplicate: true pentru același fișier', async () => {
    const agent = await loggedIn(await make.professor());
    const key = randomUUID();
    const first = await upload(agent, { key }).expect(202);

    const again = await upload(agent, { key }).expect(200);

    expect(again.headers.location).toBeUndefined();
    expect(again.body).toEqual({ ...first.body, duplicate: true });
    expect(await importCount()).toBe(1);
    expect(await tmpFiles()).toEqual([]);
    expect(await storedFiles()).toEqual([`${first.body.id}.csv`]);
  });

  it('dă 409 IDEMPOTENCY_KEY_REUSED pentru alt fișier cu aceeași cheie', async () => {
    const agent = await loggedIn(await make.professor());
    const key = randomUUID();
    await upload(agent, { key }).expect(202);

    const res = await upload(agent, {
      key,
      content: `${VALID_CSV}IE10003,TW-3,2025-2026-IARNA,5,2026-01-22\n`,
    }).expect(409);

    expect(res.body.error).toEqual({ code: 'IDEMPOTENCY_KEY_REUSED', message: expect.any(String) });
    expect(await importCount()).toBe(1);
    expect(await tmpFiles()).toEqual([]);
  });

  it('verifică cheia înaintea extensiei și a conținutului (ordinea din Contracte)', async () => {
    const agent = await loggedIn(await make.professor());
    const key = randomUUID();
    const first = await upload(agent, { key }).expect(202);

    // Același conținut, alt nume (fără .csv): pasul 2 răspunde înaintea pasului 3.
    const same = await upload(agent, { key, filename: 'note.txt' }).expect(200);
    expect(same.body.id).toBe(first.body.id);

    // Conținut diferit și invalid: tot 409, nu 415 / 400.
    const other = await upload(agent, { key, content: 'nimic', filename: 'x.txt' }).expect(409);
    expect(other.body.error.code).toBe('IDEMPOTENCY_KEY_REUSED');
  });

  it('cheia e per utilizator: altcineva poate folosi aceeași cheie', async () => {
    const key = randomUUID();
    const a = await upload(await loggedIn(await make.professor()), { key }).expect(202);
    const b = await upload(await loggedIn(await make.professor()), { key }).expect(202);
    expect(b.body.id).not.toBe(a.body.id);
  });
});

describe('POST /api/imports — pasul 3: extensia și mărimea', () => {
  it('dă 415 UNSUPPORTED_FILE_TYPE pentru alt tip de fișier, chiar dacă e CSV valid', async () => {
    const agent = await loggedIn(await make.professor());
    const res = await upload(agent, { filename: 'note.xlsx' }).expect(415);
    expect(res.body.error).toEqual({ code: 'UNSUPPORTED_FILE_TYPE', message: expect.any(String) });
    expect(await tmpFiles()).toEqual([]);
    expect(await importCount()).toBe(0);
  });

  it('dă 415 și pentru un fișier fără extensie sau cu .csv doar în mijlocul numelui', async () => {
    const agent = await loggedIn(await make.professor());
    await upload(agent, { filename: 'note' }).expect(415);
    await upload(agent, { filename: 'note.csv.exe' }).expect(415);
  });

  it('verifică extensia înaintea conținutului', async () => {
    const agent = await loggedIn(await make.professor());
    await upload(agent, { filename: 'note.txt', content: 'antet,gresit\n' }).expect(415);
  });

  it('dă 400 VALIDATION_ERROR pentru un nume de fișier mai lung de 255 de caractere', async () => {
    const agent = await loggedIn(await make.professor());
    const res = await upload(agent, { filename: `${'a'.repeat(252)}.csv` }).expect(400);
    expect(res.body.error.details).toEqual([
      expect.objectContaining({ field: 'file', code: 'TOO_BIG' }),
    ]);
  });

  describe('cu MAX_UPLOAD_MB=1', () => {
    let small;
    let smallMake;

    beforeEach(async () => {
      small = await createTestApp({ env: { MAX_UPLOAD_MB: '1' } });
      smallMake = createFactories(small.db);
    });

    afterEach(async () => {
      await small.db.destroy();
    });

    const loginSmall = async () => {
      const user = await smallMake.professor();
      const agent = request.agent(small.app);
      await agent
        .post('/api/auth/login')
        .send({ email: user.email, password: TEST_PASSWORD })
        .expect(200);
      return agent;
    };

    const bigCsv = () => {
      const row = 'IE10001,TW-3,2025-2026-IARNA,9,2026-01-20\n';
      return `${HEADER}\n${row.repeat(Math.ceil((1024 * 1024) / row.length) + 10)}`;
    };

    it('dă 413 FILE_TOO_LARGE peste limită și nu lasă fișiere pe disc', async () => {
      const agent = await loginSmall();
      const res = await upload(agent, { content: bigCsv() }).expect(413);
      expect(res.body.error).toEqual({
        code: 'FILE_TOO_LARGE',
        message: 'Fișierul depășește 1 MB.',
      });
      expect(await listDir(small.config.upload.tmpDir)).toEqual([]);
      expect(await small.db.models.Import.count()).toBe(0);
    });

    it('dă 413 și pentru un fișier prea mare fără extensia .csv', async () => {
      const agent = await loginSmall();
      const res = await upload(agent, { content: bigCsv(), filename: 'mare.bin' }).expect(413);
      expect(res.body.error.code).toBe('FILE_TOO_LARGE');
    });

    it('acceptă un fișier de exact 1 MB', async () => {
      const agent = await loginSmall();
      const row = 'IE10001,TW-3,2025-2026-IARNA,9,2026-01-20\n';
      let content = `${HEADER}\n`;
      while (content.length + row.length <= 1024 * 1024) content += row;
      content += 'x'.repeat(1024 * 1024 - content.length - 1) + '\n';
      expect(Buffer.byteLength(content)).toBe(1024 * 1024);
      const res = await upload(agent, { content }).expect(202);
      expect(res.body.fileSize).toBe(1024 * 1024);
    });

    it('dă 409 (nu 413) pentru o cheie existentă cu un fișier prea mare', async () => {
      const agent = await loginSmall();
      const key = randomUUID();
      await upload(agent, { key }).expect(202);
      const res = await upload(agent, { key, content: bigCsv() }).expect(409);
      expect(res.body.error.code).toBe('IDEMPOTENCY_KEY_REUSED');
    });
  });
});

describe('POST /api/imports — pasul 4: conținutul fișierului', () => {
  it('dă 400 INVALID_CSV_HEADER cu coloanele lipsă, necunoscute și repetate', async () => {
    const agent = await loggedIn(await make.professor());
    const content =
      'matricol,matricol,sesiune,nota,observatii\nIE10001,IE10001,2025-2026-IARNA,9,x\n';
    const res = await upload(agent, { content }).expect(400);
    expect(res.body.error).toEqual({
      code: 'INVALID_CSV_HEADER',
      message: expect.any(String),
      details: {
        missing: ['cod_disciplina', 'data_examen'],
        unknown: ['observatii'],
        duplicated: ['matricol'],
      },
    });
    expect(await tmpFiles()).toEqual([]);
    expect(await importCount()).toBe(0);
  });

  it('dă 400 MALFORMED_CSV pentru ghilimele neînchise', async () => {
    const agent = await loggedIn(await make.professor());
    const content = `${HEADER}\nIE10001,"TW-3,2025-2026-IARNA,9,2026-01-20\n`;
    const res = await upload(agent, { content }).expect(400);
    expect(res.body.error.code).toBe('MALFORMED_CSV');
  });

  it('dă 400 EMPTY_FILE pentru un fișier doar cu antet sau cu rânduri goale', async () => {
    const agent = await loggedIn(await make.professor());
    const onlyHeader = await upload(agent, { content: `${HEADER}\n` }).expect(400);
    expect(onlyHeader.body.error.code).toBe('EMPTY_FILE');
    const blankRows = await upload(agent, { content: `${HEADER}\n,,,,\n\n` }).expect(400);
    expect(blankRows.body.error.code).toBe('EMPTY_FILE');
  });

  it('dă 400 (nu 500) pentru un fișier gol de tot', async () => {
    const agent = await loggedIn(await make.professor());
    const res = await upload(agent, { content: '' }).expect(400);
    expect(res.body.error.code).toBe('EMPTY_FILE');
  });
});

describe('POST /api/imports — pasul 5: același fișier, altă cheie', () => {
  it('întoarce 200 cu importul existent (ne-anulat) al aceluiași utilizator', async () => {
    const agent = await loggedIn(await make.professor());
    const first = await upload(agent).expect(202);
    const again = await upload(agent, { filename: 'alt-nume.csv' }).expect(200);
    expect(again.body).toEqual({ ...first.body, duplicate: true });
    expect(await importCount()).toBe(1);
    expect(await tmpFiles()).toEqual([]);
  });

  it('găsește duplicatul și când importul e deja finalizat', async () => {
    const prof = await make.professor();
    const agent = await loggedIn(prof);
    const first = await upload(agent).expect(202);
    await ctx.db.models.Import.update(
      { status: 'FAILED', failureCode: 'VALIDATION_THRESHOLD_EXCEEDED', finishedAt: new Date() },
      { where: { id: first.body.id } },
    );
    const again = await upload(agent).expect(200);
    expect(again.body).toMatchObject({ id: first.body.id, status: 'FAILED', duplicate: true });
  });

  it('permite reimportul după anulare (D6)', async () => {
    const prof = await make.professor();
    const agent = await loggedIn(prof);
    const first = await upload(agent).expect(202);
    const states = createImportStateService(ctx.db);
    await states.cancel(first.body.id, { actor: { id: prof.id, role: 'PROFESSOR' } });

    const again = await upload(agent).expect(202);

    expect(again.body.id).not.toBe(first.body.id);
    expect(again.body.duplicate).toBe(false);
    expect(await storedFiles()).toHaveLength(2);
  });

  it('același fișier, încărcat de doi profesori, dă două importuri', async () => {
    await upload(await loggedIn(await make.professor())).expect(202);
    await upload(await loggedIn(await make.professor())).expect(202);
    expect(await importCount()).toBe(2);
  });
});

describe('POST /api/imports — I1: cereri identice', () => {
  it('aceeași cerere de 2 ori secvențial → un singur import', async () => {
    const agent = await loggedIn(await make.professor());
    const key = randomUUID();
    const statuses = [];
    for (let i = 0; i < 2; i += 1) statuses.push((await upload(agent, { key })).status);
    expect(statuses).toEqual([202, 200]);
    expect(await importCount()).toBe(1);
  });

  it('aceeași cerere de 5 ori în paralel → un singur import, un 202 și patru 200', async () => {
    const agent = await loggedIn(await make.professor());
    const key = randomUUID();

    const responses = await Promise.all(Array.from({ length: 5 }, () => upload(agent, { key })));

    const statuses = responses.map((res) => res.status).sort();
    expect(statuses).toEqual([200, 200, 200, 200, 202]);
    const ids = new Set(responses.map((res) => res.body.id));
    expect(ids.size).toBe(1);
    expect(responses.filter((res) => res.body.duplicate)).toHaveLength(4);
    expect(await importCount()).toBe(1);
    expect(await tmpFiles()).toEqual([]);
    expect(await storedFiles()).toEqual([`${[...ids][0]}.csv`]);
  });

  it('același fișier de 5 ori în paralel, cu chei diferite (dublu-click fără cheie păstrată) → un import', async () => {
    const agent = await loggedIn(await make.professor());

    const responses = await Promise.all(Array.from({ length: 5 }, () => upload(agent)));

    expect(responses.map((res) => res.status).sort()).toEqual([200, 200, 200, 200, 202]);
    expect(new Set(responses.map((res) => res.body.id)).size).toBe(1);
    expect(await importCount()).toBe(1);
    expect(await tmpFiles()).toEqual([]);
  });

  it('5 fișiere diferite în paralel → 5 importuri', async () => {
    const agent = await loggedIn(await make.professor());
    const responses = await Promise.all(
      Array.from({ length: 5 }, (_, i) =>
        upload(agent, { content: `${VALID_CSV}IE1010${i},TW-3,2025-2026-IARNA,8,2026-01-20\n` }),
      ),
    );
    expect(responses.map((res) => res.status)).toEqual([202, 202, 202, 202, 202]);
    expect(await importCount()).toBe(5);
    expect((await storedFiles()).sort()).toEqual(
      responses.map((res) => `${res.body.id}.csv`).sort(),
    );
  });
});
