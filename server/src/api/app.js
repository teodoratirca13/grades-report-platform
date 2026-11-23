// Aplicația Express 5 (capcana C9: Express 5 trimite automat la handler-ul de erori și promisiunile
// respinse din rutele async; în Express 4 cererea ar fi rămas fără răspuns).
//
// createApp nu pornește serverul și nu deschide baza de date: le primește, ca testele să poată
// construi aplicația pe o bază temporară (supertest), fără port.
import cookieParser from 'cookie-parser';
import express from 'express';
import { silentLogger } from '../logger.js';
import { createErrorHandler, notFoundHandler } from './middleware/error-handler.js';
import { createApiRouter } from './routes/index.js';

/** Limita pentru corpurile JSON; fișierele CSV vin prin multipart, cu limita lor (MAX_UPLOAD_MB). */
export const JSON_BODY_LIMIT = '100kb';

/**
 * @param {object} deps
 * @param {ReturnType<import('../config/index.js').loadConfig>} deps.config
 * @param {ReturnType<import('../db/index.js').createDatabase>} deps.db
 * @param {ReturnType<import('../logger.js').createLogger>} [deps.logger]
 */
export function createApp({ config, db, logger = silentLogger }) {
  const app = express();
  app.disable('x-powered-by');
  app.set('env', config.env);
  app.set('query parser', 'simple'); // ?status=A,B rămâne text; listele le desparte schema

  app.use(express.json({ limit: JSON_BODY_LIMIT }));
  app.use(cookieParser());

  app.use(
    '/api',
    (_req, res, next) => {
      // Răspunsurile API conțin date personale și depind de utilizator: nu se păstrează în cache.
      res.set('Cache-Control', 'no-store');
      next();
    },
    createApiRouter({ config, db, logger }),
  );

  app.use(notFoundHandler);
  app.use(createErrorHandler({ logger }));
  return app;
}
