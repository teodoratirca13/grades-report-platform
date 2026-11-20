import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { FAILURE_CODE, IMPORT_STATUS, ROLE } from '@catalog/shared/constants.js';
import { withImmediateTransaction } from '../../src/db/transaction.js';
import { InvalidTransitionError, NotFoundError, NotRetryableError } from '../../src/errors.js';
import {
  canCancel,
  canRetry,
  createImportStateService,
} from '../../src/services/import-state-service.js';
import { createFactories } from '../helpers/factories.js';
import { createTestDatabase } from '../helpers/test-db.js';

const { QUEUED, VALIDATING, APPLYING, COMPLETED, FAILED, CANCELLED } = IMPORT_STATUS;
const LEASE_MS = 30_000;
const MAX_ATTEMPTS = 3;
const WORKER = 'host-1-1000';
const OTHER_WORKER = 'host-2-2000';

let db;
let make;
let service;
let owner;

/** Ceas de test: fiecare apel la tick() avansează cu o secundă, ca datele să fie diferite. */
let clock;
const tick = (ms = 1000) => (clock = new Date(clock.getTime() + ms));

beforeEach(async () => {
  db = await createTestDatabase();
  make = createFactories(db);
  service = createImportStateService(db);
  owner = await make.user();
  clock = new Date('2026-11-20T10:00:00.000Z');
});

afterEach(async () => {
  await db.destroy();
});

const newImport = (overrides = {}) =>
  service.createQueued(
    {
      uploaderId: owner.id,
      originalFilename: 'note.csv',
      storedPath: 'uploads/tmp.csv',
      fileSize: 2048,
      fileHash: crypto.randomUUID().replaceAll('-', '').padEnd(64, '0'),
      idempotencyKey: crypto.randomUUID(),
      delimiter: ';',
      totalRows: 100,
      ...overrides,
    },
    { now: clock },
  );

const claim = (workerId = WORKER) =>
  service.claimNext({
    workerId,
    leaseDurationMs: LEASE_MS,
    maxAttempts: MAX_ATTEMPTS,
    now: tick(),
  });

async function validatingImport() {
  const imp = await newImport();
  const claimed = await claim();
  expect(claimed.id).toBe(imp.id);
  return claimed;
}

async function applyingImport(counters = { validRows: 95, invalidRows: 5, errorCount: 6 }) {
  const imp = await validatingImport();
  return service.startApplying(imp.id, { workerId: WORKER, counters, now: tick() });
}

const reload = (imp) => db.models.Import.findByPk(imp.id);
const notificationsOf = (imp) =>
  db.models.Notification.findAll({ where: { importId: imp.id }, order: [['runNumber', 'ASC']] });

/** Expiră lease-ul unui job, ca la un worker oprit brusc. */
const expireLease = (imp) =>
  db.models.Import.update({ leaseUntil: new Date(clock.getTime() - 1) }, { where: { id: imp.id } });

describe('T1 — createQueued', () => {
  it('creează importul în QUEUED, disponibil imediat', async () => {
    const imp = await newImport();
    expect(imp).toMatchObject({
      status: QUEUED,
      runNumber: 1,
      attempts: 0,
      processedRows: 0,
      totalRows: 100,
      delimiter: ';',
      workerId: null,
      finishedAt: null,
    });
    expect(imp.availableAt).toEqual(clock);
  });
});

