// Exporturile CSV (Contracte → „Rapoarte și catalog”: separator virgulă, BOM UTF-8, protecție la CSV
// injection). Un singur modul, folosit de erorile unui import, rapoarte și catalog.
//
// - BOM UTF-8 la început (capcana C12): fără el, Excel afișează greșit diacriticele.
// - CSV injection: o celulă text care începe cu = + - @ (sau tab / CR) e interpretată de Excel ca
//   formulă; i se pune un apostrof în față. Numerele nu sunt afectate (o notă rămâne 9, nu '9).
// - Ghilimele RFC 4180 când valoarea conține separator, ghilimele sau sfârșit de linie.
// - Scrierea în streaming respectă `drain`: când buffer-ul răspunsului e plin, așteptăm golirea lui
//   în loc să ținem tot exportul în memorie.

export const UTF8_BOM = '\uFEFF';
export const CSV_SEPARATOR = ',';
export const CSV_LINE_END = '\r\n';

const FORMULA_START = /^[=+\-@\t\r]/;
const NEEDS_QUOTES = /[",\r\n]/;

/** O celulă: null / undefined → gol; text protejat la formule și pus între ghilimele la nevoie. */
export function csvCell(value) {
  if (value === null || value === undefined) return '';
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  let text = value instanceof Date ? value.toISOString() : String(value);
  if (FORMULA_START.test(text)) text = `'${text}`;
  return NEEDS_QUOTES.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

export function csvLine(values) {
  return values.map(csvCell).join(CSV_SEPARATOR) + CSV_LINE_END;
}

/** Numele fișierului în Content-Disposition (ASCII sigur + varianta UTF-8, RFC 6266). */
function contentDisposition(filename) {
  const ascii = filename.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_');
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(filename)}`;
}

/**
 * Buffer plin: așteaptă să se golească sau să se închidă conexiunea. Ambii listeneri se scot la
 * primul eveniment: cu `Promise.race([once(drain), once(close)])`, listenerul care pierde cursa
 * rămânea agățat pe răspuns, deci un export mare aduna câte unul la fiecare `drain`.
 */
export function drainOrClose(res) {
  return new Promise((resolve) => {
    const done = () => {
      res.off('drain', done);
      res.off('close', done);
      resolve();
    };
    res.on('drain', done);
    res.on('close', done);
  });
}

/**
 * Pornește un răspuns CSV în streaming: antetele HTTP, BOM-ul și rândul de antet.
 * Întoarce `{ writeRow, end, aborted }`; `writeRow` e async și așteaptă `drain` când e nevoie.
 * `aborted()` devine true dacă clientul a închis conexiunea (exportul se oprește).
 *
 * @param {import('express').Response} res
 * @param {{ filename: string, header: string[] }} options
 */
export function startCsvResponse(res, { filename, header }) {
  res.status(200);
  res.set({
    'Content-Type': 'text/csv; charset=utf-8',
    'Content-Disposition': contentDisposition(filename),
  });

  let closed = false;
  res.on('close', () => {
    closed = true;
  });

  async function write(chunk) {
    if (closed) return;
    if (!res.write(chunk)) await drainOrClose(res);
  }

  const ready = write(UTF8_BOM + csvLine(header));

  return {
    async writeRow(values) {
      await ready;
      await write(csvLine(values));
    },
    async end() {
      await ready;
      if (!closed) res.end();
    },
    aborted: () => closed,
  };
}

/** Un CSV mic, complet în memorie (ex. șablonul de import), cu același format ca exporturile. */
export function sendCsv(res, { filename, header, rows }) {
  res.status(200);
  res.set({
    'Content-Type': 'text/csv; charset=utf-8',
    'Content-Disposition': contentDisposition(filename),
  });
  res.send(UTF8_BOM + csvLine(header) + rows.map(csvLine).join(''));
}
