// Obiectul import din răspunsurile API (Contracte → „Endpointuri → Importuri → Obiectul import”).
// O SINGURĂ funcție, folosită de toate rutele de import (upload, listă, detalii, anulare, retry),
// ca forma răspunsului să nu difere între ele.
//
// Câmpurile interne NU apar niciodată: storedPath, fileHash, idempotencyKey, workerId, leaseUntil,
// checkpoint-urile, availableAt. Lista e scrisă explicit (whitelist), ca o coloană nouă în model să
// nu ajungă în răspuns din greșeală.
import { IMPORT_STATUS } from '@catalog/shared/constants.js';
import { canCancel, canRetry } from '../../services/import-state-service.js';

/** Atributele utilizatorului încărcate cu `include: uploader` (doar ce apare în răspuns). */
export const UPLOADER_ATTRIBUTES = Object.freeze(['id', 'name']);

/** `include` pentru interogările care întorc importuri serializabile. */
export function uploaderInclude(User) {
  return { model: User, as: 'uploader', attributes: [...UPLOADER_ATTRIBUTES] };
}

const iso = (date) => (date ? new Date(date).toISOString() : null);

/**
 * Progresul, calculat din processed_rows:
 * - VALIDATING: done = rânduri de date validate, total = totalRows;
 * - APPLYING:   done = rânduri valide procesate în aplicare, total = validRows;
 * - QUEUED și stările finale: null.
 * `done` nu depășește niciodată `total` (bara de progres nu trece de 100%).
 */
export function importProgress(imp) {
  let total;
  if (imp.status === IMPORT_STATUS.VALIDATING) total = imp.totalRows;
  else if (imp.status === IMPORT_STATUS.APPLYING) total = imp.validRows;
  else return null;
  return { phase: imp.status, done: Math.min(imp.processedRows, total), total };
}

/**
 * @param {object} imp instanța Import, încărcată cu `include: uploaderInclude(User)`
 * @param {{ id: number, role: string }} user utilizatorul autentificat (pentru canCancel / canRetry)
 */
export function serializeImport(imp, user) {
  if (!imp.uploader) {
    throw new TypeError('serializeImport() are nevoie de importul încărcat cu uploader.');
  }
  return {
    id: imp.id,
    status: imp.status,
    originalFilename: imp.originalFilename,
    fileSize: imp.fileSize,
    uploader: { id: imp.uploader.id, name: imp.uploader.name },
    runNumber: imp.runNumber,
    totalRows: imp.totalRows,
    progress: importProgress(imp),
    validRows: imp.validRows,
    invalidRows: imp.invalidRows,
    skippedRows: imp.skippedRows,
    appliedRows: imp.appliedRows,
    errorCount: imp.errorCount,
    attempts: imp.attempts,
    failureCode: imp.failureCode ?? null,
    failureMessage: imp.failureMessage ?? null,
    createdAt: iso(imp.createdAt),
    startedAt: iso(imp.startedAt),
    validatedAt: iso(imp.validatedAt),
    finishedAt: iso(imp.finishedAt),
    canCancel: canCancel(imp, user),
    canRetry: canRetry(imp, user),
  };
}
