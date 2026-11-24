// Uploadul unui fișier CSV: POST /api/imports (Contracte → „Endpointuri → Importuri → Upload, caz cu
// caz”). Ordinea verificărilor e FIXĂ, ca răspunsul să fie predictibil (testele clientului și
// scenariul „cereri duplicate” depind de ea):
//
//   1. Idempotency-Key lipsă / ne-UUID → 400            (în rută, înainte de multer)
//   2. aceeași cheie, același utilizator: hash egal → 200 duplicate; altfel → 409 IDEMPOTENCY_KEY_REUSED
//   3. extensia nu e .csv → 415; fișierul depășește MAX_UPLOAD_MB → 413
//   4. antet invalid / CSV corupt / niciun rând → 400 INVALID_CSV_HEADER / MALFORMED_CSV / EMPTY_FILE
//   5. un import ne-anulat al aceluiași utilizator cu același hash → 200 duplicate
//   6. altfel → importul nou (T1), fișierul mutat la UPLOAD_DIR/<id>.csv → 202
//
// Fișierul e citit O SINGURĂ dată, în streaming, de analyzeCsv (shared/csv.js, D9): SHA-256, antet,
// număr de rânduri și CSV corupt, toate în aceeași trecere. Rezultatele se aplică apoi în ordinea de
// mai sus (hash-ul e necesar la pasul 2 chiar dacă fișierul e invalid).
//
// Invariantul I1 (o cerere repetată nu creează un al doilea import): două cereri identice simultane
// pot trece amândouă de pașii 2 și 5. Inserarea celei de-a doua e respinsă de UNIQUE (cheia de
// idempotență sau indexul parțial pe hash); prindem eroarea, citim importul câștigător și răspundem
// 200 cu el. Fișierul temporar al cererii pierzătoare se șterge (în `finally`).
import { createReadStream } from 'node:fs';
import path from 'node:path';
import { Op, UniqueConstraintError } from 'sequelize';
import { API_ERROR_CODE, IMPORT_STATUS, LIMITS } from '@catalog/shared/constants.js';
import { analyzeCsv } from '@catalog/shared/csv.js';
import { uploaderInclude } from '../api/serializers/import.js';
import { withImmediateTransaction } from '../db/transaction.js';
import {
  BadRequestError,
  ConflictError,
  FileTooLargeError,
  UnsupportedFileTypeError,
  ValidationError,
} from '../errors.js';
import { moveFile, removeFile, resolveStoredPath, storedPathFor } from '../uploads.js';

const BYTES_PER_MB = 1024 * 1024;

/** Câte inserări încercăm când pierdem o cursă, dar câștigătorul nu mai e găsit (vezi createImport). */
const MAX_CREATE_ATTEMPTS = 3;

export const UPLOAD_STATUS = Object.freeze({ CREATED: 202, DUPLICATE: 200 });

export function hasCsvExtension(filename) {
  return path.extname(filename ?? '').toLowerCase() === '.csv';
}

const keyReused = () =>
  new ConflictError(
    API_ERROR_CODE.IDEMPOTENCY_KEY_REUSED,
    'Cheia de idempotență a fost folosită deja pentru alt fișier.',
  );

const fileError = (code, message) => new ValidationError([{ field: 'file', code, message }]);

/**
 * @param {object} deps
 * @param {ReturnType<import('../config/index.js').loadConfig>} deps.config
 * @param {import('sequelize').Sequelize} deps.sequelize
 * @param {object} deps.models
 * @param {ReturnType<import('./import-state-service.js').createImportStateService>} deps.stateService
 * @param {ReturnType<import('../logger.js').createLogger>} deps.logger
 */
