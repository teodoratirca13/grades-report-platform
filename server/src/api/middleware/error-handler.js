// Un singur handler de erori pentru tot API-ul (Contracte → „Formatul erorilor”).
// Orice răspuns 4xx / 5xx are forma { error: { code, message, details? } }.
// - AppError: statusul, codul, mesajul și detaliile ei.
// - JSON invalid în corpul cererii: 400 VALIDATION_ERROR.
// - Orice altă eroare: 500 INTERNAL_ERROR, cu mesaj generic. Un 500 nu conține NICIODATĂ stack
//   trace sau mesajul intern al erorii (nici în dezvoltare); detaliile ajung doar în log.
import { API_ERROR_CODE } from '@catalog/shared/constants.js';
import { AppError, NotFoundError, ValidationError } from '../../errors.js';

export const INTERNAL_ERROR_MESSAGE = 'A apărut o eroare neașteptată. Încearcă din nou.';

/** Erorile produse de body-parser (express.json) înainte să ajungă cererea la rută. */
function fromBodyParser(error) {
  if (error?.type === 'entity.parse.failed') {
    return new ValidationError([
      { field: 'body', code: 'INVALID_JSON', message: 'Corpul cererii nu este JSON valid.' },
    ]);
  }
  if (error?.type === 'entity.too.large') {
    return new ValidationError([
      { field: 'body', code: 'TOO_LARGE', message: 'Corpul cererii este prea mare.' },
    ]);
  }
  if (error?.type === 'encoding.unsupported' || error?.type === 'charset.unsupported') {
    return new ValidationError([
      {
        field: 'body',
        code: 'INVALID_ENCODING',
        message: 'Codificarea cererii nu este acceptată.',
      },
    ]);
  }
  return null;
}

export function toErrorBody(error) {
  const body = { error: { code: error.code, message: error.message } };
  if (error.details !== undefined) body.error.details = error.details;
  return body;
}

/** Ultimul middleware pentru rutele care nu există. */
export function notFoundHandler(req, _res, next) {
  next(new NotFoundError(`Ruta ${req.method} ${req.path} nu există.`));
}

/** @param {{ logger: ReturnType<import('../../logger.js').createLogger> }} deps */
export function createErrorHandler({ logger }) {
  // Express recunoaște un middleware de erori după cei 4 parametri: `next` trebuie să rămână.
  // eslint-disable-next-line no-unused-vars
  return function errorHandler(error, req, res, next) {
    if (res.headersSent) {
      // Răspunsul (ex. un export în streaming) a început deja: nu mai putem trimite JSON.
      logger.error('Eroare după trimiterea antetelor', {
        method: req.method,
        path: req.path,
        error,
      });
      req.socket?.destroy();
      return;
    }

    const known = error instanceof AppError ? error : fromBodyParser(error);
    if (known) {
      if (known.status >= 500) logger.error('Eroare de server', { path: req.path, error });
      res.status(known.status).json(toErrorBody(known));
      return;
    }

    logger.error('Eroare neașteptată', { method: req.method, path: req.path, error });
    res
      .status(500)
      .json({ error: { code: API_ERROR_CODE.INTERNAL_ERROR, message: INTERNAL_ERROR_MESSAGE } });
  };
}
