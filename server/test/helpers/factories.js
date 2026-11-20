// Factories minimale pentru teste: câte un obiect valid, cu valori unice, suprascrise după nevoie.
// (Etapa 1b le extinde; seed-ul mare nu se folosește în teste.)
import { randomUUID } from 'node:crypto';
import { IMPORT_STATUS, ROLE, SESSION_TYPE } from '@catalog/shared/constants.js';

let sequence = 0;
const next = () => ++sequence;

export function createFactories({ models }) {
  const { User, Student, Discipline, Session, Import, Grade } = models;

  const user = (overrides = {}) => {
    const n = next();
    return User.create({
      email: `user${n}@example.test`,
      passwordHash: '$2b$12$test.hash.not.a.real.password.hash.for.tests',
      name: `Utilizator ${n}`,
      role: ROLE.PROFESSOR,
      ...overrides,
    });
  };

  const admin = (overrides = {}) => user({ role: ROLE.ADMIN, ...overrides });

  const student = (overrides = {}) => {
    const n = next();
    return Student.create({
      matricol: `IE${String(10000 + n).padStart(5, '0')}`,
      lastName: `Nume${n}`,
      firstName: `Prenume${n}`,
      groupCode: '1051',
      studyYear: 1,
      ...overrides,
    });
  };

  const discipline = async (overrides = {}) => {
    const n = next();
    const professorId = overrides.professorId ?? (await user()).id;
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

  const session = (overrides = {}) => {
    const n = next();
    return Session.create({
      academicYear: `${2000 + n}-${2001 + n}`,
      type: SESSION_TYPE.IARNA,
      startDate: '2026-01-10',
      endDate: '2026-02-10',
      ...overrides,
    });
  };

  /** Import în QUEUED (sau în starea cerută, cu câmpurile cerute de CHECK-uri). */
  const importRow = async (overrides = {}) => {
    const n = next();
    const uploaderId = overrides.uploaderId ?? (await user()).id;
    const status = overrides.status ?? IMPORT_STATUS.QUEUED;
    const now = new Date();
    const final = [IMPORT_STATUS.COMPLETED, IMPORT_STATUS.FAILED, IMPORT_STATUS.CANCELLED];
    return Import.create({
      originalFilename: `note-${n}.csv`,
      storedPath: `uploads/${n}.csv`,
      fileSize: 1024,
      fileHash: n.toString(16).padStart(64, '0'),
      idempotencyKey: randomUUID(),
      delimiter: ',',
      totalRows: 100,
      availableAt: now,
      failureCode: status === IMPORT_STATUS.FAILED ? 'MAX_ATTEMPTS_EXCEEDED' : null,
      finishedAt: final.includes(status) ? now : null,
      ...overrides,
      status,
      uploaderId,
    });
  };

  const grade = async (overrides = {}) => {
    const importId = overrides.importId ?? (await importRow()).id;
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

  return { user, admin, student, discipline, session, import: importRow, grade };
}
