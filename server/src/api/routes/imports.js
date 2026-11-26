// /api/imports (Contracte → „Endpointuri → Importuri”), toate pentru ambele roluri:
//   POST /imports                    multipart `file` + Idempotency-Key → 202 nou / 200 existent
//   GET  /imports                    istoricul, paginare offset, filtre, sortare
//   GET  /imports/template           șablonul CSV (declarat ÎNAINTEA lui /:id, altfel Express ar
//                                    trata „template” ca id)
//   GET  /imports/:id                obiectul import (interogat de UI la 2 secunde)
//   POST /imports/:id/cancel         T10 → 200; 409 INVALID_TRANSITION
//   POST /imports/:id/retry          T11 → 200; 409 INVALID_TRANSITION / NOT_RETRYABLE
//   GET  /imports/:id/errors         erorile pe rând, cursor pe (rowNumber, id)
//   GET  /imports/:id/errors/export  aceleași filtre, text/csv în streaming
//
// Importul altui profesor întoarce 404 pe toate rutele cu :id (I7).
//
// La upload, ordinea middleware-ului contează: autentificarea și cheia de idempotență se verifică
// ÎNAINTE ca multer să scrie fișierul pe disc; restul verificărilor le face serviciul de upload, în
// ordinea fixă din Contracte.
import { Router } from 'express';
import { z } from 'zod';
import {
  API_ERROR_CODE,
  CSV_COLUMNS,
  EXPORT_COLUMNS,
  IMPORT_STATUSES,
  ROW_ERROR_CODES,
} from '@catalog/shared/constants.js';
import { BadRequestError, ValidationError } from '../../errors.js';
import { sendCsv, startCsvResponse } from '../../services/csv-export.js';
import { UPLOAD_STATUS } from '../../services/import-upload-service.js';
import { startOfNextZonedDay, startOfZonedDay } from '../../time.js';
import { createUploadMiddleware } from '../middleware/upload.js';
import { validate } from '../middleware/validate.js';
import {
  csvList,
  cursorPagination,
  id,
  idParams,
  isoDate,
  noQuery,
  offsetPagination,
  sortQuery,
} from '../schemas/common.js';
import { serializeImport } from '../serializers/import.js';

export const IDEMPOTENCY_HEADER = 'Idempotency-Key';

// Orice versiune de UUID (clientul folosește crypto.randomUUID, k6 poate genera altfel).
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/**
 * Pasul 1 al uploadului (D5): Idempotency-Key lipsă → 400 MISSING_IDEMPOTENCY_KEY; cheia nu e UUID →
 * 400 VALIDATION_ERROR. Cheia se salvează cu litere mici, ca aceeași cheie scrisă diferit să fie
 * recunoscută. Rezultatul: `req.idempotencyKey`.
 */
export function requireIdempotencyKey(req, _res, next) {
  const raw = req.get(IDEMPOTENCY_HEADER)?.trim();
  if (!raw) {
    throw new BadRequestError(
      API_ERROR_CODE.MISSING_IDEMPOTENCY_KEY,
      `Lipsește header-ul ${IDEMPOTENCY_HEADER}.`,
    );
  }
  const key = raw.toLowerCase();
  if (!UUID.test(key)) {
    throw new ValidationError([
      {
        field: IDEMPOTENCY_HEADER,
        code: 'INVALID_FORMAT',
        message: `${IDEMPOTENCY_HEADER} trebuie să fie un UUID.`,
      },
    ]);
  }
  req.idempotencyKey = key;
  next();
}

// --- Scheme ---

/**
 * Limită de interval pentru data creării: o zi `YYYY-MM-DD` (zi din România, C11) sau un moment ISO
 * 8601 cu fus orar. Rezultatul e un moment (Date): `from` inclusiv, `to` EXCLUSIV.
 * - from=2027-01-25 → de la 2027-01-25 00:00 ora României;
 * - to=2027-01-25 → până la sfârșitul zilei de 2027-01-25, inclusiv;
 * - un moment exact e inclusiv la ambele capete.
 */
const dateTime = z.iso.datetime({ offset: true, error: 'Trebuie să fie YYYY-MM-DD sau ISO 8601.' });
const rangeStart = z
  .union([isoDate, dateTime], { error: 'Trebuie să fie o dată YYYY-MM-DD sau un moment ISO 8601.' })
  .transform((value) => (value.length === 10 ? startOfZonedDay(value) : new Date(value)));
const rangeEnd = z
  .union([isoDate, dateTime], { error: 'Trebuie să fie o dată YYYY-MM-DD sau un moment ISO 8601.' })
  .transform((value) =>
    value.length === 10 ? startOfNextZonedDay(value) : new Date(new Date(value).getTime() + 1),
  );

