import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  CsvFormatError,
  analyzeCsv,
  checkHeader,
  detectDelimiter,
  normalizeRowValues,
  readCsvRows,
} from './csv.js';

const HEADER = 'matricol,cod_disciplina,sesiune,nota,data_examen';
const ROW = 'IE10234,TW-3,2025-2026-IARNA,9,2026-01-20';

/** Sursă de test: textul, tăiat în chunk-uri de mărimea dată (verifică granițele de chunk). */
async function* chunked(text, size = Infinity) {
  const buffer = Buffer.from(text, 'utf8');
  if (buffer.length === 0) return;
  const step = Number.isFinite(size) ? size : buffer.length;
  for (let i = 0; i < buffer.length; i += step) yield buffer.subarray(i, i + step);
}

async function collect(text, size) {
  const rows = [];
  let header = null;
  for await (const row of readCsvRows(chunked(text, size), { onHeader: (h) => (header = h) })) {
    rows.push(row);
  }
  return { rows, header };
}

const sha256 = (text) => createHash('sha256').update(Buffer.from(text, 'utf8')).digest('hex');

describe('detectDelimiter (D4)', () => {
  it('alege ; doar când antetul are ; și nu are ,', () => {
    expect(detectDelimiter('a;b;c')).toBe(';');
    expect(detectDelimiter('a,b,c')).toBe(',');
    expect(detectDelimiter('a;b,c')).toBe(',');
    expect(detectDelimiter('abc')).toBe(',');
  });
});

describe('checkHeader', () => {
  it('acceptă orice ordine, litere mari și spații la capete', () => {
    const result = checkHeader([' NOTA', 'Matricol ', 'data_examen', 'SESIUNE', 'cod_disciplina']);
    expect(result.valid).toBe(true);
    expect(result.columnIndex).toEqual({
      matricol: 1,
      cod_disciplina: 4,
      sesiune: 3,
      nota: 0,
      data_examen: 2,
    });
  });

  it('listează coloanele lipsă, necunoscute și repetate', () => {
    const result = checkHeader(['matricol', 'MATRICOL', 'nota', 'grupa', 'sesiune']);
    expect(result.valid).toBe(false);
    expect(result.missing).toEqual(['cod_disciplina', 'data_examen']);
    expect(result.unknown).toEqual(['grupa']);
    expect(result.duplicated).toEqual(['matricol']);
  });
});

describe('readCsvRows', () => {
  it('ignoră BOM-ul și detectează virgula', async () => {
    const { rows, header } = await collect(`\uFEFF${HEADER}\n${ROW}\n`);
    expect(header.delimiter).toBe(',');
    expect(rows).toHaveLength(1);
    expect(rows[0].values.matricol).toBe('IE10234');
  });

  it('citește fișiere cu ; (Excel românesc) și CRLF', async () => {
    const text = `${HEADER.replaceAll(',', ';')}\r\n${ROW.replaceAll(',', ';')}\r\n`;
    const { rows, header } = await collect(text);
    expect(header.delimiter).toBe(';');
    expect(rows).toEqual([
      {
        rowNumber: 2,
        fields: ['IE10234', 'TW-3', '2025-2026-IARNA', '9', '2026-01-20'],
        values: {
          matricol: 'IE10234',
          cod_disciplina: 'TW-3',
          sesiune: '2025-2026-IARNA',
          nota: '9',
          data_examen: '2026-01-20',
        },
      },
    ]);
  });

  it('mapează valorile după antet, nu după poziție', async () => {
    const text = 'nota,data_examen,matricol,sesiune,cod_disciplina\n10,2026-01-21,IE10001,S,D\n';
    const { rows } = await collect(text);
    expect(rows[0].values).toEqual({
      matricol: 'IE10001',
      cod_disciplina: 'D',
      sesiune: 'S',
      nota: '10',
      data_examen: '2026-01-21',
    });
  });

  it('sare rândurile goale și pe cele ;;;;, dar păstrează numărul liniei fizice', async () => {
    const h = HEADER.replaceAll(',', ';');
    const r = ROW.replaceAll(',', ';');
    const text = `${h}\r\n${r}\r\n\r\n;;;;\r\n ; ; ;;\r\n${r}\r\n;;;;\r\n`;
    const { rows } = await collect(text);
    expect(rows.map((row) => row.rowNumber)).toEqual([2, 6]);
  });

  it('numără liniile fizice corect după un câmp cu newline între ghilimele', async () => {
    const text = `${HEADER}\r\n"IE10234",TW-3,"a\r\nb",9,2026-01-20\r\n${ROW}\n${ROW}`;
    const { rows } = await collect(text);
    expect(rows.map((row) => row.rowNumber)).toEqual([2, 4, 5]);
  });

  it('dă values = null pentru un rând cu alt număr de coloane (WRONG_COLUMN_COUNT)', async () => {
    const { rows } = await collect(`${HEADER}\nIE10234,TW-3,9\n${ROW},extra\n`);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ rowNumber: 2, fields: ['IE10234', 'TW-3', '9'], values: null });
    expect(rows[1].values).toBeNull();
  });

  it('dă același rezultat indiferent de mărimea chunk-urilor', async () => {
    const text = `\uFEFF${HEADER}\r\n${ROW}\r\n"IE1\r\n0234",TW-3,S,9,D\r\n${ROW}\r\n`;
    const whole = await collect(text);
    const byteByByte = await collect(text, 1);
    expect(byteByByte.rows).toEqual(whole.rows);
    expect(whole.rows.map((row) => row.rowNumber)).toEqual([2, 3, 5]);
  });

  it('aruncă MALFORMED_CSV pentru ghilimele neînchise', async () => {
    await expect(collect(`${HEADER}\n"IE10234,TW-3,S,9,D\n${ROW}\n`)).rejects.toMatchObject({
      name: 'CsvFormatError',
      code: 'MALFORMED_CSV',
    });
  });

  it('aruncă INVALID_CSV_HEADER cu detalii', async () => {
    const error = await collect('matricol,nota\nIE10234,9\n').catch((e) => e);
    expect(error).toBeInstanceOf(CsvFormatError);
    expect(error.code).toBe('INVALID_CSV_HEADER');
    expect(error.details).toEqual({
      missing: ['cod_disciplina', 'sesiune', 'data_examen'],
      unknown: [],
      duplicated: [],
    });
  });

  it('tratează o primă linie goală urmată de date ca antet invalid', async () => {
    await expect(collect(`\n${HEADER}\n${ROW}\n`)).rejects.toMatchObject({
      code: 'INVALID_CSV_HEADER',
    });
  });

  it('aruncă EMPTY_FILE pentru un fișier gol sau doar cu linii goale', async () => {
    await expect(collect('')).rejects.toMatchObject({ code: 'EMPTY_FILE' });
    await expect(collect('\n\r\n;;;;\n')).rejects.toMatchObject({ code: 'EMPTY_FILE' });
  });

  it('nu produce rânduri pentru un fișier doar cu antet', async () => {
    const { rows } = await collect(`${HEADER}\n`);
    expect(rows).toEqual([]);
  });
});

