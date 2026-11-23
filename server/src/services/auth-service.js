// Autentificarea (Contracte → „Convenții generale” și „Endpointuri → Autentificare”).
// - parolele: bcrypt, cost 12 (bcryptjs: același format $2b$, fără modul nativ);
// - același răspuns pentru email inexistent, parolă greșită sau cont inactiv (INVALID_CREDENTIALS),
//   și aproximativ același timp de răspuns, ca să nu se poată afla ce emailuri există;
// - tokenul: JWT HS256 cu `sub` = id-ul utilizatorului; rolul și starea contului NU sunt în token,
//   se citesc din baza de date la fiecare cerere (requireAuth).
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { InvalidCredentialsError, UnauthenticatedError } from '../errors.js';

export const BCRYPT_COST = 12;
const JWT_ALGORITHM = 'HS256';

/** Hash-ul unei parole noi (crearea / schimbarea parolei unui utilizator). */
export function hashPassword(password) {
  return bcrypt.hash(password, BCRYPT_COST);
}

// Hash folosit când emailul nu există: compararea durează cât una reală (același cost).
let dummyHash = null;
const getDummyHash = () => (dummyHash ??= bcrypt.hash('parola-inexistenta', BCRYPT_COST));

/** Utilizatorul trimis clientului: { id, email, name, role, isActive }. */
export function serializeUser(user) {
  return {
    id: user.id,
    email: user.email,
    name: user.name,
    role: user.role,
    isActive: Boolean(user.isActive),
  };
}

/**
 * @param {object} deps
 * @param {ReturnType<import('../config/index.js').loadConfig>} deps.config
 * @param {object} deps.models
 */
export function createAuthService({ config, models }) {
  const { User } = models;
  const { jwtSecret, sessionSeconds } = config.auth;

  /** Verifică emailul și parola; întoarce utilizatorul sau aruncă INVALID_CREDENTIALS. */
  async function login(email, password) {
    const user = await User.findOne({ where: { email: email.trim().toLowerCase() } });
    const hash = user?.passwordHash ?? (await getDummyHash());
    const matches = await bcrypt.compare(password, hash);
    if (!user || !matches || !user.isActive) throw new InvalidCredentialsError();
    return user;
  }

  function signToken(user) {
    return jwt.sign({}, jwtSecret, {
      algorithm: JWT_ALGORITHM,
      subject: String(user.id),
      expiresIn: sessionSeconds,
    });
  }

  /** Întoarce id-ul utilizatorului din token sau aruncă UNAUTHENTICATED (lipsă, expirat, fals). */
  function verifyToken(token) {
    if (!token) throw new UnauthenticatedError();
    let payload;
    try {
      payload = jwt.verify(token, jwtSecret, { algorithms: [JWT_ALGORITHM] });
    } catch (error) {
      throw new UnauthenticatedError(
        error.name === 'TokenExpiredError'
          ? 'Sesiunea a expirat. Autentifică-te din nou.'
          : 'Trebuie să te autentifici.',
      );
    }
    const userId = Number(payload.sub);
    if (!Number.isSafeInteger(userId) || userId <= 0) throw new UnauthenticatedError();
    return userId;
  }

  /** Utilizatorul activ din token, citit din baza de date; altfel UNAUTHENTICATED. */
  async function authenticate(token) {
    const user = await User.findByPk(verifyToken(token));
    if (!user || !user.isActive) throw new UnauthenticatedError();
    return user;
  }

  return { login, signToken, verifyToken, authenticate };
}
