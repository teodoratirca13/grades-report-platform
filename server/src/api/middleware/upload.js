// Primirea fișierului CSV la upload (capcana C8): multer cu diskStorage în UPLOAD_TMP_DIR, nume
// generat pe disc, limită MAX_UPLOAD_MB.
//
// Middleware-ul NU răspunde singur cu 413 / 415: ordinea verificărilor din Contracte („Upload, caz cu
// caz”) pune cheia de idempotență reutilizată (409) înaintea extensiei și a mărimii. De aceea:
// - un fișier prea mare e marcat în `req.upload.tooLarge` (multer a șters deja bucata scrisă);
// - extensia o verifică ruta, după idempotență.
// Rezultatul: `req.upload = { file, tooLarge }`, cu `file` = fișierul multer sau null.
import { randomUUID } from 'node:crypto';
import { mkdir } from 'node:fs/promises';
import multer from 'multer';
import { ValidationError } from '../../errors.js';

/** Singurul câmp acceptat în corpul multipart (Contracte: „multipart/form-data cu câmpul file”). */
export const UPLOAD_FIELD = 'file';

/** Fișierele în curs de upload au extensia .upload: nu se confundă cu cele acceptate (.csv). */
const TMP_SUFFIX = '.upload';

const invalidUpload = (field, code, message) => new ValidationError([{ field, code, message }]);

/** Erorile de multer care nu țin de mărime devin 400 VALIDATION_ERROR (cu `details`). */
function toUploadError(error) {
  switch (error.code) {
    case 'LIMIT_UNEXPECTED_FILE':
    case 'LIMIT_FIELD_COUNT':
    case 'LIMIT_FIELD_KEY':
    case 'LIMIT_FIELD_VALUE':
      return invalidUpload(
        error.field || 'body',
        'UNKNOWN_FIELD',
        `Corpul cererii trebuie să conțină doar câmpul „${UPLOAD_FIELD}”.`,
      );
    case 'LIMIT_FILE_COUNT':
      return invalidUpload(UPLOAD_FIELD, 'TOO_MANY_FILES', 'Se poate încărca un singur fișier.');
    default:
      return invalidUpload('body', 'INVALID_MULTIPART', 'Corpul multipart al cererii nu e valid.');
  }
}

/** O eroare a sistemului de fișiere (disc plin, drepturi) e problema serverului, nu a cererii. */
const isFileSystemError = (error) => typeof error?.syscall === 'string';

/** @param {{ upload: { tmpDir: string, maxBytes: number } }} config */
export function createUploadMiddleware(config) {
  const { tmpDir, maxBytes } = config.upload;

  const receive = multer({
    storage: multer.diskStorage({
      // Creat la fiecare upload (nu doar la pornire), ca ștergerea folderului să nu strice serverul.
      destination: (_req, _file, cb) => {
        mkdir(tmpDir, { recursive: true }).then(() => cb(null, tmpDir), cb);
      },
      filename: (_req, _file, cb) => cb(null, `${randomUUID()}${TMP_SUFFIX}`),
    }),
    limits: { fileSize: maxBytes, files: 1, fields: 0 },
    // Browserele trimit numele fișierului în UTF-8 („note-iarnă.csv”).
    defParamCharset: 'utf8',
  }).single(UPLOAD_FIELD);

  return function receiveUpload(req, res, next) {
    receive(req, res, (error) => {
      if (!error) {
        req.upload = { file: req.file ?? null, tooLarge: false };
        next();
        return;
      }
      if (error instanceof multer.MulterError && error.code === 'LIMIT_FILE_SIZE') {
        req.upload = { file: null, tooLarge: true };
        next();
        return;
      }
      next(isFileSystemError(error) ? error : toUploadError(error));
    });
  };
}
