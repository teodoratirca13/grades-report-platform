// Scrie datele seed-ului într-o bază NOUĂ: șterge fișierul existent, rulează migrările și inserează
// totul într-o singură tranzacție IMMEDIATE. Studenții și notele se inserează în loturi de 1.000 de
// rânduri pe instrucțiune; altfel 200.000 de inserări individuale ar dura minute.
import { createHash } from 'node:crypto';
import { rm } from 'node:fs/promises';
import bcrypt from 'bcryptjs';
import { createDatabase, migrateUp, toSqlDate } from '../../server/src/db/index.js';
import { generateSeedData } from './seed-data.js';

export const SEED_BATCH_SIZE = 1000;
const BCRYPT_COST = 12;

/** Șterge baza și fișierele ei WAL. */
export async function removeDatabaseFiles(storage) {
  await Promise.all(
    ['', '-wal', '-shm', '-journal'].map((suffix) => rm(`${storage}${suffix}`, { force: true })),
  );
}

/**
 * INSERT cu mai multe rânduri pe instrucțiune, în loturi. Fără ON CONFLICT: baza e nouă, deci
 * orice conflict e un bug al generatorului și trebuie să oprească seed-ul (capcana C3).
 */
async function insertBatches(sequelize, transaction, table, columns, rows) {
  const rowPlaceholder = `(${columns.map(() => '?').join(', ')})`;
  for (let i = 0; i < rows.length; i += SEED_BATCH_SIZE) {
    const batch = rows.slice(i, i + SEED_BATCH_SIZE);
    await sequelize.query(
      `INSERT INTO ${table} (${columns.join(', ')}) VALUES ${batch.map(() => rowPlaceholder).join(', ')}`,
      { replacements: batch.flat(), transaction },
    );
  }
}

/**
 * @param {object} options
 * @param {string} options.storage calea bazei de date (se recreează)
 * @param {number} [options.seed] @param {number} [options.students] @param {number} [options.grades]
 * @param {(message: string) => void} [options.log]
 * @param {number} [options.bcryptCost] doar pentru teste, ca să ruleze repede
 */
export async function runSeed({
  storage,
  seed,
  students,
  grades,
  log = () => {},
  bcryptCost = BCRYPT_COST,
}) {
  const data = generateSeedData({ seed, students, grades });

  await removeDatabaseFiles(storage);
  const db = createDatabase({ storage });
  const { sequelize, models } = db;

  try {
    await migrateUp(sequelize);
    log('Migrări aplicate.');

    // Parolele: un hash pentru fiecare parolă distinctă (bcrypt e lent intenționat).
    const hashes = new Map();
    for (const password of new Set(data.users.map((u) => u.password))) {
      hashes.set(password, await bcrypt.hash(password, bcryptCost));
    }

    const now = new Date();
    const nowSql = toSqlDate(now);

    await sequelize.transaction(async (transaction) => {
      const users = new Map();
      for (const user of data.users) {
        const created = await models.User.create(
          {
            email: user.email,
            name: user.name,
            role: user.role,
            passwordHash: hashes.get(user.password),
          },
          { transaction },
        );
        users.set(user.email, created.id);
      }

      const sessionIds = [];
      for (const session of data.sessions) {
        sessionIds.push((await models.Session.create(session, { transaction })).id);
      }

      const disciplineIds = [];
      for (const discipline of data.disciplines) {
        const created = await models.Discipline.create(
          { ...discipline, professorId: users.get(discipline.professorEmail) },
          { transaction },
        );
        disciplineIds.push(created.id);
      }

      await insertBatches(
        sequelize,
        transaction,
        'students',
        [
          'matricol',
          'last_name',
          'first_name',
          'group_code',
          'study_year',
          'created_at',
          'updated_at',
        ],
        data.students.map((s) => [
          s.matricol,
          s.lastName,
          s.firstName,
          s.groupCode,
          s.studyYear,
          nowSql,
          nowSql,
        ]),
      );
      const studentIdByMatricol = new Map(
        (
          await models.Student.findAll({ attributes: ['id', 'matricol'], raw: true, transaction })
        ).map((s) => [s.matricol, s.id]),
      );
      const studentIds = data.students.map((s) => studentIdByMatricol.get(s.matricol));
      log(`Studenți: ${studentIds.length}.`);

      // Importul sintetic COMPLETED care deține notele (grades.import_id e NOT NULL).
      const info = data.syntheticImport;
      const syntheticImport = await models.Import.create(
        {
          uploaderId: users.get(info.uploaderEmail),
          originalFilename: info.originalFilename,
          storedPath: 'seed://sintetic', // nu există fișier pe disc
          fileSize: 0,
          fileHash: createHash('sha256').update(info.originalFilename).digest('hex'),
          idempotencyKey: info.idempotencyKey,
          delimiter: ',',
          status: 'COMPLETED',
          totalRows: info.totalRows,
          processedRows: info.totalRows,
          validRows: info.totalRows,
          appliedRows: info.totalRows,
          validationCheckpoint: info.totalRows + 1,
          applyCheckpoint: info.totalRows + 1,
          attempts: 1,
          availableAt: now,
          startedAt: now,
          validatedAt: now,
          finishedAt: now,
        },
        { transaction },
      );

      await insertBatches(
        sequelize,
        transaction,
        'grades',
        [
          'student_id',
          'discipline_id',
          'session_id',
          'value',
          'exam_date',
          'import_id',
          'row_number',
          'created_at',
        ],
        data.grades.map((g) => [
          studentIds[g.studentIndex],
          disciplineIds[g.disciplineIndex],
          sessionIds[g.sessionIndex],
          g.value,
          g.examDate,
          syntheticImport.id,
          g.rowNumber,
          nowSql,
        ]),
      );
      log(`Note: ${data.grades.length} (import sintetic #${syntheticImport.id}).`);
    });

    return data;
  } finally {
    await db.close();
  }
}
