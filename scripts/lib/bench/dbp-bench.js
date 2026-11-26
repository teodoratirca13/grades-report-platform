// Experimentele pachetului DBP (Planul → Etapa 6; descrierea proiectului → „Pachetul DBP”).
//
// Toate rulează pe o bază PROPRIE, creată de la zero cu seed-ul determinist (seed 42, 200.000 de
// note), deci oricine rulează scriptul obține aceleași date, iar baza de dezvoltare nu e atinsă.
//
// - E1, agregarea (R1–R3): fără index, cu index simplu, compus și acoperitor.
// - E2, paginarea: OFFSET vs. cursor pe catalog (R4) și pe erorile unui import, la mai multe
//   adâncimi, fără și cu indecșii finali.
// - E3, N+1: istoricul importurilor cu bucla naivă vs. include + error_count, cu numărul de
//   interogări SQL numărat (nu doar afișat) prin opțiunea `logging` a Sequelize.
// - Costul indecșilor: durata unui import de 100.000 de rânduri prin workerul real, fără și cu
//   migrarea de indecși.
//
// Variantele „înainte” (fără index, offset, bucla N+1) există DOAR aici, nu în aplicație. Variantele
// „după” sunt exact codul aplicației: SQL-ul din report-service, opțiunile din grade-query-service,
// importQueryService.list.
import { randomUUID, createHash } from 'node:crypto';
import { copyFile, mkdir, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { QueryTypes } from 'sequelize';
import { IMPORT_STATUS, ROLE } from '@catalog/shared/constants.js';
import { loadConfig } from '../../../server/src/config/index.js';
import { createDatabase, toSqlDate } from '../../../server/src/db/index.js';
import { createMigrator } from '../../../server/src/db/migrate.js';
import { QUERY_INDEX_NAMES } from '../../../server/src/db/migrations/009-add-query-indexes.js';
import { silentLogger } from '../../../server/src/logger.js';
import {
  catalogFindOptions,
  createGradeQueryService,
  encodeCatalogCursor,
} from '../../../server/src/services/grade-query-service.js';
import {
  ROW_ERROR_ORDER,
  createImportQueryService,
  rowErrorCursorFilters,
  rowErrorWhere,
} from '../../../server/src/services/import-query-service.js';
import {
  DISCIPLINES_REPORT_SQL,
  DISTRIBUTION_REPORT_SQL,
  GROUPS_REPORT_SQL,
} from '../../../server/src/services/report-service.js';
import { encodeCursor } from '../../../server/src/api/pagination.js';
import { runWorker } from '../../../server/src/worker/run-worker.js';
import { generateCsv, todayInBucharest } from '../csv-generator.js';
import { loadCatalog } from '../load-catalog.js';
import { runSeed } from '../run-seed.js';
import { DEFAULTS as SEED_DEFAULTS } from '../seed-data.js';
import { measure } from './stats.js';

export const INDEX_MIGRATION = '009-add-query-indexes.js';
export const PAGE_SIZE = 50;
export const BENCH_SESSION = '2025-2026-IARNA';
const PASSING_GRADE = 5;

// --- Baza și starea indecșilor ---

/** Aplică sau anulează migrarea de indecși (idempotent). */
export async function setQueryIndexes(sequelize, enabled) {
  const migrator = createMigrator(sequelize);
  const executed = (await migrator.executed()).map((m) => m.name);
  const applied = executed.includes(INDEX_MIGRATION);
  if (enabled && !applied) await migrator.up({ to: INDEX_MIGRATION });
  if (!enabled && applied) await migrator.down({ to: INDEX_MIGRATION });
}

/** Indecșii existenți pe `grades`, ca verificare că starea „înainte” / „după” e cea dorită. */
async function gradeIndexes(sequelize) {
  const rows = await sequelize.query(
    `SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'grades' ORDER BY name`,
    { type: QueryTypes.SELECT },
  );
  return rows.map((row) => row.name);
}

/** Planul de execuție, ca text (formatul afișat de sqlite3). */
export async function explain(sequelize, sql, replacements) {
  const rows = await sequelize.query(`EXPLAIN QUERY PLAN ${sql}`, {
    type: QueryTypes.SELECT,
    replacements,
  });
  const depth = new Map([[0, 0]]);
  return rows
    .map((row) => {
      const level = (depth.get(row.parent) ?? 0) + 1;
      depth.set(row.id, level);
      return `${'  '.repeat(level - 1)}${row.detail}`;
    })
    .join('\n');
}

/** Înregistrează SQL-ul trimis de Sequelize cât rulează `fn` (pentru planuri și numărare). */
export async function recordSql(sequelize, fn) {
  const statements = [];
  const previous = sequelize.options.logging;
  sequelize.options.logging = (sql) => statements.push(sql.replace(/^Executing \([^)]*\): /, ''));
  try {
    const result = await fn();
    return { statements, result };
  } finally {
    sequelize.options.logging = previous;
  }
}

