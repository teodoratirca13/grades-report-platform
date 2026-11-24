// Toate rutele API, montate sub /api în app.js. Rutele noi (imports, users…) se adaugă aici și
// primesc din `deps` serviciile și middleware-ul comun (requireAuth).
import { Router } from 'express';
import { createAuthService } from '../../services/auth-service.js';
import { createImportQueryService } from '../../services/import-query-service.js';
import { createImportStateService } from '../../services/import-state-service.js';
import { createImportUploadService } from '../../services/import-upload-service.js';
import { createRequireAuth } from '../middleware/auth.js';
import { createAuthRouter } from './auth.js';
import { createHealthRouter } from './health.js';
import { createImportsRouter } from './imports.js';

export function createApiRouter({ config, db, logger }) {
  const { sequelize, models } = db;
  const authService = createAuthService({ config, models });
  const importStateService = createImportStateService({ sequelize, models });
  const importUploadService = createImportUploadService({
    config,
    sequelize,
    models,
    stateService: importStateService,
    logger,
  });
  const deps = {
    config,
    db,
    logger,
    authService,
    importStateService,
    importUploadService,
    importQueryService: createImportQueryService({ models }),
    requireAuth: createRequireAuth(authService),
  };

  const router = Router();
  router.use(createHealthRouter(deps));
  router.use(createAuthRouter(deps));
  router.use(createImportsRouter(deps));
  return router;
}
