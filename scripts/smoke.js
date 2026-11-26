// Verificarea cap-coadă a unei aplicații pornite (Planul → Etapa 8: rulare completă după README).
// Parcurge prin HTTP fluxurile F1–F4 din descrierea proiectului, cu criteriile lor de acceptare,
// și se oprește la prima abatere (cod de ieșire 1).
//
// Cerințe: API-ul, workerul și simulatorul pornite; baza cu seed-ul (`npm run seed`) și fișierele
// de test (`npm run csv -- --samples`), deci o bază pe care setul standard nu a fost încă importat.
//
//   npm run smoke                                  # API-ul din .env (http://localhost:PORT)
//   npm run smoke -- --base http://localhost:3100  # alt server
//
// Nu e testul end-to-end din browser (Teo Z.): verifică API-ul și, în producție, că serverul
// servește clientul. Starea notificărilor se citește direct din baza din .env (aceeași mașină).
import { randomUUID } from 'node:crypto';
import { openAsBlob } from 'node:fs';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { QueryTypes } from 'sequelize';
import { ROOT_DIR, loadConfigOrExit } from '../server/src/config/index.js';
import { createDatabase } from '../server/src/db/index.js';

const { values } = parseArgs({
  options: {
    base: { type: 'string' },
    admin: { type: 'string', default: 'admin@catalog.test' },
    'admin-password': { type: 'string', default: 'admin-dev-123' },
    professor: { type: 'string', default: 'profesor1@catalog.test' },
    'professor-password': { type: 'string', default: 'profesor-dev-123' },
  },
});

const config = loadConfigOrExit();
const BASE = (values.base ?? `http://localhost:${config.port}`).replace(/\/$/, '');
const CSV_DIR = path.join(ROOT_DIR, 'data', 'csv');
const SESSION_CODE = '2025-2026-IARNA';

class SmokeError extends Error {}

/**
 * Corpul ca text, CU BOM-ul de la început: `response.text()` îl elimină, iar exporturile CSV trebuie
 * tocmai să înceapă cu el (C12).
 */
async function readText(response) {
  return new TextDecoder('utf-8', { ignoreBOM: true }).decode(await response.arrayBuffer());
}

let passed = 0;
function ok(message) {
  passed += 1;
  console.log(`  ✓ ${message}`);
}
function check(condition, message, detail) {
  if (!condition) {
    throw new SmokeError(
      `${message}${detail === undefined ? '' : `\n    ${JSON.stringify(detail)}`}`,
    );
  }
  ok(message);
}
const section = (title) => console.log(`\n${title}`);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Un client HTTP cu cookie-ul de sesiune păstrat între cereri (ca un browser). */
function createClient() {
  let cookie = null;
  async function call(method, url, { json, body, headers = {} } = {}) {
    const response = await fetch(`${BASE}${url}`, {
      method,
      headers: {
        ...(cookie ? { Cookie: cookie } : {}),
        ...(json === undefined ? {} : { 'Content-Type': 'application/json' }),
        ...headers,
      },
      body: json === undefined ? body : JSON.stringify(json),
      redirect: 'manual',
    });
    const setCookie = response.headers.get('set-cookie');
    if (setCookie) cookie = setCookie.split(';')[0];
    const type = response.headers.get('content-type') ?? '';
    const data = type.includes('application/json')
      ? await response.json()
      : await readText(response);
    return { status: response.status, headers: response.headers, data };
  }
  return { call, get: (url, options) => call('GET', url, options) };
}

async function login(email, password) {
  const client = createClient();
  const res = await client.call('POST', '/api/auth/login', { json: { email, password } });
  check(res.status === 200, `login ${email} → 200`, res.data);
  return client;
}

async function upload(client, file, key = randomUUID()) {
  const form = new FormData();
  form.append('file', await openAsBlob(path.join(CSV_DIR, file)), file);
  const started = performance.now();
  const res = await client.call('POST', '/api/imports', {
    body: form,
    headers: { 'Idempotency-Key': key },
  });
  return { ...res, ms: performance.now() - started, key };
}

