// Erorile aplicației: fiecare are statusul HTTP și codul stabil din Contracte → „Formatul erorilor”.
// Handler-ul de erori (api/middleware/error-handler.js) le transformă în
// { error: { code, message, details } }. `message` e un text implicit, sigur de afișat; frontendul
// decide după `code`.
import { API_ERROR_CODE } from '@catalog/shared/constants.js';

const C = API_ERROR_CODE;

export class AppError extends Error {
  constructor(status, code, message, details) {
    super(message);
    this.name = 'AppError';
    this.status = status;
    this.code = code;
    if (details !== undefined) this.details = details;
  }
}

/**
 * 400 VALIDATION_ERROR. `details`: [{ field, code, message }] (ex. code REQUIRED, UNKNOWN_FIELD).
 */
export class ValidationError extends AppError {
  constructor(details = [], message = 'Datele trimise nu sunt valide.') {
    super(400, C.VALIDATION_ERROR, message, details);
    this.name = 'ValidationError';
  }
}

/** Alte erori 400 cu cod propriu (INVALID_CSV_HEADER, EMPTY_FILE, MISSING_IDEMPOTENCY_KEY…). */
export class BadRequestError extends AppError {
  constructor(code, message, details) {
    super(400, code, message, details);
    this.name = 'BadRequestError';
  }
}

/** 401: lipsește cookie-ul, tokenul a expirat sau contul e inactiv. */
export class UnauthenticatedError extends AppError {
  constructor(message = 'Trebuie să te autentifici.') {
    super(401, C.UNAUTHENTICATED, message);
    this.name = 'UnauthenticatedError';
  }
}

/** 401: același mesaj pentru email și parolă greșite. */
export class InvalidCredentialsError extends AppError {
  constructor() {
    super(401, C.INVALID_CREDENTIALS, 'Emailul sau parola nu sunt corecte.');
    this.name = 'InvalidCredentialsError';
  }
}

/** 403: rolul nu are voie la endpoint. (Un obiect al altcuiva dă 404, nu 403.) */
export class ForbiddenError extends AppError {
  constructor(message = 'Nu ai drepturi pentru această operație.') {
    super(403, C.FORBIDDEN, message);
    this.name = 'ForbiddenError';
  }
}

/** 409 cu cod propriu (EMAIL_TAKEN, SESSION_HAS_GRADES, IDEMPOTENCY_KEY_REUSED…). */
export class ConflictError extends AppError {
  constructor(code, message, details) {
    super(409, code, message, details);
    this.name = 'ConflictError';
  }
}

/** 413 FILE_TOO_LARGE. */
export class FileTooLargeError extends AppError {
  constructor(maxMb) {
    super(413, C.FILE_TOO_LARGE, `Fișierul depășește ${maxMb} MB.`);
    this.name = 'FileTooLargeError';
  }
}

/** 415 UNSUPPORTED_FILE_TYPE. */
export class UnsupportedFileTypeError extends AppError {
  constructor() {
    super(415, C.UNSUPPORTED_FILE_TYPE, 'Fișierul trebuie să aibă extensia .csv.');
    this.name = 'UnsupportedFileTypeError';
  }
}

/** 429 RATE_LIMITED. */
export class RateLimitedError extends AppError {
  constructor(message = 'Prea multe încercări. Încearcă din nou peste un minut.') {
    super(429, C.RATE_LIMITED, message);
    this.name = 'RateLimitedError';
  }
}

export class NotFoundError extends AppError {
  constructor(message = 'Resursa nu există.') {
    super(404, API_ERROR_CODE.NOT_FOUND, message);
    this.name = 'NotFoundError';
  }
}

export class InvalidTransitionError extends AppError {
  constructor(from, to) {
    super(
      409,
      API_ERROR_CODE.INVALID_TRANSITION,
      `Importul nu poate trece din starea ${from ?? 'curentă'} în ${to}.`,
    );
    this.name = 'InvalidTransitionError';
    this.from = from;
    this.to = to;
  }
}

export class NotRetryableError extends AppError {
  constructor(failureCode) {
    super(
      409,
      API_ERROR_CODE.NOT_RETRYABLE,
      'Importul nu poate fi reluat: încarcă un fișier corectat.',
    );
    this.name = 'NotRetryableError';
    this.failureCode = failureCode;
  }
}