export const listImportsQuery = z.object({
  ...offsetPagination,
  status: csvList(IMPORT_STATUSES).optional(),
  from: rangeStart.optional(),
  to: rangeEnd.optional(),
  uploaderId: id.optional(),
  sort: sortQuery(['createdAt', 'invalidRows'], '-createdAt'),
});

const errorFilters = {
  code: csvList(ROW_ERROR_CODES).optional(),
  column: csvList(CSV_COLUMNS).optional(),
};

export const listErrorsQuery = z.object({ ...errorFilters, ...cursorPagination });
export const exportErrorsQuery = z.object(errorFilters);

/** Rutele POST fără corp: orice câmp trimis e necunoscut (400). */
const noBody = z.object({});

// --- Șablonul ---

export const TEMPLATE_FILENAME = 'sablon-import-note.csv';
export const TEMPLATE_ROWS = Object.freeze([
  ['IE10234', 'TW-3', '2025-2026-IARNA', 9, '2026-01-20'],
  ['IE10235', 'TW-3', '2025-2026-IARNA', 7, '2026-01-20'],
]);

/** Coloanele exportului de erori (D18), din shared/constants.js. */
export const ERRORS_EXPORT_HEADER = EXPORT_COLUMNS.IMPORT_ERRORS;

export function createImportsRouter({
  config,
  requireAuth,
  importUploadService,
  importQueryService,
  importStateService,
}) {
  const router = Router();

  // --- Upload ---

  router.post(
    '/imports',
    requireAuth,
    validate({ query: noQuery }),
    requireIdempotencyKey,
    createUploadMiddleware(config),
    async (req, res) => {
      const result = await importUploadService.upload({
        user: req.user,
        idempotencyKey: req.idempotencyKey,
        upload: req.upload,
      });
      const created = result.status === UPLOAD_STATUS.CREATED;
      if (created) res.location(`/api/imports/${result.import.id}`);
      res.status(result.status).json({
        ...serializeImport(result.import, req.user),
        duplicate: !created,
      });
    },
  );

  // --- Istoricul ---

  router.get('/imports', requireAuth, validate({ query: listImportsQuery }), async (req, res) => {
    const query = req.validated.query;
    if (query.from && query.to && query.from >= query.to) {
      throw new ValidationError([
        {
          field: 'to',
          code: 'INVALID_RANGE',
          message: 'Intervalul trebuie să înceapă înainte de final.',
        },
      ]);
    }
    const page = await importQueryService.list(req.user, query);
    res.json({ ...page, items: page.items.map((imp) => serializeImport(imp, req.user)) });
  });

  // --- Șablonul (înainte de /:id) ---

  router.get('/imports/template', requireAuth, validate({ query: noQuery }), (_req, res) => {
    sendCsv(res, { filename: TEMPLATE_FILENAME, header: CSV_COLUMNS, rows: TEMPLATE_ROWS });
  });

  // --- Un import ---

  router.get(
    '/imports/:id',
    requireAuth,
    validate({ params: idParams, query: noQuery }),
    async (req, res) => {
      const imp = await importQueryService.findVisible(req.validated.params.id, req.user);
      res.json(serializeImport(imp, req.user));
    },
  );

  // --- Anulare și retry, prin serviciul de stări ---

  for (const [action, transition] of [
    ['cancel', importStateService.cancel],
    ['retry', importStateService.retry],
  ]) {
    router.post(
      `/imports/:id/${action}`,
      requireAuth,
      validate({ params: idParams, query: noQuery, body: noBody }),
      async (req, res) => {
        const { id: importId } = req.validated.params;
        // Serviciul verifică singur dreptul (404 pentru importul altuia) și starea (409).
        await transition(importId, { actor: req.user });
        const imp = await importQueryService.findVisible(importId, req.user);
        res.json(serializeImport(imp, req.user));
      },
    );
  }

  // --- Erorile pe rând ---

  router.get(
    '/imports/:id/errors',
    requireAuth,
    validate({ params: idParams, query: listErrorsQuery }),
    async (req, res) => {
      const imp = await importQueryService.findVisible(req.validated.params.id, req.user);
      res.json(await importQueryService.listErrors(imp.id, req.validated.query));
    },
  );

  router.get(
    '/imports/:id/errors/export',
    requireAuth,
    validate({ params: idParams, query: exportErrorsQuery }),
    async (req, res) => {
      const imp = await importQueryService.findVisible(req.validated.params.id, req.user);
      const csv = startCsvResponse(res, {
        filename: `import-${imp.id}-erori.csv`,
        header: ERRORS_EXPORT_HEADER,
      });
      for await (const error of importQueryService.iterateErrors(imp.id, req.validated.query)) {
        if (csv.aborted()) return; // clientul a închis conexiunea: nu mai citim din baza de date
        await csv.writeRow([
          error.rowNumber,
          error.column,
          error.code,
          error.message,
          error.rawValue,
          error.phase,
        ]);
      }
      await csv.end();
    },
  );

  return router;
}