export async function machineInfo(sequelize) {
  const [{ version }] = await sequelize.query('SELECT sqlite_version() AS version', {
    type: QueryTypes.SELECT,
  });
  const cpus = os.cpus();
  return {
    date: new Date().toISOString(),
    cpu: cpus[0]?.model ?? 'necunoscut',
    cores: cpus.length,
    memoryGb: Math.round(os.totalmem() / 1024 ** 3),
    os: `${os.type()} ${os.release()} (${os.arch()})`,
    node: process.version,
    sqlite: version,
  };
}

// --- Datele suplimentare (doar în baza benchmark-ului) ---

/** INSERT pe mai multe rânduri, în loturi (limita de parametri SQL, C7). */
async function insertRows(sequelize, table, columns, rows, batch = 500) {
  const placeholder = `(${columns.map(() => '?').join(', ')})`;
  for (let i = 0; i < rows.length; i += batch) {
    const part = rows.slice(i, i + batch);
    await sequelize.query(
      `INSERT INTO ${table} (${columns.join(', ')}) VALUES ${part.map(() => placeholder).join(', ')}`,
      { replacements: part.flat() },
    );
  }
}

const IMPORT_COLUMNS = [
  'uploader_id',
  'original_filename',
  'stored_path',
  'file_size',
  'file_hash',
  'idempotency_key',
  'delimiter',
  'status',
  'total_rows',
  'valid_rows',
  'invalid_rows',
  'applied_rows',
  'error_count',
  'attempts',
  'failure_code',
  'available_at',
  'started_at',
  'validated_at',
  'finished_at',
  'created_at',
  'updated_at',
];

const ERROR_COLUMNS = [
  'import_id',
  'row_number',
  'column_name',
  'code',
  'message',
  'raw_value',
  'phase',
  'created_at',
];

const hash = (text) => createHash('sha256').update(text).digest('hex');

/**
 * Pentru E3: `historyImports` importuri încheiate, ale tuturor utilizatorilor, fiecare cu 20–200 de
 * erori pe rând (contorul error_count le corespunde). Pentru E2 pe erori: un import cu
 * `errorRows` erori. Întoarce id-ul importului cu multe erori.
 */
export async function seedBenchData(sequelize, { historyImports = 300, errorRows = 60_000 } = {}) {
  const users = await sequelize.query('SELECT id FROM users ORDER BY id', {
    type: QueryTypes.SELECT,
  });
  const base = Date.parse('2026-02-15T08:00:00Z');
  const importRow = (n, { uploaderId, errors, failed }) => {
    const at = toSqlDate(new Date(base + n * 60_000));
    return [
      uploaderId,
      `note-${n}.csv`,
      `bench-${n}.csv`,
      1024 * 50,
      hash(`bench-import-${n}`),
      randomUUID(),
      ',',
      failed ? IMPORT_STATUS.FAILED : IMPORT_STATUS.COMPLETED,
      Math.max(1000, errors * 2),
      Math.max(1000, errors * 2) - errors,
      errors,
      failed ? 0 : Math.max(1000, errors * 2) - errors,
      errors,
      1,
      failed ? 'VALIDATION_THRESHOLD_EXCEEDED' : null,
      at,
      at,
      at,
      at,
      at,
      at,
    ];
  };

  const imports = [];
  for (let n = 1; n <= historyImports; n += 1) {
    imports.push(
      importRow(n, { uploaderId: users[n % users.length].id, errors: 20 + ((n * 37) % 181) }),
    );
  }
  imports.push(
    importRow(historyImports + 1, {
      uploaderId: users[0].id,
      errors: errorRows,
      failed: true,
    }),
  );
  await insertRows(sequelize, 'imports', IMPORT_COLUMNS, imports);

  const inserted = await sequelize.query(
    `SELECT id, error_count AS errorCount FROM imports WHERE stored_path LIKE 'bench-%' ORDER BY id`,
    { type: QueryTypes.SELECT },
  );
  const now = toSqlDate(new Date(base));
  const errors = [];
  for (const imp of inserted) {
    for (let i = 0; i < imp.errorCount; i += 1) {
      errors.push([
        imp.id,
        i + 2,
        'nota',
        'OUT_OF_RANGE',
        'Nota trebuie să fie între 1 și 10.',
        '11',
        'VALIDATION',
        now,
      ]);
    }
  }
  await insertRows(sequelize, 'row_errors', ERROR_COLUMNS, errors);
  return inserted.at(-1).id;
}

