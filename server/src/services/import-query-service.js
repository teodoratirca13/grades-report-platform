// Citirile pentru importuri (Contracte → „Endpointuri → Importuri”): istoricul, un import, erorile
// pe rând și exportul lor. Scrierile (anulare, retry) trec prin serviciul de stări.
//
// Autorizarea (I7): profesorul vede doar importurile lui. Filtrul se pune în SERVER, indiferent de
// parametrii trimiși; un import al altuia întoarce 404, nu 403.
import { Op } from 'sequelize';
import { ROLE, WHOLE_ROW_COLUMN } from '@catalog/shared/constants.js';
import { NotFoundError } from '../errors.js';
import { findOwnedOr404 } from '../api/authorization.js';
import {
  cursorPage,
  decodeCursor,
  keysetWhere,
  offsetOptions,
  offsetPage,
} from '../api/pagination.js';
import { uploaderInclude } from '../api/serializers/import.js';

/** Câte erori se citesc deodată la export (memoria rămâne constantă, oricât de mare e exportul). */
export const EXPORT_BATCH_SIZE = 1000;

/** Câmpurile de sortare ale istoricului → atributele modelului (toate NOT NULL, C18). */
const IMPORT_SORT_ATTRIBUTES = Object.freeze({
  createdAt: 'createdAt',
  invalidRows: 'invalidRows',
});

/** Ordinea fixă a erorilor: rowNumber, apoi id. */
export const ROW_ERROR_ORDER = Object.freeze([
  ['rowNumber', 'ASC'],
  ['id', 'ASC'],
]);

/** Obiectul eroare pe rând: { id, rowNumber, column, code, message, rawValue, phase }. */
export function serializeRowError(rowError) {
  return {
    id: rowError.id,
    rowNumber: rowError.rowNumber,
    // '' în baza de date (C5) = eroare pe tot rândul; în API, null.
    column: rowError.columnName === WHOLE_ROW_COLUMN ? null : rowError.columnName,
    code: rowError.code,
    message: rowError.message,
    rawValue: rowError.rawValue ?? null,
    phase: rowError.phase,
  };
}

/** Condiția pentru erorile unui import, cu filtrele opționale. */
export function rowErrorWhere(importId, { code, column }) {
  const where = { importId };
  if (code) where.code = code;
  if (column) where.columnName = column;
  return where;
}

/**
 * Filtrele care definesc o interogare de erori (pentru hash-ul cursorului). Exportat pentru
 * benchmark-ul DBP, care construiește cursorul unei pagini adânci.
 */
export function rowErrorCursorFilters(importId, { code, column }) {
  return { resource: 'import-errors', importId, code, column };
}

/**
 * @param {object} deps
 * @param {object} deps.models
 * @param {number} [deps.exportBatchSize]
 */
export function createImportQueryService({ models, exportBatchSize = EXPORT_BATCH_SIZE }) {
  const { Import, RowError, User } = models;

  /**
   * Istoricul importurilor, cu paginare offset.
   * @param {{ id: number, role: string }} user
   * @param {{ page, pageSize, status?, from?, to?, uploaderId?, sort }} query
   *   `from` / `to`: momente (Date); `from` inclusiv, `to` exclusiv.
   */
  async function list(user, { page, pageSize, status, from, to, uploaderId, sort }) {
    // D17: un id din query care nu există → 404 (nu o listă goală, care ar ascunde o greșeală).
    if (uploaderId !== undefined && !(await User.findByPk(uploaderId, { attributes: ['id'] }))) {
      throw new NotFoundError('Utilizatorul nu există.');
    }
    const where = {};
    if (status) where.status = status;
    if (from || to) {
      where.createdAt = {};
      if (from) where.createdAt[Op.gte] = from;
      if (to) where.createdAt[Op.lt] = to;
    }
    if (user.role === ROLE.ADMIN) {
      if (uploaderId !== undefined) where.uploaderId = uploaderId;
    } else {
      // Profesorul: doar importurile lui. Un uploaderId existent, al altcuiva, dă o listă goală.
      where.uploaderId = user.id;
      if (uploaderId !== undefined && uploaderId !== user.id) where.id = { [Op.in]: [] };
    }

    const attribute = IMPORT_SORT_ATTRIBUTES[sort.field];
    const { rows, count } = await Import.findAndCountAll({
      where,
      // Varianta „după” din E3: uploader-ul vine în aceeași interogare (JOIN), iar numărul de erori
      // e coloana error_count, nu un COUNT(*) per import.
      include: [uploaderInclude(User)],
      order: [
        [attribute, sort.direction],
        ['id', sort.direction],
      ],
      ...offsetOptions({ page, pageSize }),
    });
    return offsetPage(rows, { page, pageSize }, count);
  }

  /** Un import vizibil pentru utilizator (cu uploader), altfel 404. */
  function findVisible(id, user) {
    return findOwnedOr404(Import, id, user, {
      ownerField: 'uploaderId',
      message: 'Importul nu există.',
      include: [uploaderInclude(User)],
    });
  }

  /**
   * Erorile pe rând ale unui import, cu cursor pe (rowNumber, id).
   * @param {number} importId importul, deja verificat cu findVisible
   * @param {{ code?: string[], column?: string[], limit: number, cursor?: string }} query
   */
  async function listErrors(importId, { code, column, limit, cursor }) {
    const filters = rowErrorCursorFilters(importId, { code, column });
    const after = decodeCursor(cursor, { filters, types: ['number'] });
    const where = rowErrorWhere(importId, { code, column });
    const rows = await RowError.findAll({
      where: after
        ? {
            [Op.and]: [
              where,
              keysetWhere([
                { attribute: 'rowNumber', direction: 'ASC', value: after.values[0] },
                { attribute: 'id', direction: 'ASC', value: after.id },
              ]),
            ],
          }
        : where,
      order: ROW_ERROR_ORDER,
      limit: limit + 1,
    });
    return cursorPage(rows, {
      limit,
      filters,
      cursorValues: (row) => [row.rowNumber],
      serialize: serializeRowError,
    });
  }

  /**
   * Toate erorile filtrate, în loturi de `exportBatchSize`, în ordinea fixă. Fiecare lot e citit cu
   * keyset (nu OFFSET), deci costul unui lot nu crește cu poziția în export.
   */
  async function* iterateErrors(importId, { code, column }) {
    const where = rowErrorWhere(importId, { code, column });
    let after = null;
    for (;;) {
      const rows = await RowError.findAll({
        where: after
          ? {
              [Op.and]: [
                where,
                keysetWhere([
                  { attribute: 'rowNumber', direction: 'ASC', value: after.rowNumber },
                  { attribute: 'id', direction: 'ASC', value: after.id },
                ]),
              ],
            }
          : where,
        order: ROW_ERROR_ORDER,
        limit: exportBatchSize,
      });
      for (const row of rows) yield serializeRowError(row);
      if (rows.length < exportBatchSize) return;
      after = rows.at(-1);
    }
  }

  return { list, findVisible, listErrors, iterateErrors };
}
