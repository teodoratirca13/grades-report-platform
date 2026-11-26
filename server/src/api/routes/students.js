// /api/students, doar Admin:
//   GET   /students       search (prefix de matricol sau nume), groupCode, studyYear,
//                         sort (lastName, matricol), offset
//   GET   /students/:id   → 200 obiectul student; 404
//   POST  /students       { matricol, lastName, firstName, groupCode, studyYear } → 201 + Location;
//                         409 MATRICOL_TAKEN
//   PATCH /students/:id   aceiași câmpi, opționali → 200; 404; 409 MATRICOL_TAKEN
// Nu există DELETE.
import { Router } from 'express';
import { z } from 'zod';
import { LIMITS, MATRICOL_PATTERN, ROLE } from '@catalog/shared/constants.js';
import { serializeStudent } from '../serializers/admin.js';
import { requireRole } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import {
  atLeastOneField,
  idParams,
  intQuery,
  noQuery,
  offsetPagination,
  searchQuery,
  sortQuery,
} from '../schemas/common.js';

/** Matricolul: fără spații la capete, cu majuscule, 2 litere + 5 cifre (ex. IE10234). */
export const matricol = z
  .string()
  .trim()
  .toUpperCase()
  .regex(MATRICOL_PATTERN, 'Matricolul trebuie să aibă 2 litere și 5 cifre (ex. IE10234).');

const personName = z.string().trim().min(1).max(LIMITS.NAME_MAX_LENGTH);

/** Codul grupei: cifre și litere (ex. 1051), fără spații. */
export const groupCode = z
  .string()
  .trim()
  .min(1)
  .max(20)
  .regex(/^[A-Za-z0-9]+$/, 'Grupa poate conține doar litere și cifre (ex. 1051).');

const studyYear = z.number().int().min(LIMITS.STUDY_YEAR_MIN).max(LIMITS.STUDY_YEAR_MAX);

export const listStudentsQuery = z.object({
  ...offsetPagination,
  search: searchQuery.optional(),
  groupCode: groupCode.optional(),
  studyYear: intQuery({ min: LIMITS.STUDY_YEAR_MIN, max: LIMITS.STUDY_YEAR_MAX }).optional(),
  sort: sortQuery(['lastName', 'matricol'], 'lastName'),
});

const studentFields = {
  matricol,
  lastName: personName,
  firstName: personName,
  groupCode,
  studyYear,
};

export const createStudentBody = z.object(studentFields);

export const updateStudentBody = atLeastOneField(z.object(studentFields).partial());

export function createStudentsRouter({ requireAuth, studentService }) {
  const router = Router();
  const adminOnly = [requireAuth, requireRole(ROLE.ADMIN)];

  router.get(
    '/students',
    ...adminOnly,
    validate({ query: listStudentsQuery }),
    async (req, res) => {
      const page = await studentService.list(req.validated.query);
      res.json({ ...page, items: page.items.map(serializeStudent) });
    },
  );

  router.get(
    '/students/:id',
    ...adminOnly,
    validate({ params: idParams, query: noQuery }),
    async (req, res) => {
      res.json(serializeStudent(await studentService.get(req.validated.params.id)));
    },
  );

  router.post(
    '/students',
    ...adminOnly,
    validate({ query: noQuery, body: createStudentBody }),
    async (req, res) => {
      const student = await studentService.create(req.validated.body);
      res.location(`/api/students/${student.id}`);
      res.status(201).json(serializeStudent(student));
    },
  );

  router.patch(
    '/students/:id',
    ...adminOnly,
    validate({ params: idParams, query: noQuery, body: updateStudentBody }),
    async (req, res) => {
      const student = await studentService.update(req.validated.params.id, req.validated.body);
      res.json(serializeStudent(student));
    },
  );

  return router;
}
