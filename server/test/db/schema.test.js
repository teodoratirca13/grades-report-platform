// Schema și setările SQLite. Invarianții sunt verificați cu SQL direct, nu prin modele: trebuie să
// reziste și unei inserări care ocolește Sequelize (Contracte → „Schema bazei de date”).
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { QueryTypes, Transaction } from 'sequelize';
import { inWriteTransaction, withImmediateTransaction } from '../../src/db/transaction.js';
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

const NOW = '2026-11-20 10:00:00.000 +00:00';

/** Rulează SQL direct și întoarce eroarea SQLite (sau null dacă instrucțiunea a reușit). */
async function sqlError(sql, replacements = {}) {
  try {
    await db.sequelize.query(sql, { replacements });
    return null;
  } catch (error) {
    return error.parent ?? error;
  }
}

async function insertGrade(values) {
  const v = {
    studentId: null,
    disciplineId: null,
    sessionId: null,
    value: 9,
    examDate: '2026-01-20',
    importId: null,
    rowNumber: 2,
    ...values,
  };
  return sqlError(
    `INSERT INTO grades (student_id, discipline_id, session_id, value, exam_date, import_id,
                         row_number, created_at)
     VALUES (:studentId, :disciplineId, :sessionId, :value, :examDate, :importId, :rowNumber, '${NOW}')`,
    v,
  );
}

async function gradeKeys() {
  const [student, discipline, session, imp] = await Promise.all([
    make.student(),
    make.discipline(),
    make.session(),
    make.import(),
  ]);
  return {
    studentId: student.id,
    disciplineId: discipline.id,
    sessionId: session.id,
    importId: imp.id,
  };
}

describe('setările SQLite (C1, C2)', () => {
  const pragmas = async (transaction) => {
    const read = async (name) => {
      const row = await db.sequelize.query(`PRAGMA ${name}`, {
        transaction,
        type: QueryTypes.SELECT,
        plain: true,
      });
      return Object.values(row)[0];
    };
    return {
      foreignKeys: await read('foreign_keys'),
      journalMode: await read('journal_mode'),
      busyTimeout: await read('busy_timeout'),
      synchronous: await read('synchronous'),
    };
  };

  it('sunt active pe conexiunea implicită', async () => {
    expect(await pragmas()).toEqual({
      foreignKeys: 1,
      journalMode: 'wal',
      busyTimeout: 5000,
      synchronous: 1, // NORMAL
    });
  });

  it('sunt active și pe conexiunea nouă deschisă pentru fiecare tranzacție', async () => {
    const values = await withImmediateTransaction(db.sequelize, (t) => pragmas(t));
    expect(values).toEqual({
      foreignKeys: 1,
      journalMode: 'wal',
      busyTimeout: 5000,
      synchronous: 1,
    });
  });

  it('tranzacțiile sunt IMMEDIATE implicit', async () => {
    const type = await db.sequelize.transaction(async (t) => t.options.type);
    expect(type).toBe(Transaction.TYPES.IMMEDIATE);
  });

  it('tranzacțiile de scriere simultane se termină fără SQLITE_BUSY (mai multe decât firele libuv)', async () => {
    // 4 fire libuv implicit: fără coada din transaction.js, 5+ BEGIN IMMEDIATE simultane blochează
    // firele în busy_timeout și COMMIT-ul celei care deține lock-ul nu mai poate rula.
    const keys = await gradeKeys();
    const started = Date.now();
    const order = [];
    const results = await Promise.allSettled(
      Array.from({ length: 10 }, (_, i) =>
        withImmediateTransaction(db.sequelize, async (t) => {
          order.push(i);
          await db.models.Student.findByPk(keys.studentId, { transaction: t });
          if (i === 3) throw new Error('eșec simulat');
          return i;
        }),
      ),
    );
    expect(Date.now() - started).toBeLessThan(2000);
    expect(order).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
    // O tranzacție eșuată nu blochează coada pentru cele de după ea.
    expect(results.map((r) => r.status)).toEqual([
      ...Array(3).fill('fulfilled'),
      'rejected',
      ...Array(6).fill('fulfilled'),
    ]);
  });

  it('inWriteTransaction refuză o tranzacție primită care nu e IMMEDIATE', async () => {
    const t = await db.sequelize.transaction({ type: Transaction.TYPES.DEFERRED });
    try {
      await expect(inWriteTransaction(db.sequelize, t, async () => 'ok')).rejects.toThrow(
        /IMMEDIATE/,
      );
    } finally {
      await t.rollback();
    }
  });
});

describe('cheile străine (C1)', () => {
  it('resping o notă pentru un student inexistent', async () => {
    const keys = await gradeKeys();
    const error = await insertGrade({ ...keys, studentId: 999_999 });
    expect(error?.code).toBe('SQLITE_CONSTRAINT');
    expect(error.message).toMatch(/FOREIGN KEY/);
  });

  it('sunt ON DELETE RESTRICT: un utilizator cu importuri nu poate fi șters fizic', async () => {
    const imp = await make.import();
    const error = await sqlError('DELETE FROM users WHERE id = :id', { id: imp.uploaderId });
    expect(error?.message).toMatch(/FOREIGN KEY/);
  });
});

