import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdir, writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import request from 'supertest';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { silentLogger } from '../../src/logger.js';
import { resolveStoredPath } from '../../src/uploads.js';
import { runWorker } from '../../src/worker/run-worker.js';
import { createFactories, TEST_PASSWORD } from '../helpers/factories.js';
import { createTestApp } from '../helpers/test-app.js';

const HEADER = 'matricol,cod_disciplina,sesiune,nota,data_examen';
const entry = fileURLToPath(new URL('../../src/worker/index.js', import.meta.url));
let ctx;
let make;
let professor;
let session;
let stop;
let running;
let child;

beforeEach(async () => {
  ctx = await createTestApp({
    env: {
      POLL_INTERVAL_MS: '20',
      LEASE_DURATION_MS: '3000',
      HEARTBEAT_INTERVAL_MS: '500',
      NOTIFY_TIMEOUT_MS: '100',
      NOTIFY_URL: 'http://127.0.0.1:1/notifications',
    },
  });
  make = createFactories(ctx.db);
  professor = await make.professor();
  session = await make.session();
  await mkdir(ctx.config.upload.dir, { recursive: true });
});

afterEach(async () => {
  stop?.abort();
  await running;
  if (child && child.exitCode === null && child.signalCode === null) {
    const exited = once(child, 'exit');
    child.kill('SIGKILL');
    await exited;
  }
  child = stop = running = undefined;
  await ctx.db.destroy();
});

function start(overrides = {}) {
  stop = new AbortController();
  const config = { ...ctx.config, worker: { ...ctx.config.worker, ...overrides } };
  running = runWorker({ db: ctx.db, config, logger: silentLogger, stop: stop.signal });
}

function csvRow(student, discipline, value = 9) {
  return `${student},${discipline},${session.code},${value},2026-01-20`;
}

async function enqueue(rows, uploader = professor) {
  const imp = await make.import({
    uploaderId: uploader.id,
    totalRows: rows.length,
    storedPath: `${randomUUID()}.csv`,
  });
  await writeFile(resolveStoredPath(ctx.config, imp.storedPath), `${HEADER}\n${rows.join('\n')}\n`);
  return imp;
}

async function waitForStatus(imp, status, timeout = 15_000) {
  await vi.waitFor(
    async () => {
      await imp.reload();
      expect(imp.status).toBe(status);
    },
    { timeout, interval: 50 },
  );
}

function gradeCount(imp) {
  return ctx.db.models.Grade.count({ where: { importId: imp.id } });
}

async function largeCatalog(jobCount) {
  const students = Array.from({ length: 1000 }, (_, i) => ({
    matricol: `IE${10000 + i}`,
    lastName: 'Test',
    firstName: 'Student',
    groupCode: '1051',
    studyYear: 1,
  }));
  await ctx.db.models.Student.bulkCreate(students);
  const disciplines = Array.from({ length: jobCount * 100 }, (_, i) => ({
    code: `ASY-${i}`,
    name: `Disciplina ${i}`,
    professorId: professor.id,
    studyYear: 1,
    semester: 1,
    credits: 5,
  }));
  await ctx.db.models.Discipline.bulkCreate(disciplines);
  return Array.from({ length: jobCount }, (_, job) =>
    disciplines
      .slice(job * 100, (job + 1) * 100)
      .flatMap(({ code }) => students.map(({ matricol }) => csvRow(matricol, code))),
  );
}

it('procesează simultan cinci joburi de câte 100.000 de rânduri', async () => {
  const files = await largeCatalog(5);
  const imports = [];
  for (const rows of files) imports.push(await enqueue(rows));
  start();
  await Promise.all(imports.map((imp) => waitForStatus(imp, 'COMPLETED', 180_000)));
  for (const imp of imports) {
    expect(imp).toMatchObject({ appliedRows: 100_000, skippedRows: 0, invalidRows: 0 });
    expect(await gradeCount(imp)).toBe(100_000);
  }
}, 200_000);

it('respinge 10% rânduri invalide și șterge notele după trei eșecuri în aplicare', async () => {
  const discipline = await make.discipline({ professorId: professor.id });
  const students = await Promise.all(Array.from({ length: 20 }, () => make.student()));
  const rows = students.map(({ matricol }) => csvRow(matricol, discipline.code));
  const invalid = await enqueue([
    ...rows.slice(0, 9),
    csvRow(students[9].matricol, discipline.code, 11),
  ]);
  const fault = await enqueue(rows);
  start({ batchSize: 5, faults: { failAtRow: 8 } });
  await waitForStatus(invalid, 'FAILED');
  expect(invalid).toMatchObject({ invalidRows: 1, failureCode: 'VALIDATION_THRESHOLD_EXCEEDED' });
  expect(await gradeCount(invalid)).toBe(0);
  await waitForStatus(fault, 'FAILED');
  expect(fault).toMatchObject({
    attempts: 3,
    failureCode: 'MAX_ATTEMPTS_EXCEEDED',
    applyCheckpoint: 6,
    appliedRows: 0,
  });
  expect(await gradeCount(fault)).toBe(0);
}, 20_000);

