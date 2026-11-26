// Validarea intrărilor (Contracte → „Convenții generale ale API-ului”): fiecare endpoint declară o
// schemă zod pentru body, query și params. Parametrii necunoscuți întorc 400, ca greșelile de scriere
// (`sesionId`) să nu treacă neobservate: orice schemă-obiect de pe primul nivel e făcută strictă
// automat, chiar dacă autorul rutei a uitat `.strict()`.
//
// Utilizare:
//   router.get('/grades', validate({ query: gradesQuery }), (req, res) => {
//     const { sessionId, limit } = req.validated.query;
//   });
//
// Valorile validate (cu conversiile și valorile implicite aplicate) ajung în `req.validated`.
// `req.query` din Express 5 e doar pentru citire, de aceea nu se suprascrie.
import { z } from 'zod';
import { ValidationError } from '../../errors.js';

const LOCATIONS = Object.freeze(['params', 'query', 'body']);

// Mesajele implicite ale zod în română; mesajele scrise explicit în schemă au prioritate.
const { localeError } = z.locales.ro();

const MESSAGES = Object.freeze({
  REQUIRED: 'Câmpul este obligatoriu.',
  UNKNOWN_FIELD: 'Parametru necunoscut.',
});

function strictIfObject(schema) {
  return schema instanceof z.ZodObject ? schema.strict() : schema;
}

function valueAt(data, path) {
  let value = data;
  for (const key of path) {
    if (value === null || typeof value !== 'object') return undefined;
    value = value[key];
  }
  return value;
}

const fieldName = (location, path) => (path.length > 0 ? path.join('.') : location);

/** Transformă problemele raportate de zod în `details` din Contracte: [{ field, code, message }]. */
export function toValidationDetails(issues, data, location) {
  const details = [];
  for (const issue of issues) {
    switch (issue.code) {
      case 'unrecognized_keys':
        for (const key of issue.keys) {
          details.push({
            field: fieldName(location, [...issue.path, key]),
            code: 'UNKNOWN_FIELD',
            message: MESSAGES.UNKNOWN_FIELD,
          });
        }
        break;
      case 'invalid_type': {
        const missing = issue.path.length > 0 && valueAt(data, issue.path) === undefined;
        details.push({
          field: fieldName(location, issue.path),
          code: missing ? 'REQUIRED' : 'INVALID_TYPE',
          message: missing ? MESSAGES.REQUIRED : issue.message,
        });
        break;
      }
      default:
        details.push({
          field: fieldName(location, issue.path),
          code: ISSUE_CODES[issue.code] ?? issue.params?.code ?? 'INVALID',
          message: issue.message,
        });
    }
  }
  return details;
}

const ISSUE_CODES = Object.freeze({
  too_small: 'TOO_SMALL',
  too_big: 'TOO_BIG',
  invalid_format: 'INVALID_FORMAT',
  invalid_value: 'INVALID_VALUE',
  not_multiple_of: 'INVALID_VALUE',
  invalid_union: 'INVALID_VALUE',
  invalid_element: 'INVALID_VALUE',
  invalid_key: 'INVALID_VALUE',
});

/**
 * @param {{ params?: import('zod').ZodType, query?: import('zod').ZodType,
 *   body?: import('zod').ZodType }} schemas
 */
export function validate(schemas) {
  const unknown = Object.keys(schemas).filter((key) => !LOCATIONS.includes(key));
  if (unknown.length > 0) {
    throw new TypeError(
      `validate(): locații necunoscute ${unknown.join(', ')} (body/query/params).`,
    );
  }
  const compiled = LOCATIONS.filter((location) => schemas[location]).map((location) => [
    location,
    strictIfObject(schemas[location]),
  ]);

  return function validateRequest(req, _res, next) {
    const validated = { ...req.validated };
    const details = [];
    for (const [location, schema] of compiled) {
      // Express 5 lasă req.body nedefinit dacă cererea nu are corp JSON.
      const data = req[location] ?? {};
      const result = schema.safeParse(data, { error: localeError });
      if (result.success) validated[location] = result.data;
      else details.push(...toValidationDetails(result.error.issues, data, location));
    }
    if (details.length > 0) {
      // D15: un PATCH fără niciun câmp primește chiar mesajul regulii, nu pe cel generic.
      const onlyEmptyBody = details.every((detail) => detail.code === 'EMPTY_BODY');
      next(new ValidationError(details, onlyEmptyBody ? details[0].message : undefined));
      return;
    }
    req.validated = validated;
    next();
  };
}
