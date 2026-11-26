// /api/sessions:
//   GET   /sessions       Ambele  toate sesiunile, cele mai recente primele; fără paginare
//   GET   /sessions/:id   Ambele  → 200 obiectul sesiune; 404
//   POST  /sessions       Admin   { academicYear, type, startDate, endDate } → 201 + Location; codul se
//                                 calculează pe server; 409 SESSION_CODE_TAKEN
//   PATCH /sessions/:id   Admin   { startDate?, endDate? } → 200; 404; 409 SESSION_HAS_GRADES
// Nu există DELETE.
import { Router } from 'express';
import { z } from 'zod';
import { ACADEMIC_YEAR_PATTERN, ROLE, SESSION_TYPES } from '@catalog/shared/constants.js';
import { serializeSession } from '../serializers/admin.js';
import { requireRole } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import { atLeastOneField, idParams, isoDate, noQuery } from '../schemas/common.js';

/** Anul universitar: YYYY-YYYY, al doilea an fiind următorul (ex. 2026-2027). */
export const academicYear = z
  .string()
  .trim()
  .regex(ACADEMIC_YEAR_PATTERN, 'Anul universitar trebuie să fie YYYY-YYYY (ex. 2026-2027).')
  // regex-ul nu oprește verificările următoare: formatul greșit e raportat o singură dată.
  .refine(
    (value) =>
      !ACADEMIC_YEAR_PATTERN.test(value) ||
      Number(value.slice(5)) === Number(value.slice(0, 4)) + 1,
    {
      message: 'Al doilea an trebuie să fie următorul (ex. 2026-2027).',
      params: { code: 'INVALID_VALUE' },
    },
  );

// Intervalul (endDate ≥ startDate) îl verifică serviciul, după ce ambele date sunt valide: un refine
// pe obiect ar rula și cu o dată invalidă și ar raporta o a doua eroare, falsă.
export const createSessionBody = z.object({
  academicYear,
  type: z.enum(SESSION_TYPES),
  startDate: isoDate,
  endDate: isoDate,
});

// Doar datele se pot schimba: anul și tipul formează codul, folosit în fișierele CSV deja încărcate.
export const updateSessionBody = atLeastOneField(
  z.object({ startDate: isoDate.optional(), endDate: isoDate.optional() }),
);

export function createSessionsRouter({ requireAuth, sessionService }) {
  const router = Router();
  const adminOnly = [requireAuth, requireRole(ROLE.ADMIN)];

  router.get('/sessions', requireAuth, validate({ query: noQuery }), async (_req, res) => {
    const sessions = await sessionService.list();
    res.json({ items: sessions.map(serializeSession) });
  });

  router.get(
    '/sessions/:id',
    requireAuth,
    validate({ params: idParams, query: noQuery }),
    async (req, res) => {
      res.json(serializeSession(await sessionService.get(req.validated.params.id)));
    },
  );

  router.post(
    '/sessions',
    ...adminOnly,
    validate({ query: noQuery, body: createSessionBody }),
    async (req, res) => {
      const session = await sessionService.create(req.validated.body);
      res.location(`/api/sessions/${session.id}`);
      res.status(201).json(serializeSession(session));
    },
  );

  router.patch(
    '/sessions/:id',
    ...adminOnly,
    validate({ params: idParams, query: noQuery, body: updateSessionBody }),
    async (req, res) => {
      const session = await sessionService.update(req.validated.params.id, req.validated.body);
      res.json(serializeSession(session));
    },
  );

  return router;
}
