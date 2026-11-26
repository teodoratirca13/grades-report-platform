// Serializerul importului (Contracte → „Obiectul import”): progresul calculat din processed_rows,
// canCancel / canRetry și câmpurile interne care nu apar niciodată.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  importProgress,
  serializeImport,
  uploaderInclude,
} from '../../src/api/serializers/import.js';
import { createFactories } from '../helpers/factories.js';
import { createTestDatabase } from '../helpers/test-db.js';

let db;
let make;

beforeEach(async () => {
  db = await createTestDatabase();
  make = createFactories(db);
});

afterEach(async () => {
  await db.destroy();
});

const load = (id) => db.models.Import.findByPk(id, { include: [uploaderInclude(db.models.User)] });
const actor = (user) => ({ id: user.id, role: user.role });

describe('importProgress', () => {
  const base = { totalRows: 1000, validRows: 900, processedRows: 300 };

  it('în VALIDATING: done = rânduri validate, total = totalRows', () => {
    expect(importProgress({ ...base, status: 'VALIDATING' })).toEqual({
      phase: 'VALIDATING',
      done: 300,
      total: 1000,
    });
  });

  it('în APPLYING: done = rânduri procesate în aplicare, total = validRows', () => {
    expect(importProgress({ ...base, status: 'APPLYING' })).toEqual({
      phase: 'APPLYING',
      done: 300,
      total: 900,
    });
  });

  it('e null în QUEUED și în stările finale', () => {
    for (const status of ['QUEUED', 'COMPLETED', 'FAILED', 'CANCELLED']) {
      expect(importProgress({ ...base, status })).toBeNull();
    }
  });

  it('nu trece niciodată de 100%', () => {
    expect(importProgress({ ...base, status: 'APPLYING', processedRows: 950 })).toEqual({
      phase: 'APPLYING',
      done: 900,
      total: 900,
    });
  });
});

describe('serializeImport', () => {
  it('produce exact câmpurile din contract, fără cele interne', async () => {
    const prof = await make.professor({ name: 'Ionescu Dan' });
    const imp = await make.import({
      uploaderId: prof.id,
      status: 'APPLYING',
      totalRows: 100,
      validRows: 95,
      invalidRows: 5,
      processedRows: 40,
      appliedRows: 38,
      skippedRows: 2,
      errorCount: 7,
    });

    const body = serializeImport(await load(imp.id), actor(prof));

    expect(Object.keys(body).sort()).toEqual(
      [
        'id',
        'status',
        'originalFilename',
        'fileSize',
        'uploader',
        'runNumber',
        'totalRows',
        'progress',
        'validRows',
        'invalidRows',
        'skippedRows',
        'appliedRows',
        'errorCount',
        'attempts',
        'failureCode',
        'failureMessage',
        'createdAt',
        'startedAt',
        'validatedAt',
        'finishedAt',
        'canCancel',
        'canRetry',
      ].sort(),
    );
    expect(body).toMatchObject({
      uploader: { id: prof.id, name: 'Ionescu Dan' },
      progress: { phase: 'APPLYING', done: 40, total: 95 },
      validRows: 95,
      invalidRows: 5,
      skippedRows: 2,
      appliedRows: 38,
      errorCount: 7,
      canCancel: false,
      canRetry: false,
    });
    expect(body.startedAt).toBe(imp.startedAt.toISOString());
    expect(body.finishedAt).toBeNull();
  });

  it('canCancel: QUEUED / VALIDATING, doar pentru proprietar sau admin', async () => {
    const owner = await make.professor();
    const other = await make.professor();
    const admin = await make.admin();
    for (const status of ['QUEUED', 'VALIDATING']) {
      const imp = await load((await make.import({ uploaderId: owner.id, status })).id);
      expect(serializeImport(imp, actor(owner)).canCancel).toBe(true);
      expect(serializeImport(imp, actor(admin)).canCancel).toBe(true);
      expect(serializeImport(imp, actor(other)).canCancel).toBe(false);
    }
    for (const status of ['APPLYING', 'COMPLETED', 'FAILED', 'CANCELLED']) {
      const imp = await load((await make.import({ uploaderId: owner.id, status })).id);
      expect(serializeImport(imp, actor(owner)).canCancel).toBe(false);
    }
  });

  it('canRetry: doar FAILED cu cod retryable', async () => {
    const owner = await make.professor();
    const retryable = await load(
      (await make.import({ uploaderId: owner.id, status: 'FAILED' })).id,
    );
    const definitive = await load(
      (
        await make.import({
          uploaderId: owner.id,
          status: 'FAILED',
          failureCode: 'VALIDATION_THRESHOLD_EXCEEDED',
        })
      ).id,
    );
    expect(serializeImport(retryable, actor(owner))).toMatchObject({
      canRetry: true,
      failureCode: 'MAX_ATTEMPTS_EXCEEDED',
      progress: null,
    });
    expect(serializeImport(definitive, actor(owner)).canRetry).toBe(false);
    expect(serializeImport(retryable, actor(await make.professor())).canRetry).toBe(false);
  });

  it('refuză un import încărcat fără uploader', async () => {
    const imp = await make.import();
    expect(() => serializeImport(imp, { id: 1, role: 'ADMIN' })).toThrow(TypeError);
  });
});

describe('serializerele de administrare', () => {
  it('serializeDiscipline cere disciplina încărcată cu titularul (include: professor)', async () => {
    const { serializeDiscipline } = await import('../../src/api/serializers/admin.js');
    expect(() => serializeDiscipline({ id: 1, code: 'TW-3' })).toThrow(TypeError);
  });
});
