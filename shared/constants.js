// Constantele comune (decizia D10): scrise o singură dată, folosite de server, worker și client.
// Fișierul e importat și de client (browser), deci aici NU intră cod Node.

const freeze = (obj) => Object.freeze(obj);

// --- Importuri ---

export const IMPORT_STATUS = freeze({
  QUEUED: 'QUEUED',
  VALIDATING: 'VALIDATING',
  APPLYING: 'APPLYING',
  COMPLETED: 'COMPLETED',
  FAILED: 'FAILED',
  CANCELLED: 'CANCELLED',
});

export const IMPORT_STATUSES = freeze(Object.values(IMPORT_STATUS));

/** Stări în care importul nu mai avansează (au finished_at). */
export const FINAL_IMPORT_STATUSES = freeze([
  IMPORT_STATUS.COMPLETED,
  IMPORT_STATUS.FAILED,
  IMPORT_STATUS.CANCELLED,
]);

/** Stări în care workerul lucrează la import (au lease). */
export const ACTIVE_IMPORT_STATUSES = freeze([IMPORT_STATUS.VALIDATING, IMPORT_STATUS.APPLYING]);

/** Stări din care importul poate fi anulat (T10). */
export const CANCELLABLE_IMPORT_STATUSES = freeze([IMPORT_STATUS.QUEUED, IMPORT_STATUS.VALIDATING]);

/** Codurile de eșec ale unui import (imports.failure_code). */
export const FAILURE_CODE = freeze({
  VALIDATION_THRESHOLD_EXCEEDED: 'VALIDATION_THRESHOLD_EXCEEDED',
  MALFORMED_CSV: 'MALFORMED_CSV',
  FILE_NOT_FOUND: 'FILE_NOT_FOUND',
  MAX_ATTEMPTS_EXCEEDED: 'MAX_ATTEMPTS_EXCEEDED',
});

export const FAILURE_CODES = freeze(Object.values(FAILURE_CODE));

/** Doar MAX_ATTEMPTS_EXCEEDED permite retry manual (T11); celelalte sunt definitive. */
export const RETRYABLE_FAILURE_CODES = freeze([FAILURE_CODE.MAX_ATTEMPTS_EXCEEDED]);

// --- Erori pe rând (row_errors.code), cele 12 coduri din Contractul CSV ---

export const ROW_ERROR_CODE = freeze({
  WRONG_COLUMN_COUNT: 'WRONG_COLUMN_COUNT',
  REQUIRED: 'REQUIRED',
  INVALID_FORMAT: 'INVALID_FORMAT',
  OUT_OF_RANGE: 'OUT_OF_RANGE',
  UNKNOWN_STUDENT: 'UNKNOWN_STUDENT',
  UNKNOWN_DISCIPLINE: 'UNKNOWN_DISCIPLINE',
  UNKNOWN_SESSION: 'UNKNOWN_SESSION',
  DATE_OUTSIDE_SESSION: 'DATE_OUTSIDE_SESSION',
  DATE_IN_FUTURE: 'DATE_IN_FUTURE',
  NOT_DISCIPLINE_OWNER: 'NOT_DISCIPLINE_OWNER',
  DUPLICATE_IN_FILE: 'DUPLICATE_IN_FILE',
  GRADE_CONFLICT: 'GRADE_CONFLICT',
});

export const ROW_ERROR_CODES = freeze(Object.values(ROW_ERROR_CODE));

export const ROW_ERROR_PHASE = freeze({
  VALIDATION: 'VALIDATION',
  APPLY: 'APPLY',
});

export const ROW_ERROR_PHASES = freeze(Object.values(ROW_ERROR_PHASE));

/** row_errors.column_name pentru erorile pe tot rândul (C5: NOT NULL, deci șir gol, nu NULL). */
export const WHOLE_ROW_COLUMN = '';

// --- Fișierul CSV ---

/** Coloanele obligatorii din antet, în ordinea din șablon. */
export const CSV_COLUMNS = freeze(['matricol', 'cod_disciplina', 'sesiune', 'nota', 'data_examen']);

export const CSV_DELIMITERS = freeze([',', ';']);

// --- Utilizatori ---

export const ROLE = freeze({
  ADMIN: 'ADMIN',
  PROFESSOR: 'PROFESSOR',
});

export const ROLES = freeze(Object.values(ROLE));

// --- Sesiuni ---

export const SESSION_TYPE = freeze({
  IARNA: 'IARNA',
  VARA: 'VARA',
  RESTANTE: 'RESTANTE',
});

export const SESSION_TYPES = freeze(Object.values(SESSION_TYPE));

// --- Notificări ---

export const NOTIFICATION_STATUS = freeze({
  PENDING: 'PENDING',
  SENT: 'SENT',
  FAILED: 'FAILED',
});

export const NOTIFICATION_STATUSES = freeze(Object.values(NOTIFICATION_STATUS));

// --- Codurile de eroare ale API-ului (error.code) ---