describe('T2 / T3 / T6 — claimNext', () => {
  it('T2: preia un import QUEUED și îl trece în VALIDATING', async () => {
    const imp = await newImport();
    const claimed = await claim();
    expect(claimed).toMatchObject({
      id: imp.id,
      status: VALIDATING,
      workerId: WORKER,
      attempts: 1,
    });
    expect(claimed.startedAt).toEqual(clock);
    expect(claimed.leaseUntil).toEqual(new Date(clock.getTime() + LEASE_MS));
  });

  it('întoarce null când nu există joburi disponibile', async () => {
    expect(await claim()).toBeNull();
    await newImport();
    await claim();
    expect(await claim(OTHER_WORKER)).toBeNull(); // lease-ul primului worker e încă valabil
  });

  it('nu preia un job înainte de available_at (backoff)', async () => {
    const imp = await newImport();
    await db.models.Import.update(
      { availableAt: new Date(clock.getTime() + 60_000) },
      { where: { id: imp.id } },
    );
    expect(await claim()).toBeNull();
  });

  it('preia joburile în ordinea creării', async () => {
    const first = await newImport();
    tick();
    const second = await newImport();
    expect((await claim()).id).toBe(first.id);
    expect((await claim()).id).toBe(second.id);
  });

  it('T3: repreia un VALIDATING cu lease expirat, păstrând started_at', async () => {
    const imp = await validatingImport();
    const firstStart = imp.startedAt;
    await expireLease(imp);
    const reclaimed = await claim(OTHER_WORKER);
    expect(reclaimed).toMatchObject({
      id: imp.id,
      status: VALIDATING,
      workerId: OTHER_WORKER,
      attempts: 2,
    });
    expect(reclaimed.startedAt).toEqual(firstStart);
  });

  it('T6: repreia un APPLYING cu lease eliberat', async () => {
    const imp = await applyingImport();
    await db.models.Import.update({ workerId: null, leaseUntil: null }, { where: { id: imp.id } });
    const reclaimed = await claim(OTHER_WORKER);
    expect(reclaimed).toMatchObject({ id: imp.id, status: APPLYING, attempts: 2 });
  });

  it('nu repreia un job care a atins numărul maxim de încercări', async () => {
    const imp = await validatingImport();
    await db.models.Import.update(
      { attempts: MAX_ATTEMPTS, leaseUntil: null },
      { where: { id: imp.id } },
    );
    expect(await claim()).toBeNull();
  });
});

describe('T4 — startApplying', () => {
  it('trece în APPLYING, salvează contoarele și resetează progresul', async () => {
    const imp = await validatingImport();
    const applying = await service.startApplying(imp.id, {
      workerId: WORKER,
      counters: {
        processedRows: 100,
        validationCheckpoint: 101,
        validRows: 95,
        invalidRows: 5,
        errorCount: 7,
      },
      now: tick(),
    });
    expect(applying).toMatchObject({
      status: APPLYING,
      processedRows: 0,
      applyCheckpoint: 0,
      validationCheckpoint: 101,
      validRows: 95,
      invalidRows: 5,
      errorCount: 7,
      workerId: WORKER,
    });
    expect(applying.validatedAt).toEqual(clock);
    expect(applying.updatedAt).toEqual(clock);
  });

  it('refuză un worker care nu mai deține jobul', async () => {
    const imp = await validatingImport();
    await expect(
      service.startApplying(imp.id, { workerId: OTHER_WORKER, now: tick() }),
    ).rejects.toBeInstanceOf(InvalidTransitionError);
    expect((await reload(imp)).status).toBe(VALIDATING);
  });

  it('refuză un import care nu e în VALIDATING', async () => {
    const imp = await newImport();
    const error = await service
      .startApplying(imp.id, { workerId: WORKER, now: tick() })
      .catch((e) => e);
    expect(error).toBeInstanceOf(InvalidTransitionError);
    expect(error).toMatchObject({ status: 409, code: 'INVALID_TRANSITION', from: QUEUED });
  });

  it('refuză contoare necunoscute', async () => {
    const imp = await validatingImport();
    await expect(
      service.startApplying(imp.id, { workerId: WORKER, counters: { status: 'X' } }),
    ).rejects.toThrow(/Contoare necunoscute/);
  });

  it('întoarce NOT_FOUND pentru un import inexistent', async () => {
    await expect(
      service.startApplying(999, { workerId: WORKER, now: tick() }),
    ).rejects.toBeInstanceOf(NotFoundError);
  });
});

describe('T5 — failValidation', () => {
  it('trece în FAILED, eliberează lease-ul și creează notificarea', async () => {
    const imp = await validatingImport();
    const failed = await service.failValidation(imp.id, {
      workerId: WORKER,
      failureCode: FAILURE_CODE.VALIDATION_THRESHOLD_EXCEEDED,
      failureMessage: '12% rânduri invalide',
      counters: { validRows: 88, invalidRows: 12, processedRows: 100 },
      now: tick(),
    });
    expect(failed).toMatchObject({
      status: FAILED,
      failureCode: FAILURE_CODE.VALIDATION_THRESHOLD_EXCEEDED,
      failureMessage: '12% rânduri invalide',
      invalidRows: 12,
      workerId: null,
      leaseUntil: null,
    });
    expect(failed.finishedAt).toEqual(clock);

    const [notification] = await notificationsOf(imp);
    expect(notification).toMatchObject({ status: 'PENDING', runNumber: 1, attempts: 0 });
    expect(notification.payload).toEqual({
      importId: imp.id,
      runNumber: 1,
      status: FAILED,
      totalRows: 100,
      appliedRows: 0,
      skippedRows: 0,
      invalidRows: 12,
      failureCode: FAILURE_CODE.VALIDATION_THRESHOLD_EXCEEDED,
      finishedAt: clock.toISOString(),
    });
  });

  it('acceptă doar codurile de eșec ale validării', async () => {
    const imp = await validatingImport();
    await expect(
      service.failValidation(imp.id, {
        workerId: WORKER,
        failureCode: FAILURE_CODE.MAX_ATTEMPTS_EXCEEDED,
      }),
    ).rejects.toThrow(/nepermis/);
  });
});

