import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import bcrypt from 'bcryptjs';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createDatabase } from '../../server/src/db/index.js';
import { DEV_PASSWORDS } from './seed-data.js';
import { runSeed } from './run-seed.js';

let dir;
let storage;

beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), 'catalog-seed-'));
  storage = path.join(dir, 'seed.sqlite');
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

const seed = (grades = 2500) =>
  runSeed({ storage, seed: 42, students: 200, grades, bcryptCost: 4 });

async function inspect(work) {
  const db = createDatabase({ storage });
  try {
    return await work(db.models, db.sequelize);
  } finally {
    await db.close();
  }
}

describe('runSeed', () => {
  it('populează o bază nouă cu toate datele, legate de importul sintetic', async () => {
    await seed();
    await inspect(async ({ User, Student, Discipline, Session, Import, Grade }) => {
      expect(await User.count()).toBe(7);
      expect(await Student.count()).toBe(200);
      expect(await Discipline.count()).toBe(60);
      expect(await Session.count()).toBe(6);
      expect(await Grade.count()).toBe(2500);

      const imports = await Import.findAll();
      expect(imports).toHaveLength(1);
      expect(imports[0]).toMatchObject({
        status: 'COMPLETED',
        failureCode: null,
        totalRows: 2500,
        appliedRows: 2500,
      });
      expect(imports[0].finishedAt).toBeInstanceOf(Date);
      expect(await Grade.count({ where: { importId: imports[0].id } })).toBe(2500);

      const admin = await User.findOne({ where: { email: 'admin@catalog.test' } });
      expect(admin.role).toBe('ADMIN');
      expect(await bcrypt.compare(DEV_PASSWORDS.admin, admin.passwordHash)).toBe(true);
    });
  });

  it('recreează baza de la zero la fiecare rulare', async () => {
    await seed(2500);
    await seed(1000);
    await inspect(async ({ Grade, Import, User }) => {
      expect(await Grade.count()).toBe(1000);
      expect(await Import.count()).toBe(1);
      expect(await User.count()).toBe(7);
    });
  });

  it('inserează aceleași note la fiecare rulare cu aceeași sămânță', async () => {
    const snapshot = () =>
      inspect((_models, sequelize) =>
        sequelize.query(
          `SELECT st.matricol, d.code, s.code AS session, g.value, g.exam_date, g.row_number
             FROM grades g
             JOIN students st ON st.id = g.student_id
             JOIN disciplines d ON d.id = g.discipline_id
             JOIN sessions s ON s.id = g.session_id
            ORDER BY g.row_number`,
          { type: 'SELECT' },
        ),
      );
    await seed();
    const first = await snapshot();
    await seed();
    expect(await snapshot()).toEqual(first);
  });
});
