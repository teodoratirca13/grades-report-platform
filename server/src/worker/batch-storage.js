import { QueryTypes } from 'sequelize';
import { toSqlDate } from '../db/index.js';
import { gradeKey } from './row-validator.js';

export async function findGrades(sequelize, grades, transaction) {
  const keys = [...new Map(grades.map((grade) => [gradeKey(grade), grade])).values()];
  if (!keys.length) return new Map();
  const rows = await sequelize.query(
    `SELECT student_id AS studentId, discipline_id AS disciplineId, session_id AS sessionId,
            value, exam_date AS examDate, import_id AS importId, row_number AS rowNumber
       FROM grades
      WHERE (student_id, discipline_id, session_id) IN (VALUES ${keys.map(() => '(?,?,?)').join(',')})`,
    {
      replacements: keys.flatMap((g) => [g.studentId, g.disciplineId, g.sessionId]),
      transaction,
      type: QueryTypes.SELECT,
    },
  );
  return new Map(rows.map((grade) => [gradeKey(grade), grade]));
}

export async function insertGrades(sequelize, importId, candidates, now, transaction) {
  if (!candidates.length) return new Set();
  // Pentru INSERT INTO la începutul instrucțiunii, Sequelize SQLite apelează run(), care
  // pierde rândurile din RETURNING. CTE-ul păstrează interogarea pe calea SELECT/all().
  const rows = await sequelize.query(
    `WITH batch (student_id, discipline_id, session_id, value, exam_date, import_id, row_number, created_at) AS (
       VALUES ${candidates.map(() => '(?,?,?,?,?,?,?,?)').join(',')}
     )
     INSERT INTO grades (student_id, discipline_id, session_id, value, exam_date, import_id, row_number, created_at)
     SELECT * FROM batch WHERE true
     ON CONFLICT DO NOTHING RETURNING row_number`,
    {
      replacements: candidates.flatMap(({ row, grade }) => [
        grade.studentId,
        grade.disciplineId,
        grade.sessionId,
        grade.value,
        grade.examDate,
        importId,
        row.rowNumber,
        toSqlDate(now),
      ]),
      transaction,
      type: QueryTypes.SELECT,
    },
  );
  return new Set(rows.map(({ row_number }) => row_number));
}

export async function insertErrors(sequelize, importId, phase, errors, now, transaction) {
  // Un rând poate produce mai multe erori. Împărțim inserarea, păstrând tranzacția lotului.
  for (let index = 0; index < errors.length; index += 1000) {
    const chunk = errors.slice(index, index + 1000);
    await sequelize.query(
      `INSERT INTO row_errors (import_id, row_number, column_name, code, message, raw_value, phase, created_at)
       VALUES ${chunk.map(() => '(?,?,?,?,?,?,?,?)').join(',')}
       ON CONFLICT DO NOTHING`,
      {
        replacements: chunk.flatMap((error) => [
          importId,
          error.rowNumber,
          error.columnName,
          error.code,
          error.message,
          error.rawValue,
          phase,
          toSqlDate(now),
        ]),
        transaction,
      },
    );
  }
}