describe('normalizeRowValues', () => {
  it('taie spațiile și pune majuscule la matricol, cod și sesiune', () => {
    expect(
      normalizeRowValues({
        matricol: ' ie10234 ',
        cod_disciplina: 'tw-3',
        sesiune: ' 2025-2026-iarna',
        nota: ' 09 ',
        data_examen: '2026-01-20 ',
      }),
    ).toEqual({
      matricol: 'IE10234',
      cod_disciplina: 'TW-3',
      sesiune: '2025-2026-IARNA',
      nota: '09',
      data_examen: '2026-01-20',
    });
  });
});

describe('analyzeCsv (upload, D9)', () => {
  it('calculează hash-ul, mărimea, separatorul și numărul de rânduri', async () => {
    const text = `\uFEFF${HEADER.replaceAll(',', ';')}\r\n${ROW.replaceAll(',', ';')}\r\n;;;;\r\n${ROW.replaceAll(',', ';')}\r\n`;
    const result = await analyzeCsv(chunked(text, 7));
    expect(result).toEqual({
      sha256: sha256(text),
      size: Buffer.byteLength(text),
      delimiter: ';',
      totalRows: 2,
      error: null,
    });
  });

  it('numără la fel ca readCsvRows (C19)', async () => {
    const text = `${HEADER}\n${ROW}\nIE1,TW\n\n${ROW}\n`;
    const { rows } = await collect(text);
    const result = await analyzeCsv(chunked(text));
    expect(result.totalRows).toBe(rows.length);
  });

  it('întoarce eroarea de antet, dar termină hash-ul pe tot fișierul', async () => {
    const text = `matricol;nota\n${'x;1\n'.repeat(5000)}`;
    const result = await analyzeCsv(chunked(text, 64));
    expect(result.error).toMatchObject({ code: 'INVALID_CSV_HEADER' });
    expect(result.sha256).toBe(sha256(text));
    expect(result.size).toBe(Buffer.byteLength(text));
  });

  it('întoarce MALFORMED_CSV, cu hash-ul întregului fișier', async () => {
    const text = `${HEADER}\n${ROW}\n"neinchis,a,b,c,d\n${ROW}\n`;
    const result = await analyzeCsv(chunked(text, 5));
    expect(result.error).toMatchObject({ code: 'MALFORMED_CSV' });
    expect(result.sha256).toBe(sha256(text));
  });

  it('întoarce EMPTY_FILE pentru un fișier gol sau doar cu antet', async () => {
    expect((await analyzeCsv(chunked(''))).error).toMatchObject({ code: 'EMPTY_FILE' });
    expect((await analyzeCsv(chunked(`${HEADER}\n;;;;\n`))).error).toMatchObject({
      code: 'EMPTY_FILE',
    });
  });
});