describe('T7 — complete', () => {
  it('trece în COMPLETED în aceeași tranzacție cu ultimul lot', async () => {
    const imp = await applyingImport();
    const [student, discipline, session] = await Promise.all([
      make.student(),
      make.discipline(),
      make.session(),
    ]);

    const completed = await withImmediateTransaction(db.sequelize, async (transaction) => {
      await db.models.Grade.create(
        {
          studentId: student.id,
          disciplineId: discipline.id,
          sessionId: session.id,
          value: 10,
          examDate: '2026-01-20',
          importId: imp.id,
          rowNumber: 2,
        },
        { transaction },
      );
      return service.complete(imp.id, {
        workerId: WORKER,
        counters: { appliedRows: 94, skippedRows: 1, processedRows: 95, applyCheckpoint: 101 },
        now: tick(),
        transaction,
      });
    });

    expect(completed).toMatchObject({
      status: COMPLETED,
      appliedRows: 94,
      skippedRows: 1,
      workerId: null,
      leaseUntil: null,
    });
    const [notification] = await notificationsOf(imp);
    expect(notification.payload).toMatchObject({ status: COMPLETED, appliedRows: 94 });
  });

  it('la eșecul tranziției, lotul se anulează (rollback) împreună cu ea', async () => {
    const imp = await applyingImport();
    const keys = {
      studentId: (await make.student()).id,
      disciplineId: (await make.discipline()).id,
      sessionId: (await make.session()).id,
    };
    await expect(
      withImmediateTransaction(db.sequelize, async (transaction) => {
        await db.models.Grade.create(
          { ...keys, value: 8, examDate: '2026-01-20', importId: imp.id, rowNumber: 2 },
          { transaction },
        );
        return service.complete(imp.id, { workerId: OTHER_WORKER, now: tick(), transaction });
      }),
    ).rejects.toBeInstanceOf(InvalidTransitionError);
    expect(await db.models.Grade.count({ where: { importId: imp.id } })).toBe(0);
    expect(await notificationsOf(imp)).toHaveLength(0);
  });
});

describe('T8 — failApplying', () => {
  it('șterge notele importului și trece în FAILED cu FILE_NOT_FOUND', async () => {
    const imp = await applyingImport();
    await make.grade({ importId: imp.id });
    await make.grade({ importId: imp.id });
    const other = await make.grade();

    const failed = await service.failApplying(imp.id, {
      workerId: WORKER,
      counters: { appliedRows: 2 },
      now: tick(),
    });
    expect(failed).toMatchObject({
      status: FAILED,
      failureCode: FAILURE_CODE.FILE_NOT_FOUND,
      appliedRows: 0,
      workerId: null,
    });
    expect(await db.models.Grade.count({ where: { importId: imp.id } })).toBe(0);
    expect(await db.models.Grade.findByPk(other.id)).not.toBeNull();
    expect(await notificationsOf(imp)).toHaveLength(1);
  });
});