// --- E1: agregarea ---

export const E1_VARIANTS = Object.freeze([
  { name: 'fara-index', label: 'Fără index', ddl: [] },
  {
    name: 'simplu',
    label: 'Simplu (session_id)',
    ddl: ['CREATE INDEX bench_grades_session ON grades (session_id)'],
    drop: ['DROP INDEX bench_grades_session'],
  },
  {
    name: 'compus',
    label: 'Compus (session_id, discipline_id)',
    ddl: ['CREATE INDEX bench_grades_session_discipline ON grades (session_id, discipline_id)'],
    drop: ['DROP INDEX bench_grades_session_discipline'],
  },
  {
    name: 'acoperitor',
    label: 'Acoperitor (session_id, discipline_id, value): migrarea 009',
    migration: true,
  },
]);

function reportQueries({ sessionId, disciplineId, professorId }) {
  const passingGrade = PASSING_GRADE;
  return [
    {
      name: 'r1',
      label: 'R1 · situația pe discipline (admin)',
      sql: DISCIPLINES_REPORT_SQL({}),
      replacements: { sessionId, passingGrade },
    },
    {
      name: 'r1-profesor',
      label: 'R1 · situația pe discipline (profesor)',
      sql: DISCIPLINES_REPORT_SQL({ professorId }),
      replacements: { sessionId, professorId, passingGrade },
    },
    {
      name: 'r2',
      label: 'R2 · distribuția notelor',
      sql: DISTRIBUTION_REPORT_SQL,
      replacements: { sessionId, disciplineId },
    },
    {
      name: 'r3',
      label: 'R3 · situația pe grupe',
      sql: GROUPS_REPORT_SQL,
      replacements: { sessionId, disciplineId, passingGrade },
    },
  ];
}

async function runE1(sequelize, scope, { runs, plans, log }) {
  const results = [];
  for (const variant of E1_VARIANTS) {
    await setQueryIndexes(sequelize, Boolean(variant.migration));
    for (const sql of variant.ddl ?? []) await sequelize.query(sql);
    const indexes = await gradeIndexes(sequelize);
    for (const query of reportQueries(scope)) {
      const run = () =>
        sequelize.query(query.sql, { type: QueryTypes.SELECT, replacements: query.replacements });
      const timing = await measure(run, { runs });
      const planName = `e1-${query.name}-${variant.name}`;
      plans[planName] = await explain(sequelize, query.sql, query.replacements);
      results.push({
        variant: variant.name,
        variantLabel: variant.label,
        query: query.name,
        queryLabel: query.label,
        rows: timing.result.length,
        plan: planName,
        indexes,
        ...stripResult(timing),
      });
      log(`E1 ${variant.name.padEnd(10)} ${query.name.padEnd(11)} median ${timing.median} ms`);
    }
    for (const sql of variant.drop ?? []) await sequelize.query(sql);
  }
  return results;
}

const stripResult = ({ result: _result, ...timing }) => timing;

// --- E2: offset vs. cursor ---

/** Paginile măsurate: 1, 10, 100, 500, 1000 și ultima (cât permite volumul). */
export function pageDepths(total, pageSize = PAGE_SIZE, wanted = [1, 10, 100, 500, 1000]) {
  const last = Math.max(1, Math.ceil(total / pageSize));
  return [...new Set([...wanted.filter((p) => p < last), last])];
}

