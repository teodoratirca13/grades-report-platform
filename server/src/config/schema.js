// Schema configurației (Contracte → „Configurație”). Valorile implicite vin din contract și din
// shared/constants.js, ca să nu existe două surse pentru aceeași limită.
import { z } from 'zod';
import { LIMITS } from '@catalog/shared/constants.js';

/** Valoarea din .env.example: acceptată în dezvoltare, refuzată în producție. */
export const EXAMPLE_JWT_SECRET = 'dev-only-change-me-dev-only-change-me-0000';

const int = (fallback, min = 0) => z.coerce.number().int().min(min).default(fallback);

const bool = (fallback) =>
  z
    .enum(['true', 'false', '1', '0'], { message: 'trebuie să fie true sau false' })
    .default(String(fallback))
    .transform((value) => value === 'true' || value === '1');

/** Variabilă opțională: un șir gol în .env înseamnă „nesetat”. */
const optional = (schema) =>
  z.preprocess((value) => (value === '' ? undefined : value), schema.optional());

export const envSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    PORT: int(3000, 1),
    DATABASE_PATH: z.string().min(1).default('./data/catalog.sqlite'),

    JWT_SECRET: z
      .string({ message: 'lipsește (minimum 32 de caractere)' })
      .min(32, 'trebuie să aibă minimum 32 de caractere'),
    JWT_EXPIRES_IN: z
      .string()
      .regex(/^[1-9][0-9]*[smhd]$/, 'trebuie să fie o durată ca 8h, 30m, 1d sau 3600s')
      .default('8h'),
    COOKIE_SECURE: bool(false),

    UPLOAD_DIR: z.string().min(1).default('./data/uploads'),
    UPLOAD_TMP_DIR: z.string().min(1).default('./data/tmp'),
    MAX_UPLOAD_MB: int(LIMITS.MAX_UPLOAD_MB, 1),
    LOGIN_RATE_LIMIT: int(10, 1),

    BATCH_SIZE: int(LIMITS.BATCH_SIZE, 1).refine((n) => n <= 4000, {
      message: 'maximum 4000 (limita de parametri SQL, capcana C7)',
    }),
    WORKER_CONCURRENCY: int(LIMITS.WORKER_CONCURRENCY, 1),
    POLL_INTERVAL_MS: int(LIMITS.POLL_INTERVAL_MS, 1),
    LEASE_DURATION_MS: int(LIMITS.LEASE_DURATION_MS, 1),
    HEARTBEAT_INTERVAL_MS: int(LIMITS.HEARTBEAT_INTERVAL_MS, 1),
    MAX_ATTEMPTS: int(LIMITS.MAX_ATTEMPTS, 1),
    INVALID_THRESHOLD: z.coerce.number().min(0).max(1).default(LIMITS.INVALID_THRESHOLD),

    NOTIFY_URL: z.url().default('http://localhost:4010/notifications'),
    NOTIFY_TIMEOUT_MS: int(3000, 1),
    MOCK_NOTIFY_PORT: int(4010, 1),

    LOG_LEVEL: z
      .enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'])
      .default('info'),

    FAULT_CRASH_AT_ROW: optional(z.coerce.number().int().min(1)),
    FAULT_FAIL_AT_ROW: optional(z.coerce.number().int().min(1)),
    FAULT_FAIL_ONCE_AT_ROW: optional(z.coerce.number().int().min(1)),
  })
  .superRefine((env, ctx) => {
    if (env.NODE_ENV === 'production' && env.JWT_SECRET === EXAMPLE_JWT_SECRET) {
      ctx.addIssue({
        code: 'custom',
        path: ['JWT_SECRET'],
        message: 'în producție nu se folosește valoarea din .env.example',
      });
    }
    if (env.HEARTBEAT_INTERVAL_MS >= env.LEASE_DURATION_MS) {
      ctx.addIssue({
        code: 'custom',
        path: ['HEARTBEAT_INTERVAL_MS'],
        message: 'trebuie să fie mai mic decât LEASE_DURATION_MS',
      });
    }
  });