export function createImportUploadService({ config, sequelize, models, stateService, logger }) {
  const { Import, User } = models;
  const maxMb = config.upload.maxBytes / BYTES_PER_MB;

  const withUploader = (where, transaction) =>
    Import.findOne({ where, include: [uploaderInclude(User)], transaction });

  const findByKey = (uploaderId, idempotencyKey) => withUploader({ uploaderId, idempotencyKey });

  const findActiveByHash = (uploaderId, fileHash) =>
    withUploader({ uploaderId, fileHash, status: { [Op.ne]: IMPORT_STATUS.CANCELLED } });

  const duplicate = (imp) => ({ status: UPLOAD_STATUS.DUPLICATE, import: imp });

  /** Pasul 2: aceeași cheie → același fișier (200) sau alt fișier (409). */
  function resolveSameKey(existing, fileHash) {
    if (existing.fileHash === fileHash) return duplicate(existing);
    throw keyReused();
  }

  /**
   * T1 + mutarea fișierului, în aceeași tranzacție IMMEDIATE: importul devine vizibil pentru worker
   * (la commit) doar după ce fișierul e deja la locul lui. Dacă tranzacția eșuează după mutare,
   * fișierul mutat se șterge, ca să nu rămână orfan în UPLOAD_DIR.
   */
  async function insertAndStore({ user, idempotencyKey, file, analysis }) {
    let storedFile = null;
    try {
      const id = await withImmediateTransaction(sequelize, async (transaction) => {
        const created = await stateService.createQueued(
          {
            uploaderId: user.id,
            originalFilename: file.originalname,
            // Id-ul nu e cunoscut înainte de inserare; calea finală se scrie imediat mai jos.
            storedPath: `pending/${file.filename}`,
            fileSize: analysis.size,
            fileHash: analysis.sha256,
            idempotencyKey,
            delimiter: analysis.delimiter,
            totalRows: analysis.totalRows,
          },
          { transaction },
        );
        const storedPath = storedPathFor(created.id);
        await Import.update(
          { storedPath },
          { where: { id: created.id }, transaction, silent: true },
        );
        storedFile = resolveStoredPath(config, storedPath);
        await moveFile(file.path, storedFile);
        return created.id;
      });
      return Import.findByPk(id, { include: [uploaderInclude(User)] });
    } catch (error) {
      if (storedFile) await removeFile(storedFile);
      throw error;
    }
  }

  /** Pașii 6 + cursa dintre cereri identice (I1). */
  async function createImport(params) {
    const { user, idempotencyKey, analysis } = params;
    for (let attempt = 1; attempt <= MAX_CREATE_ATTEMPTS; attempt += 1) {
      try {
        const imp = await insertAndStore(params);
        logger.info('Import creat', {
          importId: imp.id,
          uploaderId: user.id,
          totalRows: imp.totalRows,
          fileSize: imp.fileSize,
        });
        return { status: UPLOAD_STATUS.CREATED, import: imp };
      } catch (error) {
        if (!(error instanceof UniqueConstraintError)) throw error;
        // Am pierdut cursa: câștigătorul e deja salvat (tranzacția lui s-a încheiat înainte ca a
        // noastră să poată scrie). Îl căutăm în aceeași ordine ca verificările 2 și 5.
        const sameKey = await findByKey(user.id, idempotencyKey);
        if (sameKey) return resolveSameKey(sameKey, analysis.sha256);
        const sameFile = await findActiveByHash(user.id, analysis.sha256);
        if (sameFile) return duplicate(sameFile);
        // Câștigătorul a fost anulat între timp (D6): hash-ul e din nou liber, reîncercăm inserarea.
      }
    }
    throw new Error(`Importul nu a putut fi creat după ${MAX_CREATE_ATTEMPTS} încercări.`);
  }

  /**
   * @param {object} params
   * @param {{ id: number, role: string }} params.user
   * @param {string} params.idempotencyKey UUID deja validat (pasul 1, în rută)
   * @param {{ file: object|null, tooLarge: boolean }} params.upload rezultatul middleware-ului multer
   * @returns {Promise<{ status: 200|202, import: object }>} importul, încărcat cu uploader
   */
  async function upload({ user, idempotencyKey, upload: { file, tooLarge } }) {
    try {
      if (!file && !tooLarge) {
        throw fileError('REQUIRED', 'Alege un fișier CSV (câmpul „file”).');
      }

      const sameKey = await findByKey(user.id, idempotencyKey);

      if (tooLarge) {
        // Fișierul n-a fost citit integral, deci nu are hash; dar niciun import salvat nu poate avea
        // conținutul lui (toate sunt sub limită), așa că o cheie existentă e sigur pentru alt fișier.
        if (sameKey) throw keyReused();
        throw new FileTooLargeError(maxMb);
      }

      const analysis = await analyzeCsv(createReadStream(file.path));

      // 2. Aceeași cheie de idempotență.
      if (sameKey) return resolveSameKey(sameKey, analysis.sha256);

      // 3. Tipul fișierului (mărimea a fost verificată de multer, mai sus).
      if (!hasCsvExtension(file.originalname)) throw new UnsupportedFileTypeError();
      if (file.originalname.length > LIMITS.ORIGINAL_FILENAME_MAX_LENGTH) {
        throw fileError(
          'TOO_BIG',
          `Numele fișierului are peste ${LIMITS.ORIGINAL_FILENAME_MAX_LENGTH} de caractere.`,
        );
      }

      // 4. Conținutul: antet, CSV corupt, fișier gol.
      if (analysis.error) {
        const { code, message, details } = analysis.error;
        throw new BadRequestError(code, message, details);
      }

      // 5. Același fișier, încărcat deja de același utilizator (și neanulat).
      const sameFile = await findActiveByHash(user.id, analysis.sha256);
      if (sameFile) return duplicate(sameFile);

      // 6. Import nou.
      return await createImport({ user, idempotencyKey, file, analysis });
    } finally {
      // După mutare fișierul nu mai e aici (removeFile ignoră ENOENT); în toate celelalte cazuri
      // (duplicat, eroare, cursă pierdută) fișierul temporar se șterge.
      await removeFile(file?.path);
    }
  }

  return { upload };
}
