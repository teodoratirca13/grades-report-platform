import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { QueryTypes } from 'sequelize';
import { toSqlDate } from '../../src/db/sql-date.js';
import { createFactories } from '../helpers/factories.js';
import { createTestDatabase } from '../helpers/test-db.js';

describe('toSqlDate (C4)', () => {
  let db;
  beforeEach(async () => {
    db = await createTestDatabase();
  });
  afterEach(async () => {
    await db.destroy();
  });

  it('rulează testele într-un fus orar diferit de UTC', () => {
    expect(new Date('2026-07-01T00:00:00Z').getTimezoneOffset()).not.toBe(0);
  });

  it('produce exact textul pe care Sequelize îl salvează pentru o coloană DATETIME', async () => {
    const moment = new Date('2026-11-20T10:00:00.123Z');
    const imp = await createFactories(db).import({ availableAt: moment });
    const row = await db.sequelize.query('SELECT available_at FROM imports WHERE id = :id', {
      replacements: { id: imp.id },
      type: QueryTypes.SELECT,
      plain: true,
    });
    expect(toSqlDate(moment)).toBe(row.available_at);
    expect(toSqlDate(moment)).toBe('2026-11-20 10:00:00.123 +00:00');
  });

  it('compară corect în SQL brut, chiar dacă fusul orar local nu e UTC', async () => {
    const stored = new Date('2026-11-20T10:00:00.000Z');
    const imp = await createFactories(db).import({ availableAt: stored });
    const countAvailable = async (now) =>
      (
        await db.sequelize.query(
          'SELECT COUNT(*) AS n FROM imports WHERE id = :id AND available_at <= :now',
          {
            replacements: { id: imp.id, now: toSqlDate(now) },
            type: QueryTypes.SELECT,
            plain: true,
          },
        )
      ).n;
    expect(await countAvailable(new Date('2026-11-20T09:59:59.999Z'))).toBe(0);
    expect(await countAvailable(new Date('2026-11-20T10:00:00.000Z'))).toBe(1);
  });

  it('refuză valori care nu sunt Date valide', () => {
    expect(() => toSqlDate('2026-11-20')).toThrow(TypeError);
    expect(() => toSqlDate(new Date('x'))).toThrow(TypeError);
  });
});
