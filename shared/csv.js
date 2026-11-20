// Modulul comun de parsare CSV (capcana C19): același cod e folosit la upload (server) și în
// worker, ca cele două să numere și să interpreteze identic același fișier.
// Doar Node (folosește node:crypto și node:stream); clientul NU îl importă.
//
// Regulile vin din Contracte → „Contractul fișierului CSV”:
// - UTF-8, BOM acceptat și ignorat;
// - separator `,` sau `;`, detectat din antet (D4);
// - ghilimele RFC 4180, LF sau CRLF;
// - antet cu exact cele 5 coloane, în orice ordine, case-insensitive, fără spații la capete;
// - rândurile goale (inclusiv `;;;;`) sunt ignorate și nu se numără;
// - row_number = linia fizică din fișier, cu antetul pe linia 1.

import { createHash } from 'node:crypto';
import { Readable } from 'node:stream';
import { parse } from 'csv-parse';
import { CSV_COLUMNS } from './constants.js';

/** Eroare de format a fișierului; `code` e unul dintre codurile de upload ale API-ului. */
export class CsvFormatError extends Error {
  constructor(code, message, details) {
    super(message);
    this.name = 'CsvFormatError';
    this.code = code; // INVALID_CSV_HEADER | MALFORMED_CSV | EMPTY_FILE
    this.details = details;
  }
}

const LF = 0x0a;
const LINE_BREAK = /\r\n|\n|\r/g;

/**
 * Separatorul se deduce din linia de antet (D4): `;` dacă antetul conține `;` și nu conține `,`,
 * altfel `,`.
 */
export function detectDelimiter(headerLine) {
  return headerLine.includes(';') && !headerLine.includes(',') ? ';' : ',';
}

/** Configurația csv-parse, aceeași pentru upload și worker. */
export function createCsvParser(delimiter) {
  return parse({
    bom: true,
    delimiter,
    // LF și CRLF, chiar amestecate în același fișier (csv-parse ar ghici altfel unul singur).
    record_delimiter: ['\r\n', '\n'],
    // Un rând cu alt număr de coloane nu oprește parsarea: workerul îl marchează WRONG_COLUMN_COUNT.
    relax_column_count: true,
    // Liniile goale NU sunt sărite de parser: le sărim noi, ca fiecare linie fizică să treacă prin
    // contorul de linii (csv-parse numără greșit liniile după un câmp cu newline între ghilimele).
    skip_empty_lines: false,
  });
}

const BLANK_FIELD = /^[\s,;]*$/;

/**
 * Un rând gol: o linie goală sau doar câmpuri goale (ex. `;;;;` exportat de Excel).
 * Un câmp format doar din separatori și spații e tot gol, ca `;;;;` să fie ignorat și într-un
 * fișier cu virgulă.
 */
export function isBlankRecord(fields) {
  return fields.every((field) => BLANK_FIELD.test(field));
}

/**
 * Verifică antetul. Numele se compară după trim și litere mici.
 * Întoarce `{ valid, columnIndex, missing, unknown, duplicated }`; `columnIndex` mapează fiecare
 * coloană cunoscută la poziția ei în rând.
 */
export function checkHeader(fields) {
  const names = fields.map((field) => field.trim().toLowerCase());
  const counts = new Map();
  for (const name of names) counts.set(name, (counts.get(name) ?? 0) + 1);

  const missing = CSV_COLUMNS.filter((column) => !counts.has(column));
  const unknown = [...counts.keys()].filter((name) => !CSV_COLUMNS.includes(name));
  const duplicated = [...counts.entries()]
    .filter(([name, count]) => count > 1 && CSV_COLUMNS.includes(name))
    .map(([name]) => name);

  const columnIndex = {};
  for (const column of CSV_COLUMNS) columnIndex[column] = names.indexOf(column);

  const valid = missing.length === 0 && unknown.length === 0 && duplicated.length === 0;
  return { valid, columnIndex, missing, unknown, duplicated };
}

/**
 * Normalizarea valorilor unui rând (Contracte → „Normalizarea valorilor”): toate se taie de spații
 * la capete; matricol, cod_disciplina și sesiune trec în majuscule. Formatul îl verifică workerul.
 */
export function normalizeRowValues(values) {
  return {
    matricol: values.matricol.trim().toUpperCase(),
    cod_disciplina: values.cod_disciplina.trim().toUpperCase(),
    sesiune: values.sesiune.trim().toUpperCase(),
    nota: values.nota.trim(),
    data_examen: values.data_examen.trim(),
  };
}

function countLineBreaks(fields) {
  let count = 0;
  for (const field of fields) count += field.match(LINE_BREAK)?.length ?? 0;
  return count;
}

function toBuffer(chunk) {
  return typeof chunk === 'string' ? Buffer.from(chunk, 'utf8') : chunk;
}

/**
 * Citește chunk-uri din `iterator` până la primul LF (sau finalul fișierului).
 * Întoarce chunk-urile citite; fiecare chunk trece o singură dată prin `onChunk`.
 */
async function readFirstLine(iterator, onChunk) {
  const chunks = [];
  for (;;) {
    const { done, value } = await iterator.next();
    if (done) return { chunks, ended: true };
    const chunk = toBuffer(value);
    onChunk(chunk);
    chunks.push(chunk);
    if (chunk.includes(LF)) return { chunks, ended: false };
  }
}

