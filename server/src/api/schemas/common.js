// Bucăți de schemă refolosite de toate rutele (Contracte → „Convenții generale ale API-ului”).
// Parametrii de query și de rută vin mereu ca text, deci conversiile se fac aici, strict:
// „12abc” sau „1e3” nu sunt id-uri valide.
import { z } from 'zod';
import { LIMITS } from '@catalog/shared/constants.js';

/** Endpoint fără parametri de query: orice parametru trimis e necunoscut (400). */
export const noQuery = z.object({});

/** Id întreg pozitiv, primit ca text (rută sau query). */
export const id = z
  .string()
  .regex(/^[1-9][0-9]{0,15}$/, 'Trebuie să fie un id numeric pozitiv.')
  .transform(Number);

/** `/:id` */
export const idParams = z.object({ id });

/** Întreg în [min, max], primit ca text, cu valoare implicită opțională. */
export function intQuery({ min, max, fallback } = {}) {
  let schema = z
    .string()
    .regex(/^-?[0-9]+$/, 'Trebuie să fie un număr întreg.')
    .transform(Number)
    .pipe(
      z
        .number()
        .int()
        .min(min ?? Number.MIN_SAFE_INTEGER)
        .max(max ?? Number.MAX_SAFE_INTEGER),
    );
  if (fallback !== undefined) schema = schema.optional().prefault(String(fallback));
  return schema;
}

/** Paginare cu offset: ?page=1&pageSize=20 (pageSize maximum 100). */
export const offsetPagination = {
  page: intQuery({ min: 1, fallback: 1 }),
  pageSize: intQuery({ min: 1, max: LIMITS.PAGE_SIZE_MAX, fallback: LIMITS.PAGE_SIZE_DEFAULT }),
};

/** Paginare cu cursor: ?limit=50&cursor=… (limit maximum 100; cursorul îl verifică pagination.js). */
export const cursorPagination = {
  limit: intQuery({ min: 1, max: LIMITS.CURSOR_LIMIT_MAX, fallback: LIMITS.CURSOR_LIMIT_DEFAULT }),
  cursor: z.string().min(1).max(2000).optional(),
};

/** `true` / `false` în query. */
export const booleanQuery = z
  .enum(['true', 'false'], { error: 'Trebuie să fie true sau false.' })
  .transform((value) => value === 'true');

/** Dată calendaristică reală, YYYY-MM-DD (2027-02-30 e respinsă). */
export const isoDate = z.iso.date({ error: 'Trebuie să fie o dată YYYY-MM-DD validă.' });

/** Text de căutare: fără spații la capete, nevid, maximum 100 de caractere. */
export const searchQuery = z.string().trim().min(1).max(100);

/**
 * Listă de valori separate prin virgulă (`status=QUEUED,FAILED`), din valorile permise.
 * Rezultatul e un array fără dubluri.
 */
export function csvList(allowed) {
  return z
    .string()
    .transform((value) => [...new Set(value.split(',').map((item) => item.trim()))])
    .pipe(z.array(z.enum(allowed, { error: `Valori permise: ${allowed.join(', ')}.` })).min(1));
}

/**
 * Sortare: `sort=createdAt` sau `sort=-createdAt` (descrescător), doar din câmpurile permise.
 * Rezultatul e `{ field, direction: 'ASC' | 'DESC' }`. `id` ca ultim criteriu îl adaugă interogarea.
 */
export function sortQuery(fields, fallback) {
  const allowed = fields.flatMap((field) => [field, `-${field}`]);
  let schema = z
    .enum(allowed, {
      error: `Sortare permisă după: ${fields.join(', ')} (cu - pentru descrescător).`,
    })
    .transform((value) =>
      value.startsWith('-')
        ? { field: value.slice(1), direction: 'DESC' }
        : { field: value, direction: 'ASC' },
    );
  if (fallback !== undefined) schema = schema.optional().prefault(fallback);
  return schema;
}

/**
 * Corp de PATCH: cel puțin un câmp trimis (decizia D15). `{}` întoarce 400 VALIDATION_ERROR cu
 * `details` pe `body` (code EMPTY_BODY), nu un 200 care n-a schimbat nimic.
 */
export const EMPTY_BODY_MESSAGE = 'Trimite cel puțin un câmp de modificat.';

export function atLeastOneField(schema) {
  return schema.refine((value) => Object.values(value).some((field) => field !== undefined), {
    message: EMPTY_BODY_MESSAGE,
    params: { code: 'EMPTY_BODY' },
  });
}