// studentName e sortarea implicită a catalogului; ordinea vine din tabelul students, deci niciun
// index pe grades nu o poate da (vezi limitele din docs/packages/dbp/README.md).
const CATALOG_SORTS = Object.freeze([
  { field: 'value', direction: 'ASC' },
  { field: 'examDate', direction: 'DESC' },
  { field: 'studentName', direction: 'ASC' },
]);

async function runE2Catalog(db, scope, { runs, plans, log, indexes }) {
  const { sequelize, models } = db;
  const admin = { id: scope.adminId, role: ROLE.ADMIN };
  const service = createGradeQueryService({ models });
  const results = [];
  for (const sort of CATALOG_SORTS) {
    const query = { sessionId: scope.sessionId, sort };
    const all = pageDepths(scope.sessionGrades);
    // Fără indecși, fiecare pagină sortează toată sesiunea: ajung prima, una la mijloc și ultima.
    const pages = indexes ? all : [...new Set([1, all[Math.floor(all.length / 2)], all.at(-1)])];
    for (const page of pages) {
      const offset = (page - 1) * PAGE_SIZE;
      const offsetOptions = {
        ...catalogFindOptions(models, admin, query, { limit: PAGE_SIZE + 1 }),
        offset,
      };
      // Cursorul paginii `page` = ultima notă a paginii anterioare (citită fără cronometru).
      let cursor;
      if (page > 1) {
        const [previous] = await models.Grade.findAll({
          ...catalogFindOptions(models, admin, query, { limit: 1 }),
          offset: offset - 1,
        });
        cursor = encodeCatalogCursor(admin, query, previous);
      }
      const cursorQuery = { ...query, limit: PAGE_SIZE, cursor };

      const offsetRun = await measure(() => models.Grade.findAll(offsetOptions), { runs });
      const cursorRun = await measure(() => service.list(admin, cursorQuery), { runs });
      const offsetIds = offsetRun.result.slice(0, PAGE_SIZE).map((g) => g.id);
      const cursorIds = cursorRun.result.items.map((g) => g.id);
      if (offsetIds.join() !== cursorIds.join()) {
        throw new Error(
          `E2: offset și cursor dau pagini diferite (${sort.field}, pagina ${page}).`,
        );
      }

      const state = indexes ? 'cu-indecsi' : 'fara-indecsi';
      const sortName = `${sort.direction === 'DESC' ? '-' : ''}${sort.field}`;
      const planSort = `${sort.field}-${sort.direction.toLowerCase()}`;
      if (page === pages.at(-1) || page === 1) {
        for (const [method, run] of [
          ['offset', () => models.Grade.findAll(offsetOptions)],
          ['cursor', () => service.list(admin, cursorQuery)],
        ]) {
          const { statements } = await recordSql(sequelize, run);
          plans[`e2-catalog-${planSort}-${method}-p${page}-${state}`] = await explain(
            sequelize,
            statements.at(-1).replace(/;$/, ''),
          );
        }
      }
      results.push({
        collection: 'catalog',
        sort: sortName,
        indexes: state,
        page,
        offset,
        offsetMs: stripResult(offsetRun),
        cursorMs: stripResult(cursorRun),
      });
      log(
        `E2 catalog ${state} ${sortName.padEnd(9)} p${String(page).padEnd(5)} offset ${offsetRun.median} ms, cursor ${cursorRun.median} ms`,
      );
    }
  }
  return results;
}

