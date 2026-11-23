// /api/auth (Contracte → „Endpointuri → Autentificare”):
//   POST /login   public        { email, password } → 200 { user } + cookie; 401; 429
//   POST /logout  autentificat  → 204, șterge cookie-ul
//   GET  /me      autentificat  → 200 { user }; 401 dacă sesiunea a expirat
import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import { z } from 'zod';
import { RateLimitedError } from '../../errors.js';
import { serializeUser } from '../../services/auth-service.js';
import { AUTH_COOKIE, authCookieOptions } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import { noQuery } from '../schemas/common.js';

const LOGIN_WINDOW_MS = 60_000;

const loginBody = z.object({
  email: z.string().trim().min(1).max(254),
  // bcrypt folosește doar primii 72 de octeți; limita evită munca inutilă pe parole uriașe.
  password: z.string().min(1).max(200),
});

/**
 * Limita de login: LOGIN_RATE_LIMIT încercări pe minut per IP (implicit 10). Se numără toate
 * încercările, reușite sau nu; a 11-a primește 429 RATE_LIMITED în formatul comun de eroare.
 */
export function createLoginLimiter(config) {
  return rateLimit({
    windowMs: LOGIN_WINDOW_MS,
    limit: config.auth.loginRateLimit,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    handler: (_req, _res, next) => next(new RateLimitedError()),
  });
}

export function createAuthRouter({ config, authService, requireAuth }) {
  const router = Router();
  const cookieOptions = authCookieOptions(config);

  router.post(
    '/auth/login',
    createLoginLimiter(config),
    validate({ query: noQuery, body: loginBody }),
    async (req, res) => {
      const { email, password } = req.validated.body;
      const user = await authService.login(email, password);
      res.cookie(AUTH_COOKIE, authService.signToken(user), {
        ...cookieOptions,
        maxAge: config.auth.sessionSeconds * 1000,
      });
      res.json({ user: serializeUser(user) });
    },
  );

  router.post('/auth/logout', validate({ query: noQuery }), requireAuth, (_req, res) => {
    res.clearCookie(AUTH_COOKIE, cookieOptions);
    res.status(204).end();
  });

  router.get('/auth/me', validate({ query: noQuery }), requireAuth, (req, res) => {
    res.json({ user: req.user });
  });

  return router;
}
