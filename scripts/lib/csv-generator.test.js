import { describe, expect, it } from 'vitest';
import { analyzeCsv, readCsvRows } from '@catalog/shared/csv.js';
import { generateCsv, parsePartition, todayInBucharest } from './csv-generator.js';

const TODAY = '2026-11-20';

/** Catalog mic: 200 de studenți, 6 discipline la 2 profesori, o sesiune încheiată și una viitoare. */
function makeCatalog() {
  const students = Array.from({ length: 200 }, (_, i) => ({ matricol: `IE${10000 + i}` }));
  const disciplines = ['ALG-1', 'BDD-2', 'TW-3', 'POO-1', 'SDA-2', 'IA-3'].map((code, i) => ({
    code,
    professorEmail: i < 3 ? 'p1@catalog.test' : 'p2@catalog.test',
  }));
  const sessions = [
    { code: '2025-2026-IARNA', startDate: '2026-01-12', endDate: '2026-02-08' },
    { code: '2026-2027-IARNA', startDate: '2027-01-11', endDate: '2027-02-07' },
  ];
  const grades = students.slice(0, 10).map((s, i) => ({
    matricol: s.matricol,
    disciplineCode: disciplines[i % 6].code,
    sessionCode: '2025-2026-IARNA',
    value: 7,
    examDate: '2026-01-20',
  }));
  return { students, disciplines, sessions, grades };
}

const catalog = makeCatalog();
async function* source(text) {
  yield Buffer.from(text, 'utf8');
}

const generate = (options) => generateCsv({ catalog, today: TODAY, rows: 100, ...options });

async function parse(text) {
  const rows = [];
  let delimiter = null;
  for await (const row of readCsvRows(source(text), {
    onHeader: (h) => (delimiter = h.delimiter),
  })) {
    rows.push(row);
  }
  return { rows, delimiter };
}

const keyOf = (v) => `${v.matricol}|${v.cod_disciplina}|${v.sesiune}`;
const catalogKeys = new Set(
  catalog.grades.map((g) => `${g.matricol}|${g.disciplineCode}|${g.sessionCode}`),
);

async function validRows(result) {
  const invalid = new Set(result.expected.errors.map((e) => e.rowNumber));
  return (await parse(result.text)).rows.filter((row) => !invalid.has(row.rowNumber));
}

