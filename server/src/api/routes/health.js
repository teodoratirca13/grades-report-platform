// GET /api/health (public): { status: "ok", db: "ok" }. Folosit de testele de încărcare și la demo.
// Dacă baza de date nu răspunde, eroarea ajunge la handler-ul comun (500 INTERNAL_ERROR).
import { Router } from 'express';
import { validate } from '../middleware/validate.js';
import { noQuery } from '../schemas/common.js';

export function createHealthRouter({ db }) {
  const router = Router();
  router.get('/health', validate({ query: noQuery }), async (_req, res) => {
    await db.sequelize.query('SELECT 1');
    res.json({ status: 'ok', db: 'ok' });
  });
  return router;
}
