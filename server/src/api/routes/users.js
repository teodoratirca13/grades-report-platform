// /api/users, doar Admin (Contracte → „Endpointuri → Utilizatori, studenți, discipline, sesiuni”):
//   GET   /users       role, isActive, search (nume sau email), sort (name, email, createdAt), offset
//   GET   /users/:id   → 200 obiectul user; 404
//   POST  /users       { email, name, role, password } → 201 + Location (D14); 409 EMAIL_TAKEN
//   PATCH /users/:id   { name?, role?, isActive?, password? } → 200; 404;
//                      409 CANNOT_MODIFY_SELF / USER_HAS_DISCIPLINES
// Nu există DELETE: un cont se dezactivează (isActive: false).
//
// requireRole stă ÎNAINTEA validării: un profesor primește 403 pe orice rută de admin, oricât de
// greșită ar fi cererea lui (criteriul de acceptare F4).
import { Router } from 'express';
import { z } from 'zod';
import { LIMITS, ROLE, ROLES } from '@catalog/shared/constants.js';
import { serializeUser } from '../../services/auth-service.js';
import { requireRole } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import {
  atLeastOneField,
  booleanQuery,
  idParams,
  noQuery,
  offsetPagination,
  searchQuery,
  sortQuery,
} from '../schemas/common.js';

const email = z
  .string()
  .trim()
  .toLowerCase()
  .max(254)
  .pipe(z.email({ error: 'Emailul nu este valid.' }));

const name = z.string().trim().min(LIMITS.NAME_MIN_LENGTH).max(LIMITS.NAME_MAX_LENGTH);

// bcrypt folosește doar primii 72 de octeți; limita de sus evită munca inutilă pe parole uriașe.
const password = z.string().min(LIMITS.PASSWORD_MIN_LENGTH).max(200);

const role = z.enum(ROLES);

export const listUsersQuery = z.object({
  ...offsetPagination,
  role: role.optional(),
  isActive: booleanQuery.optional(),
  search: searchQuery.optional(),
  sort: sortQuery(['name', 'email', 'createdAt'], 'name'),
});

export const createUserBody = z.object({ email, name, role, password });

export const updateUserBody = atLeastOneField(
  z.object({
    name: name.optional(),
    role: role.optional(),
    isActive: z.boolean().optional(),
    password: password.optional(),
  }),
);

export function createUsersRouter({ requireAuth, userService }) {
  const router = Router();
  const adminOnly = [requireAuth, requireRole(ROLE.ADMIN)];

  router.get('/users', ...adminOnly, validate({ query: listUsersQuery }), async (req, res) => {
    const page = await userService.list(req.validated.query);
    res.json({ ...page, items: page.items.map(serializeUser) });
  });

  router.get(
    '/users/:id',
    ...adminOnly,
    validate({ params: idParams, query: noQuery }),
    async (req, res) => {
      res.json(serializeUser(await userService.get(req.validated.params.id)));
    },
  );

  router.post(
    '/users',
    ...adminOnly,
    validate({ query: noQuery, body: createUserBody }),
    async (req, res) => {
      const user = await userService.create(req.validated.body);
      res.location(`/api/users/${user.id}`);
      res.status(201).json(serializeUser(user));
    },
  );

  router.patch(
    '/users/:id',
    ...adminOnly,
    validate({ params: idParams, query: noQuery, body: updateUserBody }),
    async (req, res) => {
      const user = await userService.update(req.validated.params.id, req.validated.body, req.user);
      res.json(serializeUser(user));
    },
  );

  return router;
}