describe('generateCsv', () => {
  it('e determinist', () => {
    expect(generate({ errorRate: 0.1 })).toEqual(generate({ errorRate: 0.1 }));
  });

  it('produce exact procentul cerut de rânduri invalide', () => {
    for (const [rate, invalid] of [
      [0, 0],
      [0.03, 3],
      [0.1, 10],
    ]) {
      const { expected } = generate({ errorRate: rate });
      expect(expected).toMatchObject({
        totalRows: 100,
        invalidRows: invalid,
        validRows: 100 - invalid,
      });
      expect(new Set(expected.errors.map((e) => e.rowNumber)).size).toBe(invalid);
    }
  });

  it('rândurile valide au chei noi, unice, doar în sesiuni încheiate și note 1–10', async () => {
    const rows = await validRows(generate({ errorRate: 0.1 }));
    const keys = rows.map((row) => keyOf(row.values));
    expect(new Set(keys).size).toBe(keys.length);
    for (const row of rows) {
      expect(catalogKeys.has(keyOf(row.values))).toBe(false);
      expect(row.values.sesiune).toBe('2025-2026-IARNA');
      expect(row.values.data_examen >= '2026-01-12' && row.values.data_examen <= '2026-02-08').toBe(
        true,
      );
      expect(Number(row.values.nota)).toBeGreaterThanOrEqual(1);
      expect(Number(row.values.nota)).toBeLessThanOrEqual(10);
    }
  });

  it('partițiile k/n au chei disjuncte', async () => {
    const all = [];
    for (let k = 1; k <= 3; k += 1) {
      const rows = await validRows(generate({ rows: 50, partition: `${k}/3` }));
      all.push(...rows.map((row) => keyOf(row.values)));
    }
    expect(new Set(all).size).toBe(150);
  });

  it('fișiere pe partiții diferite (și pentru profesor) nu au chei valide comune', async () => {
    // Ca setul standard: fiecare fișier pe partiția lui din același n, unele pentru un profesor.
    const files = [
      generate({ partition: '1/4', rows: 250, errorRate: 0.04 }),
      generate({ partition: '2/4', rows: 120, errorRate: 0.05, professorEmail: 'p1@catalog.test' }),
      generate({ partition: '3/4', rows: 120, errorRate: 0.05, professorEmail: 'p2@catalog.test' }),
      generate({ partition: '4/4', rows: 250 }),
    ];
    const keySets = [];
    for (const file of files) {
      keySets.push(new Set((await validRows(file)).map((row) => keyOf(row.values))));
    }
    for (let a = 0; a < keySets.length; a += 1) {
      for (let b = a + 1; b < keySets.length; b += 1) {
        const common = [...keySets[a]].filter((key) => keySets[b].has(key));
        expect(common, `partițiile ${a + 1} și ${b + 1}`).toEqual([]);
      }
    }
  });

  it('fișierul de profesor are doar disciplinele lui pe rândurile valide', async () => {
    const result = generate({ professorEmail: 'p1@catalog.test', errorRate: 0.2 });
    const own = new Set(['ALG-1', 'BDD-2', 'TW-3']);
    for (const row of await validRows(result))
      expect(own.has(row.values.cod_disciplina)).toBe(true);
  });

  it('folosește separatorul cerut, BOM-ul și CRLF, iar parserul comun numără la fel', async () => {
    const result = generate({ delimiter: ';', bom: true, crlf: true, errorRate: 0.05 });
    expect(result.text.startsWith('﻿matricol;cod_disciplina;')).toBe(true);
    expect(result.text).toContain('\r\n');
    const analysis = await analyzeCsv(source(result.text));
    expect(analysis).toMatchObject({ delimiter: ';', totalRows: 100, error: null });
  });

  it('fiecare rând invalid are eroarea anunțată în expected', async () => {
    const result = generate({ rows: 400, errorRate: 1, professorEmail: 'p1@catalog.test' });
    const { rows } = await parse(result.text);
    const byRow = new Map(rows.map((row) => [row.rowNumber, row]));
    const matricols = new Set(catalog.students.map((s) => s.matricol));
    const codes = new Set(catalog.disciplines.map((d) => d.code));
    const seen = new Set();
    const firstSeen = new Map();

    for (const { rowNumber, code } of result.expected.errors) {
      const row = byRow.get(rowNumber);
      const v = row.values;
      seen.add(code);
      const check = {
        WRONG_COLUMN_COUNT: () => expect(v).toBeNull(),
        REQUIRED: () => expect(v.nota === '' || v.data_examen === '').toBe(true),
        INVALID_FORMAT: () =>
          expect(
            !/^\d+$/.test(v.nota) || v.data_examen.endsWith('-02-30') || v.matricol === 'IE1234',
          ).toBe(true),
        OUT_OF_RANGE: () => expect(['0', '11', '12']).toContain(v.nota),
        UNKNOWN_STUDENT: () => expect(matricols.has(v.matricol)).toBe(false),
        UNKNOWN_DISCIPLINE: () => expect(codes.has(v.cod_disciplina)).toBe(false),
        UNKNOWN_SESSION: () => expect(v.sesiune).toBe('2019-2020-IARNA'),
        DATE_OUTSIDE_SESSION: () => expect(v.data_examen < '2026-01-12').toBe(true),
        DATE_IN_FUTURE: () => expect(v.data_examen > TODAY).toBe(true),
        NOT_DISCIPLINE_OWNER: () => expect(['POO-1', 'SDA-2', 'IA-3']).toContain(v.cod_disciplina),
        DUPLICATE_IN_FILE: () => expect(firstSeen.has(keyOf(v))).toBe(true),
        GRADE_CONFLICT: () => {
          const grade = catalog.grades.find(
            (g) => keyOf(v) === `${g.matricol}|${g.disciplineCode}|${g.sessionCode}`,
          );
          expect(grade).toBeDefined();
          expect(Number(v.nota)).not.toBe(grade.value);
        },
      }[code];
      check();
      if (v && !firstSeen.has(keyOf(v))) firstSeen.set(keyOf(v), rowNumber);
    }
    // Cu 400 de rânduri invalide apar toate cele 12 coduri, cu excepția DUPLICATE_IN_FILE (cere
    // un rând valid înainte, iar aici toate sunt invalide).
    expect(seen.size).toBe(11);
    expect(seen.has('DUPLICATE_IN_FILE')).toBe(false);
  });

  it('produce DUPLICATE_IN_FILE când există rânduri valide înainte', () => {
    const { expected } = generate({ rows: 400, errorRate: 0.5 });
    expect(expected.errorsByCode.DUPLICATE_IN_FILE).toBeGreaterThan(0);
  });

  it('refuză parametrii imposibili', () => {
    expect(() => generate({ rows: 100_000 })).toThrow(/Prea multe rânduri/);
    expect(() => generate({ errorRate: 1.5 })).toThrow(RangeError);
    expect(() => generate({ delimiter: '|' })).toThrow(RangeError);
    expect(() => generate({ professorEmail: 'nimeni@catalog.test' })).toThrow(/nicio disciplină/);
    expect(() => generate({ partition: '6/5' })).toThrow(/Partiție invalidă/);
  });
});

describe('parsePartition', () => {
  it('acceptă k/n și refuză restul', () => {
    expect(parsePartition('2/5')).toEqual({ index: 2, count: 5 });
    expect(parsePartition()).toEqual({ index: 1, count: 1 });
    for (const bad of ['0/5', '3', 'a/b', '2/0']) expect(() => parsePartition(bad)).toThrow();
  });
});

describe('todayInBucharest (C11)', () => {
  it('dă ziua din România, nu din UTC', () => {
    expect(todayInBucharest(new Date('2026-11-20T23:30:00Z'))).toBe('2026-11-21');
    expect(todayInBucharest(new Date('2026-11-20T10:00:00Z'))).toBe('2026-11-20');
  });
});
