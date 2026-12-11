// /api/grades, ambele roluri (Contracte → „Endpointuri → Rapoarte și catalog”):
//   GET /grades          R4  sessionId (obligatoriu, D11), disciplineId, groupCode, minValue,
//                            maxValue, matricol (prefix), sort (studentName, value, examDate, cu
//                            sau fără minus), limit, cursor → { items, nextCursor }
//   GET /grades/export       aceleași filtre, fără cursor → text/csv în streaming
//
// O sesiune inexistentă dă 404; un disciplineId al altui profesor dă 404 (I7). Fără disciplineId,
// profesorul primește doar notele de la disciplinele lui.
import { Router } from 'express';
import { z } from 'zod';
import { EXPORT_COLUMNS, LIMITS } from '@catalog/shared/constants.js';
import { ValidationError } from '../../errors.js';
import { startCsvResponse } from '../../services/csv-export.js';
import { validate } from '../middleware/validate.js';
import { cursorPagination, id, intQuery, sortQuery } from '../schemas/common.js';
import { groupCode } from './students.js';

const gradeValue = intQuery({ min: LIMITS.GRADE_MIN, max: LIMITS.GRADE_MAX });

/** Prefix de matricol: litere și cifre, cel mult 7 (ex. IE10), cu majuscule. */
const matricolPrefix = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z0-9]{1,7}$/, 'Prefixul de matricol poate conține doar litere și cifre (ex. IE10).');

const gradeFilters = {
  sessionId: id,
  disciplineId: id.optional(),
  groupCode: groupCode.optional(),
  minValue: gradeValue.optional(),
  maxValue: gradeValue.optional(),
  matricol: matricolPrefix.optional(),
  sort: sortQuery(['studentName', 'value', 'examDate'], 'studentName'),
};

export const listGradesQuery = z.object({ ...gradeFilters, ...cursorPagination });
export const exportGradesQuery = z.object(gradeFilters);

/** Coloanele exportului de catalog (D18), din shared/constants.js. */
export const GRADES_EXPORT_HEADER = EXPORT_COLUMNS.GRADES;

function assertValueRange({ minValue, maxValue }) {
  if (minValue !== undefined && maxValue !== undefined && minValue > maxValue) {
    throw new ValidationError([
      {
        field: 'maxValue',
        code: 'INVALID_RANGE',
        message: 'Nota maximă trebuie să fie cel puțin cât nota minimă.',
      },
    ]);
  }
}

export function createGradesRouter({ requireAuth, gradeQueryService, reportScope }) {
  const router = Router();

  router.get('/grades', requireAuth, validate({ query: listGradesQuery }), async (req, res) => {
    const query = req.validated.query;
    assertValueRange(query);
    await reportScope.resolve(req.user, query);
    res.json(await gradeQueryService.list(req.user, query));
  });

  router.get(
    '/grades/filter-options',
    requireAuth,
    validate({ query: z.object({ sessionId: id, disciplineId: id.optional() }) }),
    async (req, res) => {
      const query = req.validated.query;
      await reportScope.resolve(req.user, query);
      res.json(await gradeQueryService.filterOptions(req.user, query));
    },
  );

  router.get(
    '/grades/export',
    requireAuth,
    validate({ query: exportGradesQuery }),
    async (req, res) => {
      const query = req.validated.query;
      assertValueRange(query);
      const { session } = await reportScope.resolve(req.user, query);
      const csv = startCsvResponse(res, {
        filename: `catalog-${session.code}.csv`,
        header: GRADES_EXPORT_HEADER,
      });
      for await (const grade of gradeQueryService.iterate(req.user, query)) {
        if (csv.aborted()) return; // clientul a închis conexiunea: nu mai citim din baza de date
        await csv.writeRow([
          grade.student.matricol,
          grade.student.lastName,
          grade.student.firstName,
          grade.student.groupCode,
          grade.discipline.code,
          grade.discipline.name,
          session.code,
          grade.value,
          grade.examDate,
        ]);
      }
      await csv.end();
    },
  );

  return router;
}