describe('grades', () => {
  it('acceptă o notă validă', async () => {
    expect(await insertGrade(await gradeKeys())).toBeNull();
  });

  it.each([0, 11, -1])('respinge nota %i prin CHECK (I5)', async (value) => {
    const error = await insertGrade({ ...(await gradeKeys()), value });
    expect(error?.message).toMatch(/CHECK constraint failed/);
  });

  it('respinge a doua notă pentru același student, disciplină și sesiune (I4)', async () => {
    const keys = await gradeKeys();
    expect(await insertGrade(keys)).toBeNull();
    const other = await make.import();
    const error = await insertGrade({ ...keys, importId: other.id, value: 7, rowNumber: 3 });
    expect(error?.message).toMatch(/UNIQUE constraint failed: grades.student_id/);
  });

  it('permite aceeași cheie în altă sesiune (restanță)', async () => {
    const keys = await gradeKeys();
    const restante = await make.session({ type: 'RESTANTE' });
    expect(await insertGrade(keys)).toBeNull();
    expect(await insertGrade({ ...keys, sessionId: restante.id, rowNumber: 3 })).toBeNull();
  });

  it('respinge același row_number de două ori în același import', async () => {
    const keys = await gradeKeys();
    const student2 = await make.student();
    expect(await insertGrade(keys)).toBeNull();
    const error = await insertGrade({ ...keys, studentId: student2.id });
    expect(error?.message).toMatch(/UNIQUE constraint failed: grades.import_id, grades.row_number/);
  });
});

describe('imports', () => {
  const insertImport = (values) =>
    sqlError(
      `INSERT INTO imports (uploader_id, original_filename, stored_path, file_size, file_hash,
                            idempotency_key, delimiter, status, total_rows, failure_code,
                            finished_at, valid_rows, invalid_rows, available_at, created_at,
                            updated_at)
       VALUES (:uploaderId, 'note.csv', 'uploads/x.csv', 10, :fileHash, :key, ',', :status,
               :totalRows, :failureCode, :finishedAt, :validRows, :invalidRows,
               '${NOW}', '${NOW}', '${NOW}')`,
      {
        fileHash: 'a'.repeat(64),
        key: crypto.randomUUID(),
        status: 'QUEUED',
        totalRows: 10,
        failureCode: null,
        finishedAt: null,
        validRows: 0,
        invalidRows: 0,
        ...values,
      },
    );

  let uploaderId;
  beforeEach(async () => {
    uploaderId = (await make.user()).id;
  });

  it('acceptă un import QUEUED valid', async () => {
    expect(await insertImport({ uploaderId })).toBeNull();
  });

  it('are failure_code dacă și numai dacă e FAILED', async () => {
    const failedWithoutCode = await insertImport({ uploaderId, status: 'FAILED', finishedAt: NOW });
    expect(failedWithoutCode?.message).toMatch(/CHECK constraint failed/);
    const queuedWithCode = await insertImport({ uploaderId, failureCode: 'MALFORMED_CSV' });
    expect(queuedWithCode?.message).toMatch(/CHECK constraint failed/);
  });

  it('are finished_at dacă și numai dacă e într-o stare finală', async () => {
    const completedWithout = await insertImport({ uploaderId, status: 'COMPLETED' });
    expect(completedWithout?.message).toMatch(/CHECK constraint failed/);
    const queuedWith = await insertImport({ uploaderId, finishedAt: NOW });
    expect(queuedWith?.message).toMatch(/CHECK constraint failed/);
  });

  it('respinge valid_rows + invalid_rows > total_rows și total_rows = 0', async () => {
    const tooMany = await insertImport({ uploaderId, validRows: 8, invalidRows: 3 });
    expect(tooMany?.message).toMatch(/CHECK constraint failed/);
    expect((await insertImport({ uploaderId, totalRows: 0 }))?.message).toMatch(/CHECK/);
  });

  it('respinge o stare sau un cod de eșec necunoscut', async () => {
    expect((await insertImport({ uploaderId, status: 'DONE' }))?.message).toMatch(/CHECK/);
    const badCode = await insertImport({
      uploaderId,
      status: 'FAILED',
      failureCode: 'OOPS',
      finishedAt: NOW,
    });
    expect(badCode?.message).toMatch(/CHECK/);
  });

  it('respinge aceeași cheie de idempotență pentru același utilizator', async () => {
    const key = crypto.randomUUID();
    expect(await insertImport({ uploaderId, key })).toBeNull();
    const error = await insertImport({ uploaderId, key, fileHash: 'b'.repeat(64) });
    expect(error?.message).toMatch(/UNIQUE constraint failed: imports.uploader_id, imports.idem/);
  });

  describe('indexul unic parțial pe file_hash (D6)', () => {
    it('respinge același fișier cât timp primul import nu e anulat', async () => {
      expect(await insertImport({ uploaderId })).toBeNull();
      const error = await insertImport({ uploaderId });
      expect(error?.message).toMatch(/UNIQUE constraint failed: imports.uploader_id, imports.file/);
    });

    it('permite reimportul după anulare', async () => {
      expect(await insertImport({ uploaderId, status: 'CANCELLED', finishedAt: NOW })).toBeNull();
      expect(await insertImport({ uploaderId })).toBeNull();
    });

    it('nu e afectat de anularea unui import ulterior: tot un singur import activ', async () => {
      expect(await insertImport({ uploaderId, status: 'COMPLETED', finishedAt: NOW })).toBeNull();
      expect((await insertImport({ uploaderId }))?.message).toMatch(/UNIQUE/);
    });

    it('permite același fișier la utilizatori diferiți', async () => {
      const other = await make.user();
      expect(await insertImport({ uploaderId })).toBeNull();
      expect(await insertImport({ uploaderId: other.id })).toBeNull();
    });
  });
});