const expectedFor = async (file) =>
  JSON.parse(await readFile(path.join(CSV_DIR, file.replace(/\.csv$/, '.expected.json')), 'utf8'));

/**
 * Interoghează importul la fiecare 200 ms (UI-ul o face la 2 s) până la o stare finală. Verifică
 * progresul (nu scade, nu depășește 100%) și apelează `onApplying` o dată, la intrarea în APPLYING.
 */
async function waitForFinal(client, id, { onApplying, timeoutMs = 180_000 } = {}) {
  const deadline = Date.now() + timeoutMs;
  let last = { phase: null, done: -1 };
  let applyingSeen = false;
  for (;;) {
    const { data: imp } = await client.get(`/api/imports/${id}`);
    if (imp.progress) {
      const { phase, done, total } = imp.progress;
      if (done > total) throw new SmokeError(`progres peste 100%: ${done}/${total}`);
      if (phase === last.phase && done < last.done) {
        throw new SmokeError(`progresul a scăzut în ${phase}: ${last.done} → ${done}`);
      }
      last = { phase, done };
    }
    if (imp.status === 'APPLYING' && !applyingSeen) {
      applyingSeen = true;
      await onApplying?.(imp);
    }
    if (['COMPLETED', 'FAILED', 'CANCELLED'].includes(imp.status)) return { imp, applyingSeen };
    if (Date.now() > deadline) throw new SmokeError(`importul ${id} nu s-a încheiat la timp`);
    await sleep(200);
  }
}

