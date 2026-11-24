// /api/disciplines:
//   GET   /disciplines       Ambele  studyYear, semester, professorId (doar Admin), search,
//                                    sort (code, name), offset; profesorul primește doar
//                                    disciplinele lui (folosit și pentru listele din filtre)
//   GET   /disciplines/:id   Ambele  404 pentru disciplina altui profesor (I7)
//   POST  /disciplines       Admin   { code, name, studyYear, semester, credits, professorId } → 201;
//                                    409 DISCIPLINE_CODE_TAKEN; 400 dacă professorId nu e un
//                                    profesor activ
//   PATCH /disciplines/:id   Admin   aceiași câmpi, opționali; schimbarea titularului mută accesul
//                                    la rapoarte, importurile vechi rămân ale celui care le-a făcut
// Nu există DELETE.
import { Router } from 'express';
import { z } from 'zod';
import { LIMITS, ROLE } from '@catalog/shared/constants.js';
import { serializeDiscipline } from '../serializers/admin.js';
import { requireRole } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import {
  atLeastOneField,
  id,
  idParams,
  intQuery,
  noQuery,
  offsetPagination,
  searchQuery,
  sortQuery,
} from '../schemas/common.js';

/** Codul disciplinei: fără spații la capete, cu majuscule, litere / cifre / cratimă (ex. TW-3). */
export const disciplineCode = z
  .string()
  .trim()
  .toUpperCase()
  .min(1)
  .max(20)
  .regex(
    /^[A-Z0-9]+(-[A-Z0-9]+)*$/,
    'Codul poate conține litere, cifre și cratimă între ele (ex. TW-3).',
  );

export const listDisciplinesQuery = z.object({
  ...offsetPagination,
  studyYear: intQuery({ min: LIMITS.STUDY_YEAR_MIN, max: LIMITS.STUDY_YEAR_MAX }).optional(),
  semester: intQuery({ min: 1, max: 2 }).optional(),
  professorId: id.optional(),
  search: searchQuery.optional(),
  sort: sortQuery(['code', 'name'], 'code'),
});

const disciplineFields = {
  code: disciplineCode,
  name: z.string().trim().min(1).max(200),
  studyYear: z.number().int().min(LIMITS.STUDY_YEAR_MIN).max(LIMITS.STUDY_YEAR_MAX),
  semester: z.union([z.literal(1), z.literal(2)], { error: 'Semestrul trebuie să fie 1 sau 2.' }),
  credits: z.number().int().min(LIMITS.CREDITS_MIN).max(LIMITS.CREDITS_MAX),
  professorId: z.number().int().positive(),
};

export const createDisciplineBody = z.object(disciplineFields);

export const updateDisciplineBody = atLeastOneField(z.object(disciplineFields).partial());

export function createDisciplinesRouter({ requireAuth, disciplineService }) {
  const router = Router();
  const adminOnly = [requireAuth, requireRole(ROLE.ADMIN)];

  router.get(
    '/disciplines',
    requireAuth,
    validate({ query: listDisciplinesQuery }),
    async (req, res) => {
      const page = await disciplineService.list(req.user, req.validated.query);
      res.json({ ...page, items: page.items.map(serializeDiscipline) });
    },
  );

  router.get(
    '/disciplines/:id',
    requireAuth,
    validate({ params: idParams, query: noQuery }),
    async (req, res) => {
      const discipline = await disciplineService.findVisible(req.validated.params.id, req.user);
      res.json(serializeDiscipline(discipline));
    },
  );

  router.post(
    '/disciplines',
    ...adminOnly,
    validate({ query: noQuery, body: createDisciplineBody }),
    async (req, res) => {
      const discipline = await disciplineService.create(req.validated.body);
      res.location(`/api/disciplines/${discipline.id}`);
      res.status(201).json(serializeDiscipline(discipline));
    },
  );

  router.patch(
    '/disciplines/:id',
    ...adminOnly,
    validate({ params: idParams, query: noQuery, body: updateDisciplineBody }),
    async (req, res) => {
      const discipline = await disciplineService.update(
        req.validated.params.id,
        req.validated.body,
      );
      res.json(serializeDiscipline(discipline));
    },
  );

  return router;
}