describe('row_errors (C5)', () => {
  const insertError = (importId, column) =>
    sqlError(
      `INSERT INTO row_errors (import_id, row_number, column_name, code, message, phase, created_at)
       VALUES (:importId, 5, :column, 'DUPLICATE_IN_FILE', 'Duplicat', 'VALIDATION', '${NOW}')`,
      { importId, column },
    );

  it("respinge aceeași eroare pe tot rândul de două ori (column_name = '')", async () => {
    const imp = await make.import();
    expect(await insertError(imp.id, '')).toBeNull();
    expect((await insertError(imp.id, ''))?.message).toMatch(/UNIQUE constraint failed/);
  });

  it('respinge column_name NULL și coduri de eroare necunoscute', async () => {
    const imp = await make.import();
    expect((await insertError(imp.id, null))?.message).toMatch(/NOT NULL/);
    const unknownCode = await sqlError(
      `INSERT INTO row_errors (import_id, row_number, code, message, phase, created_at)
       VALUES (:id, 2, 'SOMETHING', 'x', 'VALIDATION', '${NOW}')`,
      { id: imp.id },
    );
    expect(unknownCode?.message).toMatch(/CHECK/);
  });
});

describe('celelalte tabele', () => {
  it('students: matricolul trebuie să aibă formatul IE10234', async () => {
    const error = await sqlError(
      `INSERT INTO students (matricol, last_name, first_name, group_code, study_year, created_at,
                             updated_at)
       VALUES ('ie10234', 'A', 'B', '1051', 1, '${NOW}', '${NOW}')`,
    );
    expect(error?.message).toMatch(/CHECK/);
  });

  it('sessions: codul e anul universitar + tipul, iar sfârșitul nu e înaintea începutului', async () => {
    const insertSession = (code, start, end) =>
      sqlError(
        `INSERT INTO sessions (code, academic_year, type, start_date, end_date, created_at,
                               updated_at)
         VALUES (:code, '2026-2027', 'IARNA', :start, :end, '${NOW}', '${NOW}')`,
        { code, start, end },
      );
    expect((await insertSession('2026-2027-VARA', '2027-01-10', '2027-02-10'))?.message).toMatch(
      /CHECK/,
    );
    expect((await insertSession('2026-2027-IARNA', '2027-02-10', '2027-01-10'))?.message).toMatch(
      /CHECK/,
    );
    expect(await insertSession('2026-2027-IARNA', '2027-01-10', '2027-02-10')).toBeNull();
  });

  it('notifications: o singură notificare per import și rulare', async () => {
    const imp = await make.import();
    const insert = () =>
      sqlError(
        `INSERT INTO notifications (import_id, run_number, status, payload, next_attempt_at,
                                    created_at, updated_at)
         VALUES (:id, 1, 'PENDING', '{}', '${NOW}', '${NOW}', '${NOW}')`,
        { id: imp.id },
      );
    expect(await insert()).toBeNull();
    expect((await insert())?.message).toMatch(/UNIQUE/);
  });
});

describe('normalizarea din modele', () => {
  it('salvează emailul cu litere mici, matricolul și codul cu majuscule', async () => {
    const user = await make.user({ email: '  Ana.Pop@Example.TEST ' });
    const student = await make.student({ matricol: ' ie10999 ' });
    const discipline = await make.discipline({ code: ' tw-3 ' });
    expect(user.email).toBe('ana.pop@example.test');
    expect(student.matricol).toBe('IE10999');
    expect(discipline.code).toBe('TW-3');
  });

  it('calculează codul sesiunii pe server', async () => {
    const session = await make.session({ academicYear: '2026-2027', type: 'vara' });
    expect(session.code).toBe('2026-2027-VARA');
  });

  it('întoarce coloanele în camelCase, cu datele ca Date', async () => {
    const imp = await make.import();
    const fresh = await db.models.Import.findByPk(imp.id);
    expect(fresh.uploaderId).toBe(imp.uploaderId);
    expect(fresh.availableAt).toBeInstanceOf(Date);
    expect(fresh.createdAt).toBeInstanceOf(Date);
  });
});
