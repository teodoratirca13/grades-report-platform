// Toate rutele API, montate sub /api în app.js. Rutele noi (auth, imports, users…) se adaugă aici.
import { Router } from 'express';
import { createHealthRouter } from './health.js';

export function createApiRouter(deps) {
  const router = Router();
  router.use(createHealthRouter(deps));
  return router;
}
