// Toate rutele API, montate sub /api în app.js. Rutele noi (imports, users…) se adaugă aici și
// primesc din `deps` serviciile și middleware-ul comun (requireAuth).
import { Router } from 'express';
import { createAuthService } from '../../services/auth-service.js';
import { createRequireAuth } from '../middleware/auth.js';
import { createAuthRouter } from './auth.js';
import { createHealthRouter } from './health.js';

export function createApiRouter({ config, db, logger }) {
  const authService = createAuthService({ config, models: db.models });
  const deps = { config, db, logger, authService, requireAuth: createRequireAuth(authService) };

  const router = Router();
  router.use(createHealthRouter(deps));
  router.use(createAuthRouter(deps));
  return router;
}