it('reia 100.000 de rânduri după SIGKILL la linia fizică 40.000', async () => {
  const [rows] = await largeCatalog(1);
  const imp = await enqueue(rows);
  child = spawn(process.execPath, [entry], {
    env: {
      ...process.env,
      NODE_ENV: 'test',
      JWT_SECRET: ctx.config.auth.jwtSecret,
      DATABASE_PATH: ctx.db.storage,
      UPLOAD_DIR: ctx.config.upload.dir,
      POLL_INTERVAL_MS: '20',
      LEASE_DURATION_MS: '3000',
      HEARTBEAT_INTERVAL_MS: '500',
      FAULT_CRASH_AT_ROW: '40000',
      FAULT_FAIL_AT_ROW: '',
      FAULT_FAIL_ONCE_AT_ROW: '',
      BATCH_SIZE: '1000',
      LOG_LEVEL: 'silent',
    },
    stdio: 'ignore',
  });
  const [exitCode] = await once(child, 'exit');
  expect(exitCode).not.toBe(0);
  await imp.reload();
  expect(imp).toMatchObject({ status: 'APPLYING', applyCheckpoint: 39001, appliedRows: 39000 });
  start();
  await waitForStatus(imp, 'COMPLETED', 90_000);
  expect(imp).toMatchObject({ appliedRows: 100_000, skippedRows: 0, attempts: 2 });
  expect(await gradeCount(imp)).toBe(100_000);
}, 120_000);

it('creează un singur job pentru două uploaduri secvențiale și cinci concurente', async () => {
  const student = await make.student();
  const discipline = await make.discipline({ professorId: professor.id });
  const agent = request.agent(ctx.app);
  await agent
    .post('/api/auth/login')
    .send({ email: professor.email, password: TEST_PASSWORD })
    .expect(200);
  const csv = Buffer.from(`${HEADER}\n${csvRow(student.matricol, discipline.code)}\n`);
  const key = randomUUID();
  const upload = () =>
    agent.post('/api/imports').set('Idempotency-Key', key).attach('file', csv, 'note.csv');
  await upload().expect(202);
  await upload().expect(200);
  await Promise.all(Array.from({ length: 5 }, () => upload().expect(200)));
  const imports = await ctx.db.models.Import.findAll();
  expect(imports).toHaveLength(1);
  start();
  await waitForStatus(imports[0], 'COMPLETED');
  expect(await gradeCount(imports[0])).toBe(1);
});

it('acceptă exact 5% erori și aplică o singură dată o notă deja prezentă', async () => {
  const discipline = await make.discipline({ professorId: professor.id });
  const foreign = await make.discipline();
  const students = await Promise.all(Array.from({ length: 20 }, () => make.student()));
  const validRows = students.slice(0, 19).map(({ matricol }) => csvRow(matricol, discipline.code));
  const imp = await enqueue([...validRows, csvRow(students[19].matricol, foreign.code)]);
  start({ batchSize: 5 });
  await waitForStatus(imp, 'COMPLETED');
  expect(imp).toMatchObject({ appliedRows: 19, invalidRows: 1, processedRows: 20 });
  expect(await ctx.db.models.RowError.findOne({ where: { importId: imp.id } })).toMatchObject({
    code: 'NOT_DISCIPLINE_OWNER',
    rowNumber: 21,
  });
  const repeat = await enqueue(validRows);
  await waitForStatus(repeat, 'COMPLETED');
  expect(repeat).toMatchObject({ appliedRows: 0, skippedRows: 19 });
  expect(await gradeCount(repeat)).toBe(0);
});

it('clasifică un conflict apărut după validare fără să recalculeze pragul', async () => {
  const student = await make.student();
  const discipline = await make.discipline({ professorId: professor.id });
  const imp = await enqueue([csvRow(student.matricol, discipline.code)]);
  await imp.update({
    status: 'APPLYING',
    validRows: 1,
    validationCheckpoint: 2,
    validatedAt: new Date(),
  });
  await make.grade({
    studentId: student.id,
    disciplineId: discipline.id,
    sessionId: session.id,
    value: 8,
  });
  start();
  await waitForStatus(imp, 'COMPLETED');
  expect(imp).toMatchObject({ appliedRows: 0, validRows: 0, invalidRows: 1, errorCount: 1 });
  expect(await ctx.db.models.RowError.findOne({ where: { importId: imp.id } })).toMatchObject({
    phase: 'APPLY',
    code: 'GRADE_CONFLICT',
    rowNumber: 2,
  });
});

it('eliberează jobul la oprire și păstrează doar loturile confirmate', async () => {
  const discipline = await make.discipline({ professorId: professor.id });
  const students = await Promise.all(Array.from({ length: 4 }, () => make.student()));
  const imp = await enqueue(students.map(({ matricol }) => csvRow(matricol, discipline.code)));
  ctx.db.models.Import.addHook('afterBulkUpdate', 'stop-after-batch', ({ attributes }) => {
    if (attributes.applyCheckpoint === 3) stop.abort();
  });
  start({ batchSize: 2 });
  await waitForStatus(imp, 'APPLYING');
  await vi.waitFor(async () => {
    expect(await imp.reload()).toMatchObject({
      status: 'APPLYING',
      workerId: null,
      leaseUntil: null,
      attempts: 0,
      applyCheckpoint: 3,
      appliedRows: 2,
    });
  });
  await running;
  ctx.db.models.Import.removeHook('afterBulkUpdate', 'stop-after-batch');
  start({ batchSize: 2 });
  await waitForStatus(imp, 'COMPLETED');
  expect(imp).toMatchObject({ attempts: 1, appliedRows: 4, skippedRows: 0 });
  expect(await gradeCount(imp)).toBe(4);
});
