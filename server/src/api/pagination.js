// Paginarea (Contracte → „Convenții generale ale API-ului”), scrisă O SINGURĂ dată și folosită de
// importuri, erorile unui import și catalog.
//
// Offset (colecții mici): ?page=1&pageSize=20 → { items, page, pageSize, total }.
//
// Cursor (colecții mari): ?limit=50&cursor=… → { items, nextCursor }, nextCursor null pe ultima
// pagină. Cursorul e opac pentru client: base64url din JSON-ul
//   { v: [valorile de sortare ale ultimului rând], id, f: hash-ul filtrelor }
// Un cursor modificat (care nu se decodează sau nu are forma așteptată) sau obținut cu alte filtre
// (alt hash) întoarce 400 VALIDATION_ERROR pe câmpul `cursor`.
//
// Capcana C18: ordinea e mereu completată cu `id`, iar coloanele de sortare sunt NOT NULL; altfel,
// la valori repetate la granița dintre pagini, rânduri ar fi sărite sau repetate.
import { createHash } from 'node:crypto';
import { Op } from 'sequelize';
import { ValidationError } from '../errors.js';

// --- Offset ---

/** `{ page, pageSize }` validate → opțiunile Sequelize `{ limit, offset }`. */
export function offsetOptions({ page, pageSize }) {
  return { limit: pageSize, offset: (page - 1) * pageSize };
}

export function offsetPage(items, { page, pageSize }, total) {
  return { items, page, pageSize, total };
}

// --- Cursor ---

/** JSON cu cheile sortate, ca același set de filtre să dea mereu același text. */
function stableStringify(value) {
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
  if (value && typeof value === 'object') {
    const keys = Object.keys(value)
      .filter((key) => value[key] !== undefined)
      .sort();
    return `{${keys.map((key) => `${JSON.stringify(key)}:${stableStringify(value[key])}`).join(',')}}`;
  }
  return JSON.stringify(value ?? null);
}

/**
 * Hash-ul filtrelor (și al sortării): un cursor e valabil doar pentru exact aceeași interogare.
 * Listele se compară ca mulțimi (`status=A,B` = `status=B,A`).
 */
export function filtersHash(filters) {
  const normalized = Object.fromEntries(
    Object.entries(filters).map(([key, value]) => [
      key,
      Array.isArray(value) ? [...value].map(String).sort() : value,
    ]),
  );
  return createHash('sha256').update(stableStringify(normalized)).digest('base64url').slice(0, 16);
}

export function encodeCursor({ values, id, filters }) {
  return Buffer.from(JSON.stringify({ v: values, id, f: filtersHash(filters) })).toString(
    'base64url',
  );
}

const invalidCursor = (message) =>
  new ValidationError([{ field: 'cursor', code: 'INVALID_CURSOR', message }]);

const BASE64URL = /^[A-Za-z0-9_-]+$/;

const isSortValue = (value) =>
  typeof value === 'string' || (typeof value === 'number' && Number.isFinite(value));

/**
 * Decodează și verifică un cursor. `types` descrie valorile de sortare așteptate
 * (ex. ['number'] sau ['string', 'string']). Întoarce `{ values, id }` sau null dacă nu e cursor.
 */
export function decodeCursor(cursor, { filters, types }) {
  if (cursor === undefined || cursor === null) return null;
  let parsed;
  try {
    if (!BASE64URL.test(cursor)) throw new Error('not base64url');
    parsed = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'));
  } catch {
    throw invalidCursor('Cursorul nu este valid.');
  }
  const valid =
    parsed !== null &&
    typeof parsed === 'object' &&
    Object.keys(parsed).length === 3 &&
    Number.isSafeInteger(parsed.id) &&
    parsed.id > 0 &&
    Array.isArray(parsed.v) &&
    parsed.v.length === types.length &&
    parsed.v.every((value, i) => isSortValue(value) && typeof value === types[i]) &&
    typeof parsed.f === 'string';
  if (!valid) throw invalidCursor('Cursorul nu este valid.');
  if (parsed.f !== filtersHash(filters)) {
    throw invalidCursor('Cursorul a fost obținut cu alte filtre sau altă sortare.');
  }
  return { values: parsed.v, id: parsed.id };
}

/**
 * Condiția „după cursor” (keyset) pentru o ordonare pe mai multe chei, cu direcții amestecate:
 *   (k1 > v1) OR (k1 = v1 AND k2 > v2) OR … OR (k1 = v1 AND … AND id > idCursor)
 * `keys`: [{ attribute, direction: 'ASC'|'DESC', value }], cu `id` ULTIMA cheie.
 * `attribute` poate fi și o coloană din include (ex. '$student.last_name$').
 */
export function keysetWhere(keys) {
  const branches = keys.map((key, i) => {
    const equalPrefix = keys.slice(0, i).map((k) => ({ [k.attribute]: k.value }));
    const op = key.direction === 'DESC' ? Op.lt : Op.gt;
    return { [Op.and]: [...equalPrefix, { [key.attribute]: { [op]: key.value } }] };
  });
  return { [Op.or]: branches };
}

/**
 * Pagina cu cursor: `rows` au fost citite cu `limit + 1`, ca să știm dacă mai urmează ceva.
 * `cursorValues(row)` întoarce valorile de sortare ale rândului (fără id).
 */
export function cursorPage(rows, { limit, filters, cursorValues, serialize }) {
  const hasMore = rows.length > limit;
  const pageRows = hasMore ? rows.slice(0, limit) : rows;
  const last = pageRows.at(-1);
  return {
    items: pageRows.map(serialize),
    nextCursor: hasMore ? encodeCursor({ values: cursorValues(last), id: last.id, filters }) : null,
  };
}
