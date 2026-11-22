// Autentificare și autorizare pe rute.
//
//   router.get('/users', requireAuth, requireRole(ROLE.ADMIN), handler);
//
// requireAuth: citește cookie-ul `token`, verifică JWT-ul și REÎNCARCĂ utilizatorul din baza de date
// la fiecare cerere, ca un cont dezactivat sau un rol schimbat să aibă efect imediat. Pune în
// `req.user` obiectul { id, email, name, role, isActive }.
//
// requireRole: 403 FORBIDDEN dacă rolul nu are voie la endpoint. Pentru un OBIECT care nu e al
// utilizatorului se folosește findOwnedOr404 (404, nu 403), vezi ../authorization.js.
import { ForbiddenError, UnauthenticatedError } from '../../errors.js';
import { serializeUser } from '../../services/auth-service.js';

export const AUTH_COOKIE = 'token';

/** Opțiunile cookie-ului de sesiune (Contracte: httpOnly, SameSite=Lax, Secure din config, 8 h). */
export function authCookieOptions(config) {
  return {
    httpOnly: true,
    sameSite: 'lax',
    secure: config.auth.cookieSecure,
    path: '/',
  };
}

/** @param {ReturnType<import('../../services/auth-service.js').createAuthService>} authService */
export function createRequireAuth(authService) {
  return async function requireAuth(req, _res, next) {
    const user = await authService.authenticate(req.cookies?.[AUTH_COOKIE]);
    req.user = serializeUser(user);
    next();
  };
}

/** Permite doar rolurile date; se folosește DUPĂ requireAuth. */
export function requireRole(...roles) {
  if (roles.length === 0) throw new TypeError('requireRole() are nevoie de cel puțin un rol.');
  return function checkRole(req, _res, next) {
    if (!req.user) throw new UnauthenticatedError();
    if (!roles.includes(req.user.role)) throw new ForbiddenError();
    next();
  };
}
