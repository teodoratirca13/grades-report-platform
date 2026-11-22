import bcrypt from 'bcryptjs';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { IMPORT_STATUSES } from '@catalog/shared/constants.js';
import { TEST_PASSWORD, createFactories } from './factories.js';
import { createTestDatabase } from './test-db.js';

let db;
let make;

beforeEach(async () => {
  db = await createTestDatabase();
  make = createFactories(db);
});

afterEach(async () => {
  await db.destroy();
});

describe('factories', () => {
  it('creează utilizatori unici, cu un hash bcrypt real', async () => {
    const [a, b] = [await make.professor(), await make.admin()];
    expect(a.email).not.toBe(b.email);
    expect([a.role, b.role]).toEqual(['PROFESSOR', 'ADMIN']);
    expect(await bcrypt.compare(TEST_PASSWORD, a.passwordHash)).toBe(true);

    const custom = await make.user({ password: 'alta-parola-1' });
    expect(await bcrypt.compare('alta-parola-1', custom.passwordHash)).toBe(true);
  });

  it('leagă disciplina de profesorul dat sau își creează unul', async () => {
    const prof = await make.professor();
    expect((await make.discipline({ professorId: prof.id })).professorId).toBe(prof.id);
    const own = await make.discipline();
    expect((await db.models.User.findByPk(own.professorId)).role).toBe('PROFESSOR');
  });

  it.each(IMPORT_STATUSES)('creează un import valid în starea %s', async (status) => {
    const imp = await make.import({ status });
    expect(imp.status).toBe(status);
    expect(imp.failureCode !== null).toBe(status === 'FAILED');
    expect(imp.finishedAt !== null).toBe(['COMPLETED', 'FAILED', 'CANCELLED'].includes(status));
    expect(imp.workerId !== null).toBe(['VALIDATING', 'APPLYING'].includes(status));
  });

  it('permite suprascrierea câmpurilor importului', async () => {
    const prof = await make.professor();
    const imp = await make.import({
      uploaderId: prof.id,
      status: 'FAILED',
      failureCode: 'MALFORMED_CSV',
      totalRows: 7,
    });
    expect(imp).toMatchObject({ uploaderId: prof.id, failureCode: 'MALFORMED_CSV', totalRows: 7 });
  });

  it('creează note și erori pe rând legate de un import', async () => {
    const grade = await make.grade();
    expect((await db.models.Import.findByPk(grade.importId)).status).toBe('COMPLETED');

    const error = await make.rowError();
    expect(error).toMatchObject({ columnName: '', phase: 'VALIDATION' });
    const withColumn = await make.rowError({
      importId: error.importId,
      columnName: 'nota',
      code: 'OUT_OF_RANGE',
      rawValue: '11',
    });
    expect(withColumn.importId).toBe(error.importId);
  });
});