describe('T9 — failExhausted', () => {
  it('trece în FAILED joburile cu lease expirat și attempts >= max, ștergând notele', async () => {
    const applying = await applyingImport();
    await make.grade({ importId: applying.id });
    tick();
    const validating = await newImport();
    await claim();
    const stillLeased = await newImport();
    await claim();

    await db.models.Import.update(
      { attempts: MAX_ATTEMPTS },
      { where: { id: [applying.id, validating.id, stillLeased.id] } },
    );
    await expireLease(applying);
    await expireLease(validating);

    const failed = await service.failExhausted({ maxAttempts: MAX_ATTEMPTS, now: tick() });
    expect(failed.map((imp) => imp.id).sort()).toEqual([applying.id, validating.id].sort());
    for (const imp of failed) {
      expect(imp).toMatchObject({
        status: FAILED,
        failureCode: FAILURE_CODE.MAX_ATTEMPTS_EXCEEDED,
        workerId: null,
        leaseUntil: null,
        appliedRows: 0,
      });
      expect(await notificationsOf(imp)).toHaveLength(1);
    }
    expect(await db.models.Grade.count({ where: { importId: applying.id } })).toBe(0);
    expect((await reload(stillLeased)).status).toBe(VALIDATING);
  });

  it('nu atinge joburile care mai au încercări', async () => {
    const imp = await validatingImport();
    await expireLease(imp);
    expect(await service.failExhausted({ maxAttempts: MAX_ATTEMPTS, now: tick() })).toEqual([]);
    expect((await reload(imp)).status).toBe(VALIDATING);
  });
});

describe('T10 — cancel', () => {
  it.each([QUEUED, VALIDATING])('anulează un import în %s și creează notificarea', async (from) => {
    const imp = from === QUEUED ? await newImport() : await validatingImport();
    const cancelled = await service.cancel(imp.id, { actor: owner, now: tick() });
    expect(cancelled).toMatchObject({ status: CANCELLED, workerId: null, leaseUntil: null });
    expect(cancelled.finishedAt).toEqual(clock);
    expect(await notificationsOf(imp)).toHaveLength(1);
  });

  it('workerul nu mai poate scrie pe un import anulat', async () => {
    const imp = await validatingImport();
    await service.cancel(imp.id, { actor: owner, now: tick() });
    await expect(
      service.startApplying(imp.id, { workerId: WORKER, now: tick() }),
    ).rejects.toMatchObject({ code: 'INVALID_TRANSITION', from: CANCELLED });
  });

  it('e idempotentă: un import deja CANCELLED rămâne neschimbat', async () => {
    const imp = await newImport();
    const first = await service.cancel(imp.id, { actor: owner, now: tick() });
    const second = await service.cancel(imp.id, { actor: owner, now: tick() });
    expect(second.status).toBe(CANCELLED);
    expect(second.finishedAt).toEqual(first.finishedAt);
    expect(await notificationsOf(imp)).toHaveLength(1);
  });

  it('refuză anularea în APPLYING (409)', async () => {
    const imp = await applyingImport();
    await expect(service.cancel(imp.id, { actor: owner, now: tick() })).rejects.toMatchObject({
      status: 409,
      code: 'INVALID_TRANSITION',
    });
  });

  it.each([COMPLETED, FAILED])('refuză anularea în %s', async (status) => {
    const imp = await make.import({ uploaderId: owner.id, status });
    await expect(service.cancel(imp.id, { actor: owner })).rejects.toBeInstanceOf(
      InvalidTransitionError,
    );
  });

  it('dă 404 pentru importul altui profesor (I7), dar permite adminului', async () => {
    const imp = await newImport();
    const otherProfessor = await make.user();
    await expect(service.cancel(imp.id, { actor: otherProfessor })).rejects.toBeInstanceOf(
      NotFoundError,
    );
    const admin = await make.admin();
    expect((await service.cancel(imp.id, { actor: admin })).status).toBe(CANCELLED);
  });

  it('dă 404 pentru un import inexistent', async () => {
    await expect(service.cancel(12345, { actor: owner })).rejects.toBeInstanceOf(NotFoundError);
  });

  it('într-o cursă cu workerul (T4 vs T10), exact una dintre tranziții reușește', async () => {
    const imp = await validatingImport();
    const results = await Promise.allSettled([
      service.cancel(imp.id, { actor: owner, now: tick() }),
      service.startApplying(imp.id, { workerId: WORKER, now: tick() }),
    ]);
    const fulfilled = results.filter((r) => r.status === 'fulfilled');
    const rejected = results.filter((r) => r.status === 'rejected');
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect(rejected[0].reason).toBeInstanceOf(InvalidTransitionError);
    expect([CANCELLED, APPLYING]).toContain((await reload(imp)).status);
  });
});

