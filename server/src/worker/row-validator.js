import {
  CSV_COLUMNS,
  LIMITS,
  MATRICOL_PATTERN,
  ROLE,
  ROW_ERROR_CODE as CODE,
} from '@catalog/shared/constants.js';
import { normalizeRowValues } from '@catalog/shared/csv.js';
import { APP_TIME_ZONE } from '../time.js';

const calendar = new Intl.DateTimeFormat('sv-SE', { timeZone: APP_TIME_ZONE, dateStyle: 'short' });
export const uploadDay = (date) => calendar.format(date);
export const gradeKey = ({ studentId, disciplineId, sessionId }) =>
  `${studentId}:${disciplineId}:${sessionId}`;
export const sameGrade = (a, b) => a.value === b.value && a.examDate === b.examDate;

export function resolveGrade(values, catalog) {
  const student = catalog.students.get(values.matricol);
  const discipline = catalog.disciplines.get(values.cod_disciplina);
  const session = catalog.sessions.get(values.sesiune);
  if (!student || !discipline || !session) return null;
  return {
    studentId: student.id,
    disciplineId: discipline.id,
    sessionId: session.id,
    value: Number(values.nota),
    examDate: values.data_examen,
  };
}

export function validateRow(row, values, grade, { catalog, uploader, today, seen, existing }) {
  const errors = [];
  function add(code, message, columnName = '') {
    const raw = columnName ? row.values[columnName] : null;
    errors.push({
      rowNumber: row.rowNumber,
      code,
      columnName,
      message,
      rawValue: raw?.slice(0, LIMITS.RAW_VALUE_MAX_LENGTH) ?? null,
    });
  }

  if (!values) {
    add(CODE.WRONG_COLUMN_COUNT, 'Rândul trebuie să aibă exact cinci coloane.');
    return errors;
  }

  for (const column of CSV_COLUMNS) {
    if (!values[column]) add(CODE.REQUIRED, 'Valoarea este obligatorie.', column);
  }
  const { matricol, cod_disciplina: disciplineCode, sesiune, nota, data_examen: examDate } = values;
  if (matricol && !MATRICOL_PATTERN.test(matricol)) {
    add(CODE.INVALID_FORMAT, 'Matricolul trebuie să aibă două litere și cinci cifre.', 'matricol');
  } else if (matricol && !catalog.students.has(matricol)) {
    add(CODE.UNKNOWN_STUDENT, 'Studentul nu există.', 'matricol');
  }

  const discipline = catalog.disciplines.get(disciplineCode);
  if (disciplineCode && !discipline) {
    add(CODE.UNKNOWN_DISCIPLINE, 'Disciplina nu există.', 'cod_disciplina');
  } else if (
    discipline &&
    uploader.role === ROLE.PROFESSOR &&
    discipline.professorId !== uploader.id
  ) {
    add(CODE.NOT_DISCIPLINE_OWNER, 'Profesorul nu este titularul disciplinei.', 'cod_disciplina');
  }

  const session = catalog.sessions.get(sesiune);
  if (sesiune && !session) add(CODE.UNKNOWN_SESSION, 'Sesiunea nu există.', 'sesiune');

  const integer = /^\d+$/.test(nota);
  const value = Number(nota);
  if (nota && !integer) {
    add(CODE.INVALID_FORMAT, 'Nota trebuie să fie un număr întreg.', 'nota');
  } else if (integer && (value < LIMITS.GRADE_MIN || value > LIMITS.GRADE_MAX)) {
    add(CODE.OUT_OF_RANGE, 'Nota trebuie să fie între 1 și 10.', 'nota');
  }

  const date = new Date(examDate);
  const validDate =
    /^\d{4}-\d{2}-\d{2}$/.test(examDate) &&
    !Number.isNaN(date.getTime()) &&
    date.toISOString().slice(0, 10) === examDate;
  if (examDate && !validDate) {
    add(
      CODE.INVALID_FORMAT,
      'Data trebuie să fie o dată validă în formatul YYYY-MM-DD.',
      'data_examen',
    );
  }
  if (validDate && session && (examDate < session.startDate || examDate > session.endDate)) {
    add(CODE.DATE_OUTSIDE_SESSION, 'Data nu se află în intervalul sesiunii.', 'data_examen');
  }
  if (validDate && examDate > today) {
    add(CODE.DATE_IN_FUTURE, 'Data examenului este după ziua încărcării.', 'data_examen');
  }

  if (grade) {
    const key = gradeKey(grade);
    const first = seen.get(key);
    if (first === undefined) seen.set(key, row.rowNumber);
    else add(CODE.DUPLICATE_IN_FILE, `Cheia notei apare deja la linia ${first}.`);
    const prior = existing.get(key);
    if (
      prior &&
      integer &&
      value >= LIMITS.GRADE_MIN &&
      value <= LIMITS.GRADE_MAX &&
      validDate &&
      !sameGrade(prior, grade)
    ) {
      add(CODE.GRADE_CONFLICT, 'În catalog există o notă diferită pentru aceeași cheie.');
    }
  }
  return errors;
}

export function prepareRow(row, catalog) {
  const values = row.values && normalizeRowValues(row.values);
  return { row, values, grade: values && resolveGrade(values, catalog) };
}
