// /api/reports, ambele roluri (Contracte → „Endpointuri → Rapoarte și catalog”):
//   GET /reports/disciplines    R1  sessionId (obligatoriu), studyYear, semester
//                                   → { items: [{ discipline: { id, code, name }, gradeCount,
//                                       average, min, max, passRate }] }, sortat după cod,
//                                   doar disciplinele cu note, fără paginare
//   GET /reports/distribution   R2  sessionId, disciplineId (obligatorii)
//                                   → { items: [{ value, count }] }, mereu 10 elemente
//   GET /reports/groups         R3  sessionId, disciplineId (obligatorii)
//                                   → { items: [{ groupCode, gradeCount, average, passRate }] }
//   GET /reports/:type/export   ca la raportul respectiv → text/csv (BOM, virgulă, C12)
//
// O sesiune inexistentă dă 404; o disciplină a altui profesor (sau inexistentă) dă 404 (I7).
// Profesorul primește în R1 doar disciplinele lui.
import { Router } from 'express';
import { z } from 'zod';
import { LIMITS } from '@catalog/shared/constants.js';
import { startCsvResponse } from '../../services/csv-export.js';
import { validate } from '../middleware/validate.js';
import { id, intQuery } from '../schemas/common.js';

export const disciplinesReportQuery = z.object({
  sessionId: id,
  studyYear: intQuery({ min: LIMITS.STUDY_YEAR_MIN, max: LIMITS.STUDY_YEAR_MAX }).optional(),
  semester: intQuery({ min: 1, max: 2 }).optional(),
});

export const disciplineReportQuery = z.object({ sessionId: id, disciplineId: id });

export const REPORT_TYPES = Object.freeze(['disciplines', 'distribution', 'groups']);

/**
 * Pentru fiecare raport: schema de query, cum se calculează (după verificarea accesului) și cum
 * arată exportul lui. Ruta JSON și exportul folosesc aceeași interogare.
 */
function reportDefinitions({ reportService, reportScope }) {
  return {
    disciplines: {
      query: disciplinesReportQuery,
      async run(user, query) {
        const { session } = await reportScope.resolve(user, { sessionId: query.sessionId });
        return { session, items: await reportService.disciplines(user, query) };
      },
      filename: ({ session }) => `raport-discipline-${session.code}.csv`,
      header: [
        'cod_disciplina',
        'disciplina',
        'numar_note',
        'media',
        'minim',
        'maxim',
        'promovare',
      ],
      row: (item) => [
        item.discipline.code,
        item.discipline.name,
        item.gradeCount,
        item.average,
        item.min,
        item.max,
        item.passRate,
      ],
    },
    distribution: {
      query: disciplineReportQuery,
      async run(user, query) {
        const scope = await reportScope.resolve(user, query);
        return { ...scope, items: await reportService.distribution(query) };
      },
      filename: ({ session, discipline }) =>
        `raport-distributie-${session.code}-${discipline.code}.csv`,
      header: ['nota', 'numar_note'],
      row: (item) => [item.value, item.count],
    },
    groups: {
      query: disciplineReportQuery,
      async run(user, query) {
        const scope = await reportScope.resolve(user, query);
        return { ...scope, items: await reportService.groups(query) };
      },
      filename: ({ session, discipline }) => `raport-grupe-${session.code}-${discipline.code}.csv`,
      header: ['grupa', 'numar_note', 'media', 'promovare'],
      row: (item) => [item.groupCode, item.gradeCount, item.average, item.passRate],
    },
  };
}

const exportParams = z.object({
  type: z.enum(REPORT_TYPES, { error: `Rapoarte: ${REPORT_TYPES.join(', ')}.` }),
});

export function createReportsRouter({ requireAuth, reportService, reportScope }) {
  const router = Router();
  const reports = reportDefinitions({ reportService, reportScope });
  const queryValidators = Object.fromEntries(
    REPORT_TYPES.map((type) => [type, validate({ query: reports[type].query })]),
  );

  for (const type of REPORT_TYPES) {
    router.get(`/reports/${type}`, requireAuth, queryValidators[type], async (req, res) => {
      const { items } = await reports[type].run(req.user, req.validated.query);
      res.json({ items });
    });
  }

  router.get(
    '/reports/:type/export',
    requireAuth,
    validate({ params: exportParams }),
    // Schema de query depinde de raport, deci se alege după ce `type` e validat.
    (req, res, next) => queryValidators[req.validated.params.type](req, res, next),
    async (req, res) => {
      const report = reports[req.validated.params.type];
      const result = await report.run(req.user, req.validated.query);
      const csv = startCsvResponse(res, {
        filename: report.filename(result),
        header: report.header,
      });
      for (const item of result.items) {
        if (csv.aborted()) return;
        await csv.writeRow(report.row(item));
      }
      await csv.end();
    },
  );

  return router;
}