describe('T11 — retry', () => {
  async function exhaustedImport() {
    const imp = await applyingImport();
    await db.models.RowError.create({
      importId: imp.id,
      rowNumber: 7,
      code: 'REQUIRED',
      columnName: 'nota',
      message: 'Nota lipsește.',
      phase: 'VALIDATION',
    });
    await db.models.Import.update({ attempts: MAX_ATTEMPTS }, { where: { id: imp.id } });
    await expireLease(imp);
    const [failed] = await service.failExhausted({ maxAttempts: MAX_ATTEMPTS, now: tick() });
    return failed;
  }

  it('reia de la zero un import eșuat cu MAX_ATTEMPTS_EXCEEDED (D7)', async () => {
    const imp = await exhaustedImport();
    const queued = await service.retry(imp.id, { actor: owner, now: tick() });
    expect(queued).toMatchObject({
      status: QUEUED,
      runNumber: 2,
      attempts: 0,
      processedRows: 0,
      validationCheckpoint: 0,
      applyCheckpoint: 0,
      validRows: 0,
      invalidRows: 0,
      skippedRows: 0,
      appliedRows: 0,
      errorCount: 0,
      failureCode: null,
      failureMessage: null,
      startedAt: null,
      validatedAt: null,
      finishedAt: null,
      workerId: null,
      leaseUntil: null,
    });
    expect(queued.availableAt).toEqual(clock);
    expect(await db.models.RowError.count({ where: { importId: imp.id } })).toBe(0);
  });

  it('noua rulare primește propria notificare', async () => {
    const imp = await exhaustedImport();
    await service.retry(imp.id, { actor: owner, now: tick() });
    const claimed = await claim();
    await service.failValidation(claimed.id, {
      workerId: WORKER,
      failureCode: FAILURE_CODE.MALFORMED_CSV,
      now: tick(),
    });
    const notifications = await notificationsOf(imp);
    expect(notifications.map((n) => n.runNumber)).toEqual([1, 2]);
    expect(notifications[1].payload).toMatchObject({ runNumber: 2, failureCode: 'MALFORMED_CSV' });
  });

  it.each([
    FAILURE_CODE.VALIDATION_THRESHOLD_EXCEEDED,
    FAILURE_CODE.MALFORMED_CSV,
    FAILURE_CODE.FILE_NOT_FOUND,
  ])('refuză retry pentru eșecul definitiv %s (NOT_RETRYABLE)', async (failureCode) => {
    const imp = await make.import({ uploaderId: owner.id, status: FAILED, failureCode });
    await expect(service.retry(imp.id, { actor: owner })).rejects.toBeInstanceOf(NotRetryableError);
  });

  it('refuză retry pentru un import care nu e FAILED (INVALID_TRANSITION)', async () => {
    const imp = await newImport();
    await expect(service.retry(imp.id, { actor: owner })).rejects.toMatchObject({
      status: 409,
      code: 'INVALID_TRANSITION',
    });
  });

  it('dă 404 pentru importul altui profesor', async () => {
    const imp = await exhaustedImport();
    await expect(service.retry(imp.id, { actor: await make.user() })).rejects.toBeInstanceOf(
      NotFoundError,
    );
  });
});

describe('canCancel / canRetry', () => {
  const admin = { id: 1, role: ROLE.ADMIN };
  const prof = { id: 2, role: ROLE.PROFESSOR };
  const otherProf = { id: 3, role: ROLE.PROFESSOR };
  const imp = (status, failureCode = null) => ({ uploaderId: prof.id, status, failureCode });

  it('canCancel: QUEUED sau VALIDATING, pentru proprietar sau admin', () => {
    expect(canCancel(imp(QUEUED), prof)).toBe(true);
    expect(canCancel(imp(VALIDATING), admin)).toBe(true);
    expect(canCancel(imp(VALIDATING), otherProf)).toBe(false);
    for (const status of [APPLYING, COMPLETED, FAILED, CANCELLED]) {
      expect(canCancel(imp(status), prof)).toBe(false);
    }
    expect(canCancel(imp(QUEUED), null)).toBe(false);
  });

  it('canRetry: FAILED cu cod retryable, pentru proprietar sau admin', () => {
    expect(canRetry(imp(FAILED, 'MAX_ATTEMPTS_EXCEEDED'), prof)).toBe(true);
    expect(canRetry(imp(FAILED, 'MAX_ATTEMPTS_EXCEEDED'), admin)).toBe(true);
    expect(canRetry(imp(FAILED, 'MAX_ATTEMPTS_EXCEEDED'), otherProf)).toBe(false);
    expect(canRetry(imp(FAILED, 'MALFORMED_CSV'), prof)).toBe(false);
    expect(canRetry(imp(COMPLETED), prof)).toBe(false);
  });
});