async function runE2Errors(db, importId, errorRows, { runs, plans, log }) {
  const { sequelize, models } = db;
  const service = createImportQueryService({ models });
  const filters = {};
  const results = [];
  for (const page of pageDepths(errorRows, PAGE_SIZE, [1, 100])) {
    const offset = (page - 1) * PAGE_SIZE;
    const offsetOptions = {
      where: rowErrorWhere(importId, filters),
      order: ROW_ERROR_ORDER,
      limit: PAGE_SIZE + 1,
      offset,
    };
    let cursor;
    if (page > 1) {
      const [previous] = await models.RowError.findAll({
        ...offsetOptions,
        limit: 1,
        offset: offset - 1,
      });
      cursor = encodeCursor({
        values: [previous.rowNumber],
        id: previous.id,
        filters: rowErrorCursorFilters(importId, filters),
      });
    }
    const cursorQuery = { limit: PAGE_SIZE, cursor };
    const offsetRun = await measure(() => models.RowError.findAll(offsetOptions), { runs });
    const cursorRun = await measure(() => service.listErrors(importId, cursorQuery), { runs });
    for (const [method, run] of [
      ['offset', () => models.RowError.findAll(offsetOptions)],
      ['cursor', () => service.listErrors(importId, cursorQuery)],
    ]) {
      const { statements } = await recordSql(sequelize, run);
      plans[`e2-erori-${method}-p${page}`] = await explain(
        sequelize,
        statements.at(-1).replace(/;$/, ''),
      );
    }
    results.push({
      collection: 'erori',
      sort: 'rowNumber',
      indexes: 'existente',
      page,
      offset,
      offsetMs: stripResult(offsetRun),
      cursorMs: stripResult(cursorRun),
    });
    log(`E2 erori p${page} offset ${offsetRun.median} ms, cursor ${cursorRun.median} ms`);
  }
  return results;
}

// --- E3: N+1 ---

/**
 * Varianta naivă (doar în benchmark): pagina de importuri, apoi, pentru FIECARE import, uploaderul
 * (`getUploader()` arată ca o proprietate, dar e o interogare) și un COUNT(*) pe erori.
 */
async function naiveHistory(models, pageSize) {
  const { rows, count } = await models.Import.findAndCountAll({
    order: [
      ['createdAt', 'DESC'],
      ['id', 'DESC'],
    ],
    limit: pageSize,
    offset: 0,
  });
  const items = [];
  for (const imp of rows) {
    const uploader = await imp.getUploader({ attributes: ['id', 'name'] });
    const errorCount = await models.RowError.count({ where: { importId: imp.id } });
    items.push({ id: imp.id, uploader: uploader.name, errorCount });
  }
  return { items, total: count };
}

async function runE3(db, scope, { runs, log }) {
  const { sequelize, models } = db;
  const service = createImportQueryService({ models });
  const admin = { id: scope.adminId, role: ROLE.ADMIN };
  const sort = { field: 'createdAt', direction: 'DESC' };
  const results = [];
  for (const pageSize of [20, 50]) {
    for (const [variant, run] of [
      ['naiv', () => naiveHistory(models, pageSize)],
      ['include', () => service.list(admin, { page: 1, pageSize, sort })],
    ]) {
      const { statements, result } = await recordSql(sequelize, run);
      const timing = await measure(run, { runs });
      // Aceleași importuri și aceleași contoare în ambele variante.
      const summary = result.items.map((imp) => `${imp.id}:${imp.errorCount}`).join();
      results.push({
        variant,
        pageSize,
        queries: statements.length,
        summary,
        ...stripResult(timing),
      });
      log(
        `E3 ${variant.padEnd(7)} pageSize ${pageSize}: ${statements.length} interogări, median ${timing.median} ms`,
      );
    }
    const [naive, eager] = results.slice(-2);
    if (naive.summary !== eager.summary) {
      throw new Error(
        `E3: varianta naivă și include dau rezultate diferite (pageSize ${pageSize}).`,
      );
    }
  }
  return results.map(({ summary: _summary, ...rest }) => rest);
}

// --- Costul indecșilor la import ---

/**
 * Variantele măsurate la import: fără indecși, apoi indecșii migrării 009 adăugați pe rând (aceleași
 * nume și coloane ca în migrare), ca să se vadă costul fiecăruia, nu doar al întregului set.
 */
export const IMPORT_VARIANTS = Object.freeze([
  { name: 'fara-indecsi', label: 'Fără indecși', ddl: [] },
  {
    name: 'acoperitor',
    label: '+ (session_id, discipline_id, value)',
    ddl: [
      'CREATE INDEX grades_session_discipline_value_idx ON grades (session_id, discipline_id, value)',
    ],
  },
  {
    name: 'acoperitor-value',
    label: '+ (session_id, value)',
    ddl: [
      'CREATE INDEX grades_session_discipline_value_idx ON grades (session_id, discipline_id, value)',
      'CREATE INDEX grades_session_value_idx ON grades (session_id, value)',
    ],
  },
  {
    name: 'migrarea-009',
    label: '+ (session_id, exam_date): migrarea 009 completă',
    migration: true,
  },
]);

