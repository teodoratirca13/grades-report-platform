import { Op } from 'sequelize';
import { describe, expect, it } from 'vitest';
import {
  cursorPage,
  decodeCursor,
  encodeCursor,
  filtersHash,
  keysetWhere,
  offsetOptions,
} from '../../src/api/pagination.js';
import { ValidationError } from '../../src/errors.js';

const filters = { resource: 'x', importId: 7, code: ['REQUIRED', 'OUT_OF_RANGE'] };

function cursorError(fn) {
  try {
    fn();
  } catch (error) {
    return error;
  }
  throw new Error('Se aștepta o eroare.');
}

describe('offset', () => {
  it('transformă page / pageSize în limit / offset', () => {
    expect(offsetOptions({ page: 1, pageSize: 20 })).toEqual({ limit: 20, offset: 0 });
    expect(offsetOptions({ page: 3, pageSize: 50 })).toEqual({ limit: 50, offset: 100 });
  });
});

describe('cursorul', () => {
  it('e base64url opac și se decodează înapoi', () => {
    const cursor = encodeCursor({ values: [9], id: 4817, filters });
    expect(cursor).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(decodeCursor(cursor, { filters, types: ['number'] })).toEqual({ values: [9], id: 4817 });
  });

  it('lipsa cursorului înseamnă prima pagină', () => {
    expect(decodeCursor(undefined, { filters, types: ['number'] })).toBeNull();
  });

  it('hash-ul filtrelor nu depinde de ordinea cheilor sau a valorilor din liste', () => {
    expect(filtersHash({ a: 1, b: ['Y', 'X'] })).toBe(filtersHash({ b: ['X', 'Y'], a: 1 }));
    expect(filtersHash({ a: 1, b: undefined })).toBe(filtersHash({ a: 1 }));
    expect(filtersHash({ a: 1 })).not.toBe(filtersHash({ a: 2 }));
  });

  it('dă 400 pentru un cursor obținut cu alte filtre', () => {
    const cursor = encodeCursor({ values: [9], id: 1, filters });
    const error = cursorError(() =>
      decodeCursor(cursor, { filters: { ...filters, code: ['REQUIRED'] }, types: ['number'] }),
    );
    expect(error).toBeInstanceOf(ValidationError);
    expect(error.details).toEqual([
      { field: 'cursor', code: 'INVALID_CURSOR', message: expect.stringMatching(/filtre/) },
    ]);
  });

  it.each([
    ['text oarecare', 'nu-e-cursor!'],
    ['JSON invalid', Buffer.from('{nu json').toString('base64url')],
    ['fără hash', Buffer.from(JSON.stringify({ v: [1], id: 1 })).toString('base64url')],
    ['id negativ', Buffer.from(JSON.stringify({ v: [1], id: -1, f: 'x' })).toString('base64url')],
    ['tip greșit', Buffer.from(JSON.stringify({ v: ['1'], id: 1, f: 'x' })).toString('base64url')],
    [
      'câmp în plus',
      Buffer.from(JSON.stringify({ v: [1], id: 1, f: 'x', z: 1 })).toString('base64url'),
    ],
    ['null', Buffer.from('null').toString('base64url')],
  ])('dă 400 pentru un cursor modificat (%s)', (_name, cursor) => {
    const error = cursorError(() => decodeCursor(cursor, { filters, types: ['number'] }));
    expect(error).toBeInstanceOf(ValidationError);
    expect(error.details[0]).toMatchObject({ field: 'cursor', code: 'INVALID_CURSOR' });
  });

  it('keysetWhere construiește condiția „după” cu direcții amestecate', () => {
    expect(
      keysetWhere([
        { attribute: 'value', direction: 'DESC', value: 9 },
        { attribute: 'id', direction: 'ASC', value: 5 },
      ]),
    ).toEqual({
      [Op.or]: [
        { [Op.and]: [{ value: { [Op.lt]: 9 } }] },
        { [Op.and]: [{ value: 9 }, { id: { [Op.gt]: 5 } }] },
      ],
    });
  });

  it('cursorPage: nextCursor doar când mai urmează rânduri', () => {
    const rows = [1, 2, 3].map((id) => ({ id, n: id * 10 }));
    const options = { limit: 2, filters, cursorValues: (r) => [r.n], serialize: (r) => r.id };
    const page = cursorPage(rows, options);
    expect(page.items).toEqual([1, 2]);
    expect(decodeCursor(page.nextCursor, { filters, types: ['number'] })).toEqual({
      values: [20],
      id: 2,
    });
    expect(cursorPage(rows.slice(0, 2), options).nextCursor).toBeNull();
  });
});
