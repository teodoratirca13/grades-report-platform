// Citirea și validarea configurației (capcana C20). Serverul și workerul citesc același .env, din
// rădăcina repozitoriului. O variabilă obligatorie lipsă sau invalidă oprește procesul cu un mesaj
// clar, în loc să apară erori ciudate mai târziu (ex. tokenuri semnate cu `undefined`).
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseEnv } from 'node:util';
import { envSchema } from './schema.js';

/** Rădăcina repozitoriului: căile relative din .env se rezolvă față de ea, nu față de cwd. */
export const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');

export class ConfigError extends Error {
  constructor(problems) {
    super(`Configurație invalidă:\n${problems.map((p) => `  - ${p}`).join('\n')}`);
    this.name = 'ConfigError';
    this.problems = problems;
  }
}

/** Citește .env (dacă există). Variabilele deja setate în mediu au prioritate. */
export function readEnvFile(file = path.join(ROOT_DIR, '.env')) {
  return existsSync(file) ? parseEnv(readFileSync(file, 'utf8')) : {};
}

/**
 * Validează variabilele și întoarce configurația (obiect înghețat, chei camelCase).
 * Aruncă ConfigError cu toate problemele găsite, nu doar prima.
 */
export function loadConfig(env = { ...readEnvFile(), ...process.env }) {
  const result = envSchema.safeParse(env);
  if (!result.success) {
    throw new ConfigError(
      result.error.issues.map((issue) => `${issue.path.join('.') || 'env'}: ${issue.message}`),
    );
  }

  const e = result.data;
  const resolvePath = (p) => path.resolve(ROOT_DIR, p);
  // Injectarea de defecte e activă doar în teste, ca să nu ajungă accidental în producție.
  const faults =
    e.NODE_ENV === 'test'
      ? {
          crashAtRow: e.FAULT_CRASH_AT_ROW ?? null,
          failAtRow: e.FAULT_FAIL_AT_ROW ?? null,
          failOnceAtRow: e.FAULT_FAIL_ONCE_AT_ROW ?? null,
        }
      : { crashAtRow: null, failAtRow: null, failOnceAtRow: null };

  return deepFreeze({
    env: e.NODE_ENV,
    isProduction: e.NODE_ENV === 'production',
    isTest: e.NODE_ENV === 'test',
    port: e.PORT,
    databasePath: resolvePath(e.DATABASE_PATH),
    auth: {
      jwtSecret: e.JWT_SECRET,
      jwtExpiresIn: e.JWT_EXPIRES_IN,
      // Aceeași durată pentru token și cookie, în secunde.
      sessionSeconds: durationToSeconds(e.JWT_EXPIRES_IN),
      cookieSecure: e.COOKIE_SECURE,
      loginRateLimit: e.LOGIN_RATE_LIMIT,
    },
    upload: {
      dir: resolvePath(e.UPLOAD_DIR),
      tmpDir: resolvePath(e.UPLOAD_TMP_DIR),
      maxBytes: e.MAX_UPLOAD_MB * 1024 * 1024,
    },
    worker: {
      batchSize: e.BATCH_SIZE,
      concurrency: e.WORKER_CONCURRENCY,
      pollIntervalMs: e.POLL_INTERVAL_MS,
      leaseDurationMs: e.LEASE_DURATION_MS,
      heartbeatIntervalMs: e.HEARTBEAT_INTERVAL_MS,
      maxAttempts: e.MAX_ATTEMPTS,
      invalidThreshold: e.INVALID_THRESHOLD,
      faults,
    },
    notify: {
      url: e.NOTIFY_URL,
      timeoutMs: e.NOTIFY_TIMEOUT_MS,
      mockPort: e.MOCK_NOTIFY_PORT,
    },
    logLevel: e.LOG_LEVEL,
  });
}

const DURATION_UNITS = { s: 1, m: 60, h: 3600, d: 86_400 };

/** „8h” → 28800 (formatul e verificat de schemă). */
export function durationToSeconds(value) {
  return Number(value.slice(0, -1)) * DURATION_UNITS[value.slice(-1)];
}

function deepFreeze(obj) {
  for (const value of Object.values(obj)) {
    if (value && typeof value === 'object') deepFreeze(value);
  }
  return Object.freeze(obj);
}

/**
 * Pentru punctele de intrare (server, worker, scripturi): încarcă configurația sau oprește
 * procesul cu un mesaj clar.
 */
export function loadConfigOrExit() {
  try {
    return loadConfig();
  } catch (error) {
    if (!(error instanceof ConfigError)) throw error;
    console.error(`${error.message}\nVezi .env.example pentru lista completă de variabile.`);
    process.exit(1);
  }
}
