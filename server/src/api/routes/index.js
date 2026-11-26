// Toate rutele API, montate sub /api în app.js. Rutele noi se adaugă aici și
// primesc din `deps` serviciile și middleware-ul comun (requireAuth).
import { Router } from 'express';
import { createAuthService } from '../../services/auth-service.js';
import { createImportQueryService } from '../../services/import-query-service.js';
import { createImportStateService } from '../../services/import-state-service.js';
import { createImportUploadService } from '../../services/import-upload-service.js';
import { createDisciplineService } from '../../services/discipline-service.js';
import { createGradeQueryService } from '../../services/grade-query-service.js';
import { createReportScope } from '../../services/report-scope.js';
import { createReportService } from '../../services/report-service.js';
import { createSessionService } from '../../services/session-service.js';
import { createStudentService } from '../../services/student-service.js';
import { createUserService } from '../../services/user-service.js';
import { createRequireAuth } from '../middleware/auth.js';
import { createAuthRouter } from './auth.js';
import { createDisciplinesRouter } from './disciplines.js';
import { createGradesRouter } from './grades.js';
import { createHealthRouter } from './health.js';
import { createImportsRouter } from './imports.js';
import { createReportsRouter } from './reports.js';
import { createSessionsRouter } from './sessions.js';
import { createStudentsRouter } from './students.js';
import { createUsersRouter } from './users.js';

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
    userService: createUserService({ sequelize, models }),
    studentService: createStudentService({ sequelize, models }),
    disciplineService: createDisciplineService({ sequelize, models }),
    sessionService: createSessionService({ sequelize, models }),
    reportScope: createReportScope({ models }),
    reportService: createReportService({ sequelize }),
    gradeQueryService: createGradeQueryService({ models }),
    requireAuth: createRequireAuth(authService),
  };

  const router = Router();
  router.use(createHealthRouter(deps));
  router.use(createAuthRouter(deps));
  router.use(createImportsRouter(deps));
  router.use(createUsersRouter(deps));
  router.use(createStudentsRouter(deps));
  router.use(createDisciplinesRouter(deps));
  router.use(createSessionsRouter(deps));
  router.use(createReportsRouter(deps));
  router.use(createGradesRouter(deps));
  return router;
}
