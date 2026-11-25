// Catalogul (R4): lista notelor unei sesiuni, cu filtre, sortare și paginare prin cursor, plus
// exportul lui în streaming.
//
// - sessionId e obligatoriu (D11): fiecare interogare pornește de la notele unei sesiuni.
// - Profesorul vede doar notele de la disciplinele lui; filtrul se pune în server (JOIN pe
//   disciplines, professor_id = utilizatorul), indiferent de parametrii trimiși. Un disciplineId
//   străin dă 404 înainte de a ajunge aici (report-scope.js).
// - Capcana C18: ordinea se termină mereu cu grades.id, iar coloanele de sortare sunt NOT NULL
//   (last_name, first_name, value, exam_date), deci keyset-ul nu sare și nu repetă note la granița
//   dintre pagini, nici cu valori repetate.
// - Matricolul se caută doar ca prefix (LIKE 'IE10%'): un LIKE '%…%' n-ar putea folosi niciun index.
// - Studentul și disciplina vin în aceeași interogare (JOIN), nu câte o interogare pe notă (N+1).
import { Op } from 'sequelize';
import { ROLE } from '@catalog/shared/constants.js';
import { cursorPage, decodeCursor, keysetWhere } from '../api/pagination.js';

/** Câte note se citesc deodată la export (memoria rămâne constantă, oricât de mare e exportul). */
export const GRADES_EXPORT_BATCH_SIZE = 1000;

export const STUDENT_ATTRIBUTES = Object.freeze([
  'id',
  'matricol',
  'lastName',
  'firstName',
  'groupCode',
]);
export const DISCIPLINE_ATTRIBUTES = Object.freeze(['id', 'code', 'name']);

/**
 * Sortările permise. Pentru fiecare: cheile ordinii (fără id), cum se citesc valorile lor dintr-o
 * notă (pentru cursor) și tipurile lor (verificate la decodarea cursorului).
 */
const SORTS = Object.freeze({
  studentName: {
    keys: ['$student.last_name$', '$student.first_name$'],
    order: (dir) => [
      ['student', 'lastName', dir],
      ['student', 'firstName', dir],
    ],
    values: (grade) => [grade.student.lastName, grade.student.firstName],
    types: ['string', 'string'],
  },
  value: {
    keys: ['value'],
    order: (dir) => [['value', dir]],
    values: (grade) => [grade.value],
    types: ['number'],
  },
  examDate: {
    keys: ['examDate'],
    order: (dir) => [['examDate', dir]],
    values: (grade) => [grade.examDate],
    types: ['string'],
  },
});

/**
 * Obiectul notă din catalog: { id, value, examDate, student: { id, matricol, lastName, firstName,
 * groupCode }, discipline: { id, code, name }, importId }.
 */
export function serializeGrade(grade) {
  return {
    id: grade.id,
    value: grade.value,
    examDate: grade.examDate,
    student: {
      id: grade.student.id,
      matricol: grade.student.matricol,
      lastName: grade.student.lastName,
      firstName: grade.student.firstName,
      groupCode: grade.student.groupCode,
    },
    discipline: {
      id: grade.discipline.id,
      code: grade.discipline.code,
      name: grade.discipline.name,
    },
    importId: grade.importId,
  };
}

/**
 * @param {object} deps
 * @param {object} deps.models
 * @param {number} [deps.exportBatchSize]
 */
export function createGradeQueryService({ models, exportBatchSize = GRADES_EXPORT_BATCH_SIZE }) {
  const { Grade, Student, Discipline } = models;

  /** Condițiile din filtre (fără cursor). Profesorul: doar disciplinele lui. */
  function filterWhere(user, { sessionId, disciplineId, groupCode, minValue, maxValue, matricol }) {
    const conditions = [{ sessionId }];
    if (disciplineId !== undefined) conditions.push({ disciplineId });
    if (user.role !== ROLE.ADMIN) conditions.push({ '$discipline.professor_id$': user.id });
    if (groupCode !== undefined) conditions.push({ '$student.group_code$': groupCode });
    if (minValue !== undefined) conditions.push({ value: { [Op.gte]: minValue } });
    if (maxValue !== undefined) conditions.push({ value: { [Op.lte]: maxValue } });
    if (matricol !== undefined) {
      // Schema permite doar litere și cifre, deci prefixul nu conține % sau _.
      conditions.push({ '$student.matricol$': { [Op.like]: `${matricol}%` } });
    }
    return conditions;
  }

  /** Ce definește o interogare de catalog (pentru hash-ul cursorului): filtre, sortare, vizibilitate. */
  const cursorFilters = (user, query) => ({
    resource: 'grades',
    scope: user.role === ROLE.ADMIN ? 'all' : `professor:${user.id}`,
    sessionId: query.sessionId,
    disciplineId: query.disciplineId,
    groupCode: query.groupCode,
    minValue: query.minValue,
    maxValue: query.maxValue,
    matricol: query.matricol,
    sort: `${query.sort.field}:${query.sort.direction}`,
  });

  /** Condiția keyset „după nota `after`” pentru sortarea dată (cu id la final). */
  function afterWhere(sort, afterValues, afterId) {
    const { keys } = SORTS[sort.field];
    return keysetWhere([
      ...keys.map((attribute, i) => ({
        attribute,
        direction: sort.direction,
        value: afterValues[i],
      })),
      { attribute: 'id', direction: sort.direction, value: afterId },
    ]);
  }

  /** O pagină de note, citită cu `limit` rânduri, după `after` (sau de la început). */
  function findPage(user, query, after, limit) {
    const conditions = filterWhere(user, query);
    if (after) conditions.push(afterWhere(query.sort, after.values, after.id));
    return Grade.findAll({
      attributes: ['id', 'value', 'examDate', 'importId'],
      where: { [Op.and]: conditions },
      include: [
        { model: Student, as: 'student', attributes: [...STUDENT_ATTRIBUTES], required: true },
        {
          model: Discipline,
          as: 'discipline',
          attributes: [...DISCIPLINE_ATTRIBUTES],
          required: true,
        },
      ],
      order: [...SORTS[query.sort.field].order(query.sort.direction), ['id', query.sort.direction]],
      limit,
    });
  }

  /**
   * R4: o pagină din catalog, `{ items, nextCursor }`.
   * @param {{ id: number, role: string }} user
   * @param {{ sessionId, disciplineId?, groupCode?, minValue?, maxValue?, matricol?,
   *   sort: { field, direction }, limit: number, cursor?: string }} query
   */
  async function list(user, query) {
    const sort = SORTS[query.sort.field];
    const filters = cursorFilters(user, query);
    const after = decodeCursor(query.cursor, { filters, types: sort.types });
    const rows = await findPage(user, query, after, query.limit + 1);
    return cursorPage(rows, {
      limit: query.limit,
      filters,
      cursorValues: sort.values,
      serialize: serializeGrade,
    });
  }

  /**
   * Toate notele filtrate, în ordinea cerută, în loturi de `exportBatchSize`. Fiecare lot e citit
   * cu keyset (nu OFFSET), deci costul unui lot nu crește cu poziția în export.
   */
  async function* iterate(user, query) {
    const sort = SORTS[query.sort.field];
    let after = null;
    for (;;) {
      const rows = await findPage(user, query, after, exportBatchSize);
      for (const row of rows) yield serializeGrade(row);
      if (rows.length < exportBatchSize) return;
      const last = rows.at(-1);
      after = { values: sort.values(last), id: last.id };
    }
  }

  return { list, iterate };
}