async function main() {
  console.log(`Smoke test pe ${BASE}`);

  section('Pornire');
  const anonymous = createClient();
  const health = await anonymous.get('/api/health');
  check(
    health.status === 200 && health.data.db === 'ok',
    'GET /api/health → { status: ok, db: ok }',
  );
  const home = await anonymous.get('/', { headers: { Accept: 'text/html' } });
  if (home.status === 200) {
    check(String(home.data).includes('id="root"'), 'serverul servește clientul la / (producție)');
    const route = await anonymous.get('/imports/1', { headers: { Accept: 'text/html' } });
    check(route.status === 200, 'o rută a clientului (/imports/1) primește index.html');
  } else {
    console.log('  – clientul nu e servit de API (dezvoltare: îl servește Vite)');
  }
  const me = await anonymous.get('/api/auth/me');
  check(me.status === 401 && me.data.error.code === 'UNAUTHENTICATED', 'fără cookie → 401');

  const admin = await login(values.admin, values['admin-password']);
  const professor = await login(values.professor, values['professor-password']);

  section('F1 · Import de note (mare-100k.csv, 100.000 de rânduri)');
  const big = await upload(admin, 'mare-100k.csv');
  check(big.status === 202 && big.headers.get('location'), '202 Accepted, cu Location', big.data);
  check(big.ms < 2000, `răspuns în ${Math.round(big.ms)} ms (criteriu: sub 2 s)`);
  const again = await upload(admin, 'mare-100k.csv', big.key);
  check(
    again.status === 200 && again.data.duplicate && again.data.id === big.data.id,
    'aceeași cerere retrimisă → 200, același import (I1)',
  );
  const sameFile = await upload(admin, 'mare-100k.csv');
  check(
    sameFile.status === 200 && sameFile.data.id === big.data.id,
    'același fișier, altă cheie → importul existent (I1)',
  );
  let cancelInApply = null;
  const bigResult = await waitForFinal(admin, big.data.id, {
    onApplying: async () => {
      cancelInApply = await admin.call('POST', `/api/imports/${big.data.id}/cancel`, { json: {} });
    },
  });
  const bigExpected = await expectedFor('mare-100k.csv');
  check(bigResult.imp.status === 'COMPLETED', 'importul ajunge COMPLETED', bigResult.imp);
  check(
    bigResult.imp.invalidRows === bigExpected.invalidRows &&
      bigResult.imp.appliedRows === bigExpected.validRows,
    `${bigResult.imp.appliedRows} note aplicate, ${bigResult.imp.invalidRows} rânduri respinse, ca în .expected.json`,
  );
  check(true, 'progresul n-a scăzut și n-a depășit 100% la nicio interogare');
  if (bigResult.applyingSeen) {
    check(
      cancelInApply?.status === 409 && cancelInApply.data.error.code === 'INVALID_TRANSITION',
      'anularea în APPLYING → 409 INVALID_TRANSITION (F4)',
    );
  }

  section('F2 · Erori și politica de 5% (erori-10.csv)');
  const failed = await upload(admin, 'erori-10.csv');
  check(failed.status === 202, '202 Accepted');
  const failedResult = await waitForFinal(admin, failed.data.id);
  check(
    failedResult.imp.status === 'FAILED' &&
      failedResult.imp.failureCode === 'VALIDATION_THRESHOLD_EXCEEDED' &&
      failedResult.imp.appliedRows === 0,
    'FAILED cu VALIDATION_THRESHOLD_EXCEEDED, zero note aplicate (I2)',
    failedResult.imp,
  );
  const failedExpected = await expectedFor('erori-10.csv');
  const rows = new Set();
  let cursor = null;
  do {
    const page = await admin.get(
      `/api/imports/${failed.data.id}/errors?limit=37${cursor ? `&cursor=${cursor}` : ''}`,
    );
    for (const error of page.data.items) rows.add(error.rowNumber);
    cursor = page.data.nextCursor;
  } while (cursor);
  const expectedRows = new Set(failedExpected.errors.map((e) => e.rowNumber));
  check(
    rows.size === expectedRows.size && [...expectedRows].every((row) => rows.has(row)),
    `erorile pe rând, parcurse cu cursor: aceleași ${rows.size} linii ca .expected.json`,
  );
  const exported = await admin.get(`/api/imports/${failed.data.id}/errors/export`);
  check(
    exported.status === 200 && String(exported.data).startsWith('﻿rand,coloana,cod_eroare'),
    'exportul erorilor: CSV cu BOM',
  );
  const other = await professor.get(`/api/imports/${failed.data.id}`);
  check(other.status === 404, 'profesorul cere importul adminului → 404, nu 403 (I7)');

  section('F1 · Import al unui profesor (profesor.csv)');
  const own = await upload(professor, 'profesor.csv');
  check(own.status === 202, '202 Accepted');
  const ownResult = await waitForFinal(professor, own.data.id);
  const ownExpected = await expectedFor('profesor.csv');
  check(
    ownResult.imp.status === 'COMPLETED' && ownResult.imp.invalidRows === ownExpected.invalidRows,
    `COMPLETED, ${ownResult.imp.invalidRows} rânduri respinse (inclusiv NOT_DISCIPLINE_OWNER, I6)`,
    ownResult.imp,
  );

  section('F3 · Rapoarte și catalog');
  const sessions = await admin.get('/api/sessions');
  const session = sessions.data.items.find((s) => s.code === SESSION_CODE);
  check(Boolean(session), `sesiunea ${SESSION_CODE} există`);
  const r1 = await admin.get(`/api/reports/disciplines?sessionId=${session.id}`);
  check(r1.status === 200 && r1.data.items.length > 0, `R1: ${r1.data.items.length} discipline`);
  const discipline = r1.data.items[0].discipline;
  const r2 = await admin.get(
    `/api/reports/distribution?sessionId=${session.id}&disciplineId=${discipline.id}`,
  );
  check(r2.data.items?.length === 10, 'R2: mereu 10 valori');
  const r2Total = r2.data.items.reduce((sum, item) => sum + item.count, 0);
  check(r2Total === r1.data.items[0].gradeCount, 'R2 adună exact numărul de note din R1');
  const r3 = await admin.get(
    `/api/reports/groups?sessionId=${session.id}&disciplineId=${discipline.id}`,
  );
  check(r3.status === 200 && r3.data.items.length > 0, `R3: ${r3.data.items.length} grupe`);
  const profR1 = await professor.get(`/api/reports/disciplines?sessionId=${session.id}`);
  const ownDisciplines = await professor.get('/api/disciplines?pageSize=100');
  const ownIds = new Set(ownDisciplines.data.items.map((d) => d.id));
  check(
    profR1.data.items.every((item) => ownIds.has(item.discipline.id)),
    'profesorul vede în R1 doar disciplinele lui',
  );
  const foreign = r1.data.items.find((item) => !ownIds.has(item.discipline.id));
  const foreignRes = await professor.get(
    `/api/reports/distribution?sessionId=${session.id}&disciplineId=${foreign.discipline.id}`,
  );
  check(foreignRes.status === 404, 'profesorul pe disciplina altuia → 404');
  const page1 = await admin.get(`/api/grades?sessionId=${session.id}&limit=50`);
  const page2 = await admin.get(
    `/api/grades?sessionId=${session.id}&limit=50&cursor=${page1.data.nextCursor}`,
  );
  const ids = [...page1.data.items, ...page2.data.items].map((g) => g.id);
  check(new Set(ids).size === 100, 'catalogul: două pagini cu cursor, 100 de note distincte');
  const csv = await fetch(
    `${BASE}/api/grades/export?sessionId=${session.id}&disciplineId=${discipline.id}`,
    {
      headers: { Cookie: await loginCookie() },
    },
  );
  const csvText = await readText(csv);
  check(
    csv.headers.get('transfer-encoding') === 'chunked' && csvText.startsWith('﻿matricol'),
    `exportul catalogului: streaming (chunked), ${csvText.trim().split('\r\n').length - 1} rânduri`,
  );

  section('F4 · Administrare');
  const existing = await admin.get('/api/disciplines?pageSize=1');
  const duplicate = await admin.call('POST', '/api/disciplines', {
    json: {
      code: existing.data.items[0].code,
      name: 'Duplicat',
      studyYear: 1,
      semester: 1,
      credits: 5,
      professorId: existing.data.items[0].professor.id,
    },
  });
  check(
    duplicate.status === 409 && duplicate.data.error.code === 'DISCIPLINE_CODE_TAKEN',
    'cod de disciplină duplicat → 409',
  );
  for (const [method, url] of [
    ['GET', '/api/users'],
    ['POST', '/api/disciplines'],
    ['POST', '/api/sessions'],
  ]) {
    const res = await professor.call(method, url, { json: method === 'POST' ? {} : undefined });
    check(res.status === 403, `profesorul pe ${method} ${url} → 403`);
  }

  section('Notificări (outbox, citit din baza din .env)');
  const db = createDatabase({ storage: config.databasePath });
  try {
    const importIds = [big.data.id, failed.data.id, own.data.id];
    let statuses = [];
    for (let i = 0; i < 50; i += 1) {
      statuses = await db.sequelize.query(
        'SELECT import_id AS importId, status FROM notifications WHERE import_id IN (:ids)',
        { type: QueryTypes.SELECT, replacements: { ids: importIds } },
      );
      if (statuses.length === 3 && statuses.every((n) => n.status === 'SENT')) break;
      await sleep(200);
    }
    check(
      statuses.length === 3 && statuses.every((n) => n.status === 'SENT'),
      'o notificare SENT pentru fiecare import încheiat',
      statuses,
    );
  } finally {
    await db.close();
  }

  console.log(`\nToate cele ${passed} verificări au trecut.`);
}

/** Cookie-ul adminului, pentru cererea de export citită ca stream (fetch direct). */
async function loginCookie() {
  const res = await fetch(`${BASE}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: values.admin, password: values['admin-password'] }),
  });
  return res.headers.get('set-cookie').split(';')[0];
}

main().catch((error) => {
  console.error(`\n✗ ${error instanceof SmokeError ? error.message : error.stack}`);
  process.exit(1);
});