const FINAL_STATUSES = new Set([
  IMPORT_STATUS.COMPLETED,
  IMPORT_STATUS.FAILED,
  IMPORT_STATUS.CANCELLED,
]);

async function waitForFinal(models, id, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const imp = await models.Import.findByPk(id);
    if (FINAL_STATUSES.has(imp.status)) return imp;
    if (Date.now() > deadline)
      throw new Error(`Importul ${id} nu s-a încheiat în ${timeoutMs} ms.`);
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

/** Un import complet prin workerul real, pe o copie a bazei seed; întoarce duratele fazelor. */
async function timedImport({ pristine, workDir, csvPath, csvText, rows, variant, run }) {
  const storage = path.join(workDir, `import-${variant.name}-${run}.sqlite`);
  await copyFile(pristine, storage);
  const uploadDir = path.join(workDir, 'uploads');
  const config = loadConfig({
    NODE_ENV: 'development',
    JWT_SECRET: 'bench-dbp-secret-bench-dbp-secret-0123',
    DATABASE_PATH: storage,
    UPLOAD_DIR: uploadDir,
    UPLOAD_TMP_DIR: path.join(workDir, 'tmp'),
    POLL_INTERVAL_MS: '20',
    NOTIFY_URL: 'http://127.0.0.1:9/notifications',
    NOTIFY_TIMEOUT_MS: '100',
  });
  const db = createDatabase({ storage });
  const stop = new AbortController();
  let running;
  try {
    await setQueryIndexes(db.sequelize, Boolean(variant.migration));
    for (const sql of variant.ddl ?? []) await db.sequelize.query(sql);
    const [admin] = await db.sequelize.query(`SELECT id FROM users WHERE role = 'ADMIN' LIMIT 1`, {
      type: QueryTypes.SELECT,
    });
    const imp = await db.models.Import.create({
      uploaderId: admin.id,
      originalFilename: path.basename(csvPath),
      storedPath: path.basename(csvPath),
      fileSize: Buffer.byteLength(csvText),
      fileHash: hash(csvText),
      idempotencyKey: randomUUID(),
      delimiter: ',',
      status: IMPORT_STATUS.QUEUED,
      totalRows: rows,
      availableAt: new Date(),
    });
    const started = performance.now();
    running = runWorker({ db, config, logger: silentLogger, stop: stop.signal });
    const done = await waitForFinal(db.models, imp.id, 600_000);
    const wallMs = performance.now() - started;
    if (done.status !== IMPORT_STATUS.COMPLETED || done.appliedRows !== rows) {
      throw new Error(
        `Importul de măsurare a ieșit ${done.status} cu ${done.appliedRows}/${rows} note aplicate.`,
      );
    }
    return {
      variant: variant.name,
      variantLabel: variant.label,
      run,
      validationMs: done.validatedAt - done.startedAt,
      applyMs: done.finishedAt - done.validatedAt,
      totalMs: done.finishedAt - done.startedAt,
      wallMs: Math.round(wallMs),
    };
  } finally {
    stop.abort();
    await running;
    await db.close();
  }
}

async function runImportCost({ pristine, workDir, seed, importRows, importRuns, log }) {
  const catalogDb = createDatabase({ storage: pristine });
  let catalog;
  try {
    catalog = await loadCatalog(catalogDb.sequelize);
  } finally {
    await catalogDb.close();
  }
  // Chei noi, toate valide: fiecare rând ajunge în aplicare (inserare + actualizarea indecșilor).
  const { text } = generateCsv({
    catalog,
    today: todayInBucharest(),
    seed,
    rows: importRows,
    errorRate: 0,
    partition: '4/12',
  });
  const uploadDir = path.join(workDir, 'uploads');
  await mkdir(uploadDir, { recursive: true });
  const csvPath = path.join(uploadDir, 'bench-import.csv');
  await writeFile(csvPath, text);

  const results = [];
  // Variantele alternează în fiecare rundă, ca încălzirea discului să nu favorizeze una singură.
  for (let run = 1; run <= importRuns; run += 1) {
    for (const variant of IMPORT_VARIANTS) {
      const result = await timedImport({
        pristine,
        workDir,
        csvPath,
        csvText: text,
        rows: importRows,
        variant,
        run,
      });
      results.push(result);
      log(`Import ${importRows} rânduri ${variant.name.padEnd(16)} #${run}: ${result.totalMs} ms`);
    }
  }
  return results;
}

// --- Totul ---

/**
 * @param {object} options
 * @param {string} options.workDir director temporar (baza și fișierele benchmark-ului)
 * @param {number} [options.seed] @param {number} [options.grades] @param {number} [options.students]
 * @param {number} [options.runs] rulări cronometrate per măsurătoare (după una de încălzire)
 * @param {number} [options.historyImports] @param {number} [options.errorRows]
 * @param {number} [options.importRows] @param {number} [options.importRuns] 0 = fără măsurarea importului
 * @param {(message: string) => void} [options.log]
 */
export async function runDbpBench({
  workDir,
  seed = 42,
  grades = 200_000,
  students,
  runs = 20,
  historyImports = 300,
  errorRows = 60_000,
  importRows = 100_000,
  importRuns = 3,
  log = () => {},
}) {
  await mkdir(workDir, { recursive: true });
  const storage = path.join(workDir, 'bench.sqlite');
  const pristine = path.join(workDir, 'seed.sqlite');

  log(`Seed ${seed}, ${grades} note → ${storage}`);
  await runSeed({
    storage,
    seed,
    grades,
    students: students ?? SEED_DEFAULTS.students,
    bcryptCost: 4,
  });
  {
    // Copia curată (fără datele E2/E3), pentru importurile de măsurare.
    const db = createDatabase({ storage });
    await db.sequelize.query('PRAGMA wal_checkpoint(TRUNCATE)');
    await db.close();
    await copyFile(storage, pristine);
  }

  const db = createDatabase({ storage });
  const plans = {};
  try {
    const { sequelize } = db;
    const meta = await machineInfo(sequelize);
    const errorsImportId = await seedBenchData(sequelize, { historyImports, errorRows });
    const [scope] = await sequelize.query(
      `SELECT s.id AS sessionId,
              (SELECT COUNT(*) FROM grades g WHERE g.session_id = s.id) AS sessionGrades,
              (SELECT id FROM users WHERE role = 'ADMIN' ORDER BY id LIMIT 1) AS adminId
         FROM sessions s WHERE s.code = :code`,
      { type: QueryTypes.SELECT, replacements: { code: BENCH_SESSION } },
    );
    // Disciplina pentru R2 / R3: cea mai „populată” din sesiune (cazul cel mai greu).
    const [discipline] = await sequelize.query(
      `SELECT g.discipline_id AS id, d.professor_id AS professorId, COUNT(*) AS n
         FROM grades g JOIN disciplines d ON d.id = g.discipline_id
        WHERE g.session_id = :sessionId
        GROUP BY g.discipline_id ORDER BY n DESC, g.discipline_id LIMIT 1`,
      { type: QueryTypes.SELECT, replacements: { sessionId: scope.sessionId } },
    );
    const benchScope = {
      ...scope,
      disciplineId: discipline.id,
      professorId: discipline.professorId,
      disciplineGrades: discipline.n,
    };
    const [{ total }] = await sequelize.query('SELECT COUNT(*) AS total FROM grades', {
      type: QueryTypes.SELECT,
    });
    Object.assign(meta, {
      seed,
      grades: total,
      session: BENCH_SESSION,
      sessionGrades: scope.sessionGrades,
      disciplineGrades: discipline.n,
      runs,
      warmup: 1,
      pageSize: PAGE_SIZE,
      historyImports,
      errorRows,
      queryIndexes: [...QUERY_INDEX_NAMES],
    });

    const e1 = await runE1(sequelize, benchScope, { runs, plans, log });
    const e2 = [];
    for (const indexes of [false, true]) {
      await setQueryIndexes(sequelize, indexes);
      e2.push(...(await runE2Catalog(db, benchScope, { runs, plans, log, indexes })));
    }
    e2.push(...(await runE2Errors(db, errorsImportId, errorRows, { runs, plans, log })));
    const e3 = await runE3(db, benchScope, { runs, log });

    const importCost =
      importRuns > 0
        ? await runImportCost({ pristine, workDir, seed, importRows, importRuns, log })
        : [];
    meta.importRows = importRows;
    meta.importRuns = importRuns;

    return { meta, e1, e2, e3, importCost, plans };
  } finally {
    await db.close();
  }
}
