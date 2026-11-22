// Factories pentru teste: câte un obiect valid, cu valori unice, suprascrise după nevoie.
// Testele NU folosesc seed-ul mare (Contracte → „Calitate și instrumente”): își creează exact datele
// de care au nevoie, într-o bază nouă (vezi test-db.js).
//
// Utilizare:
//   const make = createFactories(db);
//   const prof = await make.professor();                   // parola: TEST_PASSWORD
//   const discipline = await make.discipline({ professorId: prof.id });
//   const imp = await make.import({ uploaderId: prof.id, status: 'APPLYING' });
import { randomUUID } from 'node:crypto';
import bcrypt from 'bcryptjs';
import {
  FAILURE_CODE,
  IMPORT_STATUS,
  ROLE,
  ROW_ERROR_PHASE,
  SESSION_TYPE,
  WHOLE_ROW_COLUMN,
} from '@catalog/shared/constants.js';

/** Parola tuturor utilizatorilor creați de factories (dacă nu se cere alta). */
export const TEST_PASSWORD = 'parola-test-123';

// Cost mic doar în teste: un hash bcrypt real (verificabil la login), dar rapid.
const TEST_BCRYPT_COST = 4;
const TEST_PASSWORD_HASH = bcrypt.hashSync(TEST_PASSWORD, TEST_BCRYPT_COST);

const LEASE_MS = 30_000;

let sequence = 0;
const next = () => ++sequence;

const { QUEUED, VALIDATING, APPLYING, COMPLETED, FAILED, CANCELLED } = IMPORT_STATUS;

/**
 * Câmpurile pe care le are în mod normal un import aflat în `status`, ca rândul să respecte
 * CHECK-urile (failure_code doar la FAILED, finished_at doar la stările finale) și să arate ca unul
 * real (lease la VALIDATING / APPLYING, contoare la COMPLETED).
 */
function importStateFields(status, now, totalRows) {
  const leased = {
    workerId: 'test-worker',
    leaseUntil: new Date(now.getTime() + LEASE_MS),
    attempts: 1,
    startedAt: now,
  };
  switch (status) {
    case QUEUED:
      return {};
    case VALIDATING:
      return leased;
    case APPLYING:
      return { ...leased, validatedAt: now, validRows: totalRows };
    case COMPLETED:
      return {
        attempts: 1,
        startedAt: now,
        validatedAt: now,
        finishedAt: now,
        validRows: totalRows,
        appliedRows: totalRows,
      };
    case FAILED:
      return {
        attempts: 1,
        startedAt: now,
        finishedAt: now,
        failureCode: FAILURE_CODE.MAX_ATTEMPTS_EXCEEDED,
        failureMessage: 'Eșec simulat în teste.',
      };
    case CANCELLED:
      return { finishedAt: now };
    default:
      throw new Error(`Stare de import necunoscută în factory: ${status}`);
  }
}

export function createFactories({ models }) {
  const { User, Student, Discipline, Session, Import, Grade, RowError } = models;

  /** Utilizator (implicit profesor). `password` opțional; altfel TEST_PASSWORD. */
  const user = async ({ password, ...overrides } = {}) => {
    const n = next();
    return User.create({
      email: `user${n}@example.test`,
      passwordHash: password ? await bcrypt.hash(password, TEST_BCRYPT_COST) : TEST_PASSWORD_HASH,
      name: `Utilizator ${n}`,
      role: ROLE.PROFESSOR,
      ...overrides,
    });
  };

  const admin = (overrides = {}) => user({ ...overrides, role: ROLE.ADMIN });
  const professor = (overrides = {}) => user({ ...overrides, role: ROLE.PROFESSOR });

  const student = (overrides = {}) => {
    const n = next();
    return Student.create({
      matricol: `IE${10000 + n}`,
      lastName: `Nume${n}`,
      firstName: `Prenume${n}`,
      groupCode: '1051',
      studyYear: 1,
      ...overrides,
    });
  };

  /** Disciplină; fără `professorId`, își creează un profesor titular. */
  const discipline = async (overrides = {}) => {
    const n = next();
    const professorId = overrides.professorId ?? (await professor()).id;
    return Discipline.create({
      code: `D-${n}`,
      name: `Disciplina ${n}`,
      studyYear: 1,
      semester: 1,
      credits: 5,
      ...overrides,
      professorId,
    });
  };

  /** Sesiune încheiată (an universitar unic), ca notele să nu fie DATE_IN_FUTURE. */
  const session = (overrides = {}) => {
    const n = next();
    return Session.create({
      academicYear: `${2000 + (n % 7000)}-${2001 + (n % 7000)}`,
      type: SESSION_TYPE.IARNA,
      startDate: '2026-01-10',
      endDate: '2026-02-10',
      ...overrides,
    });
  };

  /**
   * Import în starea cerută (implicit QUEUED), cu câmpurile coerente pentru acea stare.
   * Fără `uploaderId`, își creează un profesor. Întoarce rândul recitit din baza de date.
   */
  const importRow = async (overrides = {}) => {
    const n = next();
    const uploaderId = overrides.uploaderId ?? (await professor()).id;
    const status = overrides.status ?? QUEUED;
    const totalRows = overrides.totalRows ?? 100;
    const now = new Date();
    const created = await Import.create({
      originalFilename: `note-${n}.csv`,
      storedPath: `uploads/${n}.csv`,
      fileSize: 1024,
      fileHash: n.toString(16).padStart(64, '0'),
      idempotencyKey: randomUUID(),
      delimiter: ',',
      totalRows,
      availableAt: now,
      ...importStateFields(status, now, totalRows),
      ...overrides,
      status,
      uploaderId,
    });
    return created.reload();
  };

  /** Notă; fără chei, își creează studentul, disciplina, sesiunea și importul. */
  const grade = async (overrides = {}) => {
    const importId = overrides.importId ?? (await importRow({ status: COMPLETED })).id;
    return Grade.create({
      studentId: overrides.studentId ?? (await student()).id,
      disciplineId: overrides.disciplineId ?? (await discipline()).id,
      sessionId: overrides.sessionId ?? (await session()).id,
      value: 9,
      examDate: '2026-01-20',
      rowNumber: next() + 1,
      ...overrides,
      importId,
    });
  };

  /** Eroare pe rând; implicit pe tot rândul (column_name = ''), în faza de validare. */
  const rowError = async (overrides = {}) => {
    const importId = overrides.importId ?? (await importRow({ status: VALIDATING })).id;
    return RowError.create({
      rowNumber: next() + 1,
      columnName: WHOLE_ROW_COLUMN,
      code: 'DUPLICATE_IN_FILE',
      message: 'Rândul se repetă în fișier.',
      rawValue: null,
      phase: ROW_ERROR_PHASE.VALIDATION,
      ...overrides,
      importId,
    });
  };

  return {
    user,
    admin,
    professor,
    student,
    discipline,
    session,
    import: importRow,
    grade,
    rowError,
  };
}