export const API_ERROR_CODE = freeze({
  VALIDATION_ERROR: 'VALIDATION_ERROR',
  INVALID_CSV_HEADER: 'INVALID_CSV_HEADER',
  EMPTY_FILE: 'EMPTY_FILE',
  MISSING_IDEMPOTENCY_KEY: 'MISSING_IDEMPOTENCY_KEY',
  MALFORMED_CSV: 'MALFORMED_CSV',
  UNAUTHENTICATED: 'UNAUTHENTICATED',
  INVALID_CREDENTIALS: 'INVALID_CREDENTIALS',
  FORBIDDEN: 'FORBIDDEN',
  NOT_FOUND: 'NOT_FOUND',
  INVALID_TRANSITION: 'INVALID_TRANSITION',
  NOT_RETRYABLE: 'NOT_RETRYABLE',
  IDEMPOTENCY_KEY_REUSED: 'IDEMPOTENCY_KEY_REUSED',
  EMAIL_TAKEN: 'EMAIL_TAKEN',
  DISCIPLINE_CODE_TAKEN: 'DISCIPLINE_CODE_TAKEN',
  MATRICOL_TAKEN: 'MATRICOL_TAKEN',
  SESSION_CODE_TAKEN: 'SESSION_CODE_TAKEN',
  USER_HAS_DISCIPLINES: 'USER_HAS_DISCIPLINES',
  CANNOT_MODIFY_SELF: 'CANNOT_MODIFY_SELF',
  SESSION_HAS_GRADES: 'SESSION_HAS_GRADES',
  FILE_TOO_LARGE: 'FILE_TOO_LARGE',
  UNSUPPORTED_FILE_TYPE: 'UNSUPPORTED_FILE_TYPE',
  RATE_LIMITED: 'RATE_LIMITED',
  INTERNAL_ERROR: 'INTERNAL_ERROR',
});

// --- Limite ---

export const LIMITS = freeze({
  // Upload
  MAX_UPLOAD_MB: 50,
  ORIGINAL_FILENAME_MAX_LENGTH: 255,
  RAW_VALUE_MAX_LENGTH: 200,

  // Note și validare
  GRADE_MIN: 1,
  GRADE_MAX: 10,
  PASSING_GRADE: 5,
  INVALID_THRESHOLD: 0.05,

  // Paginare
  PAGE_SIZE_DEFAULT: 20,
  PAGE_SIZE_MAX: 100,
  CURSOR_LIMIT_DEFAULT: 50,
  CURSOR_LIMIT_MAX: 100,

  // Utilizatori
  PASSWORD_MIN_LENGTH: 8,
  NAME_MIN_LENGTH: 2,
  NAME_MAX_LENGTH: 100,

  // Studenți și discipline
  STUDY_YEAR_MIN: 1,
  STUDY_YEAR_MAX: 3,
  CREDITS_MIN: 1,
  CREDITS_MAX: 30,

  // Worker (valori implicite; serverul și workerul le pot suprascrie din .env)
  BATCH_SIZE: 1000,
  WORKER_CONCURRENCY: 5,
  POLL_INTERVAL_MS: 1000,
  LEASE_DURATION_MS: 30_000,
  HEARTBEAT_INTERVAL_MS: 10_000,
  MAX_ATTEMPTS: 3,
  BACKOFF_MS: freeze([1000, 4000, 16_000]),

  // UI
  IMPORT_POLL_INTERVAL_MS: 2000,
});

/** Matricol: 2 litere mari + 5 cifre (ex. IE10234), la fel ca CHECK-ul din students. */
export const MATRICOL_PATTERN = /^[A-Z]{2}[0-9]{5}$/;

/** An universitar: YYYY-YYYY (ex. 2026-2027). */
export const ACADEMIC_YEAR_PATTERN = /^[0-9]{4}-[0-9]{4}$/;

// --- Coloanele CSV-urilor exportate (decizia D18) ---
// Scrise o singură dată, aici: serverul le folosește la export, iar clientul le poate afișa.
// Separator virgulă, BOM UTF-8; numerele sunt cele din JSON (media cu 2 zecimale, rata de
// promovare între 0 și 1 cu 4 zecimale, punct ca separator zecimal).

export const EXPORT_COLUMNS = freeze({
  /** Erorile unui import (GET /api/imports/:id/errors/export). */
  IMPORT_ERRORS: freeze(['rand', 'coloana', 'cod_eroare', 'mesaj', 'valoare', 'faza']),
  /** Catalogul R4 (GET /api/grades/export). */
  GRADES: freeze([
    'matricol',
    'nume',
    'prenume',
    'grupa',
    'cod_disciplina',
    'disciplina',
    'sesiune',
    'nota',
    'data_examen',
  ]),
  /** R1, situația pe discipline. */
  REPORT_DISCIPLINES: freeze([
    'cod_disciplina',
    'disciplina',
    'numar_note',
    'media',
    'nota_minima',
    'nota_maxima',
    'rata_promovare',
  ]),
  /** R2, distribuția notelor (mereu 10 rânduri). */
  REPORT_DISTRIBUTION: freeze(['nota', 'numar_note']),
  /** R3, situația pe grupe. */
  REPORT_GROUPS: freeze(['grupa', 'numar_note', 'media', 'rata_promovare']),
});