function firstLineText(chunks) {
  const head = Buffer.concat(chunks);
  const end = head.indexOf(LF);
  return head.subarray(0, end === -1 ? head.length : end).toString('utf8');
}

function toMalformed(error) {
  if (typeof error?.code === 'string' && error.code.startsWith('CSV_')) {
    return new CsvFormatError('MALFORMED_CSV', 'Fișierul CSV este corupt.', {
      line: error.lines ?? null,
      reason: error.code,
    });
  }
  return error;
}

/**
 * Parcurge un iterator de chunk-uri și produce rândurile de date (fără antet și rânduri goale).
 * Nu închide iteratorul sursă la eroare, ca `analyzeCsv` să poată termina hash-ul.
 */
async function* rowsFromIterator(iterator, { onChunk = () => {}, onHeader = () => {} } = {}) {
  const first = await readFirstLine(iterator, onChunk);
  const delimiter = detectDelimiter(firstLineText(first.chunks));

  async function* feed() {
    yield* first.chunks;
    if (first.ended) return;
    for (;;) {
      const { done, value } = await iterator.next();
      if (done) return;
      const chunk = toBuffer(value);
      onChunk(chunk);
      yield chunk;
    }
  }

  const parser = createCsvParser(delimiter);
  const input = Readable.from(feed(), { objectMode: false });
  input.on('error', (error) => parser.destroy(error));
  input.pipe(parser);

  let line = 1; // linia fizică pe care începe următorul record
  let header = null;
  let blankHeaderLine = false;

  try {
    for await (const fields of parser) {
      const rowNumber = line;
      line += 1 + countLineBreaks(fields);

      if (header === null && !blankHeaderLine) {
        if (isBlankRecord(fields)) {
          // Prima linie e goală: antet invalid, dacă fișierul are totuși conținut (vezi mai jos).
          blankHeaderLine = true;
          continue;
        }
        header = checkHeader(fields);
        if (!header.valid) throw invalidHeader(header);
        onHeader({ delimiter, columnIndex: header.columnIndex });
        continue;
      }

      if (isBlankRecord(fields)) continue;
      if (blankHeaderLine) throw invalidHeader(checkHeader([]));

      const values =
        fields.length === CSV_COLUMNS.length
          ? Object.fromEntries(CSV_COLUMNS.map((c) => [c, fields[header.columnIndex[c]]]))
          : null;
      yield { rowNumber, fields, values };
    }
  } catch (error) {
    throw toMalformed(error);
  } finally {
    input.unpipe(parser);
    input.destroy();
    parser.destroy();
  }

  if (header === null) {
    throw new CsvFormatError('EMPTY_FILE', 'Fișierul nu conține niciun rând de date.');
  }
}

function invalidHeader({ missing, unknown, duplicated }) {
  return new CsvFormatError('INVALID_CSV_HEADER', 'Antetul fișierului CSV nu este valid.', {
    missing,
    unknown,
    duplicated,
  });
}

/**
 * Rândurile de date ale unui CSV, pentru worker.
 * `source` e orice async iterable de Buffer/string (ex. fs.createReadStream).
 * Fiecare rând: `{ rowNumber, fields, values }`; `values` e `null` când rândul nu are exact 5
 * valori (WRONG_COLUMN_COUNT), altfel e un obiect cu cheile din CSV_COLUMNS, nenormalizat.
 * Aruncă CsvFormatError pentru antet invalid, CSV corupt sau fișier gol.
 */
export function readCsvRows(source, options) {
  return rowsFromIterator(source[Symbol.asyncIterator](), options);
}

/**
 * Verificările de la upload (D9), într-o singură trecere în streaming: SHA-256, mărimea, antetul,
 * numărul de rânduri de date și detectarea CSV-ului corupt.
 *
 * Nu aruncă pentru probleme de format: le întoarce în `error`, ca API-ul să aplice ordinea fixă a
 * verificărilor (hash-ul e necesar pentru idempotență chiar dacă fișierul e invalid).
 *
 * @returns {Promise<{ sha256: string, size: number, delimiter: string|null, totalRows: number,
 *   error: null | { code: string, message: string, details?: object } }>}
 */
export async function analyzeCsv(source) {
  const hash = createHash('sha256');
  let size = 0;
  const onChunk = (chunk) => {
    hash.update(chunk);
    size += chunk.length;
  };

  const iterator = source[Symbol.asyncIterator]();
  let delimiter = null;
  let totalRows = 0;
  let error = null;

  try {
    const rows = rowsFromIterator(iterator, {
      onChunk,
      onHeader: (header) => {
        delimiter = header.delimiter;
      },
    });
    for await (const _row of rows) totalRows += 1;
    if (totalRows === 0) {
      throw new CsvFormatError('EMPTY_FILE', 'Fișierul nu conține niciun rând de date.');
    }
  } catch (caught) {
    if (!(caught instanceof CsvFormatError)) throw caught;
    error = { code: caught.code, message: caught.message };
    if (caught.details) error.details = caught.details;
  }

  // Restul fișierului (după o eroare de format) intră totuși în hash.
  for (;;) {
    const { done, value } = await iterator.next();
    if (done) break;
    onChunk(toBuffer(value));
  }

  return { sha256: hash.digest('hex'), size, delimiter, totalRows: error ? 0 : totalRows, error };
}
