// Erorile aplicației: fiecare are statusul HTTP și codul stabil din Contracte → „Formatul erorilor”.
// Handler-ul de erori (Etapa 2) le transformă în { error: { code, message, details } }.
import { API_ERROR_CODE } from '@catalog/shared/constants.js';

export class AppError extends Error {
  constructor(status, code, message, details) {
    super(message);
    this.name = 'AppError';
    this.status = status;
    this.code = code;
    if (details !== undefined) this.details = details;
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
