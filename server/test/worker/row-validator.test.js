import { expect, it } from 'vitest';
import { gradeKey, prepareRow, uploadDay, validateRow } from '../../src/worker/row-validator.js';

const catalog = {
  students: new Map([['IE10001', { id: 1 }]]),
  disciplines: new Map([['TW', { id: 2, professorId: 3 }]]),
  sessions: new Map([
    ['2026-2027-IARNA', { id: 3, startDate: '2027-01-10', endDate: '2027-02-10' }],
  ]),
};

function fixture(overrides = {}) {
  const row = {
    rowNumber: 42,
    values: {
      matricol: ' ie10001 ',
      cod_disciplina: ' tw ',
      sesiune: '2026-2027-iarna',
      nota: '09',
      data_examen: '2027-01-25',
      ...overrides,
    },
  };
  return prepareRow(row, catalog);
}

function codes({ row, values, grade }, overrides = {}) {
  return validateRow(row, values, grade, {
    catalog,
    uploader: { id: 3, role: 'PROFESSOR' },
    today: '2027-02-01',
    seen: new Map(),
    existing: new Map(),
    ...overrides,
  }).map(({ code }) => code);
}

it('normalizează valorile și acceptă 09 și data locală a încărcării', () => {
  const today = uploadDay(new Date('2027-01-24T22:30:00Z'));
  expect(today).toBe('2027-01-25');
  expect(codes(fixture(), { today })).toEqual([]);
});

it('raportează mai multe erori de format și de catalog pe același rând', () => {
  expect(
    codes(
      fixture({
        matricol: 'IE90001',
        cod_disciplina: 'x',
        sesiune: 'x',
        nota: '9.0',
        data_examen: '2027-02-30',
      }),
    ),
  ).toEqual([
    'UNKNOWN_STUDENT',
    'UNKNOWN_DISCIPLINE',
    'UNKNOWN_SESSION',
    'INVALID_FORMAT',
    'INVALID_FORMAT',
  ]);
  expect(codes(fixture({ nota: '' }))).toEqual(['REQUIRED']);
  expect(codes({ row: { rowNumber: 43 }, values: null, grade: null })).toEqual([
    'WRONG_COLUMN_COUNT',
  ]);
});

it('distinge nota identică, duplicatul din CSV și conflictul cu catalogul', () => {
  const input = fixture();
  const key = gradeKey(input.grade);
  expect(codes(input, { existing: new Map([[key, input.grade]]) })).toEqual([]);
  expect(
    codes(input, {
      seen: new Map([[key, 10]]),
      existing: new Map([[key, { ...input.grade, value: 8 }]]),
    }),
  ).toEqual(['DUPLICATE_IN_FILE', 'GRADE_CONFLICT']);
});

it('verifică apartenența disciplinei, intervalul, viitorul și domeniul notei', () => {
  expect(
    codes(fixture({ nota: '11', data_examen: '2027-02-11' }), {
      uploader: { id: 4, role: 'PROFESSOR' },
    }),
  ).toEqual(['NOT_DISCIPLINE_OWNER', 'OUT_OF_RANGE', 'DATE_OUTSIDE_SESSION', 'DATE_IN_FUTURE']);
  expect(codes(fixture(), { uploader: { id: 4, role: 'ADMIN' } })).toEqual([]);
});
