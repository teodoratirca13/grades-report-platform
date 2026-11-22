// Generează fișiere CSV de test pe baza catalogului din baza de date (rulează întâi `npm run seed`).
//
// Un fișier:
//   npm run csv -- --rows 1000 --error-rate 0.03 --delimiter semicolon --partition 2/5 \
//                  [--professor profesor1@catalog.test] [--seed 42] [--bom] [--crlf] [--out f.csv]
// Setul standard (valid, 3%, 10%, ambele separatoare, 5 partiții disjuncte, unul pentru profesor):
//   npm run csv -- --samples
//
// Lângă fiecare fișier se scrie `<nume>.expected.json`: câte rânduri sunt invalide și ce cod de
// eroare trebuie să dea workerul pe fiecare (pentru teste).
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { ROOT_DIR, loadConfigOrExit } from '../server/src/config/index.js';
import { createDatabase } from '../server/src/db/index.js';
import { generateCsv, todayInBucharest } from './lib/csv-generator.js';
import { loadCatalog } from './lib/load-catalog.js';

const DEFAULT_DIR = path.join(ROOT_DIR, 'data', 'csv');

const DELIMITERS = { comma: ',', ',': ',', semicolon: ';', ';': ';' };

function fail(message) {
  console.error(message);
  process.exit(1);
}

function numberOption(raw, name, fallback) {
  if (raw === undefined) return fallback;
  const value = Number(raw);
  if (!Number.isFinite(value)) fail(`--${name} trebuie să fie un număr (primit: ${raw}).`);
  return value;
}

/** Fișierele din setul standard. */
function sampleSpecs(professorEmail) {
  const specs = [
    { name: 'valid-virgula', rows: 1000, errorRate: 0, delimiter: ',' },
    {
      name: 'valid-punct-virgula',
      rows: 1000,
      errorRate: 0,
      delimiter: ';',
      bom: true,
      crlf: true,
    },
    { name: 'erori-3', rows: 1000, errorRate: 0.03, delimiter: ',' },
    { name: 'erori-10', rows: 1000, errorRate: 0.1, delimiter: ';' },
    { name: 'mare-100k', rows: 100_000, errorRate: 0.01, delimiter: ',' },
  ];
  for (let k = 1; k <= 5; k += 1) {
    specs.push({ name: `partitie-${k}-din-5`, rows: 2000, errorRate: 0.02, partition: `${k}/5` });
  }
  if (professorEmail) {
    specs.push({ name: 'profesor', rows: 500, errorRate: 0.04, delimiter: ';', professorEmail });
  }
  return specs;
}

async function writeOne(file, result) {
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, result.text, 'utf8');
  await writeFile(
    file.replace(/\.csv$/i, '') + '.expected.json',
    `${JSON.stringify(result.expected, null, 2)}\n`,
  );
  const { totalRows, invalidRows } = result.expected;
  console.log(`${path.relative(ROOT_DIR, file)}: ${totalRows} rânduri, ${invalidRows} invalide`);
}

const { values } = parseArgs({
  options: {
    rows: { type: 'string' },
    'error-rate': { type: 'string' },
    delimiter: { type: 'string' },
    partition: { type: 'string' },
    professor: { type: 'string' },
    seed: { type: 'string' },
    out: { type: 'string' },
    bom: { type: 'boolean' },
    crlf: { type: 'boolean' },
    samples: { type: 'boolean' },
  },
});

const config = loadConfigOrExit();
const db = createDatabase({ storage: config.databasePath });
try {
  const catalog = await loadCatalog(db.sequelize);
  if (catalog.students.length === 0) fail('Catalogul e gol: rulează întâi `npm run seed`.');
  const today = todayInBucharest();
  const seed = numberOption(values.seed, 'seed', 42);

  if (values.samples) {
    const professorEmail = values.professor ?? catalog.disciplines[0]?.professorEmail ?? null;
    for (const spec of sampleSpecs(professorEmail)) {
      const { name, ...options } = spec;
      const result = generateCsv({ catalog, today, seed, ...options });
      await writeOne(path.join(DEFAULT_DIR, `${name}.csv`), result);
    }
  } else {
    const delimiter = DELIMITERS[values.delimiter ?? ','];
    if (!delimiter) fail('--delimiter acceptă comma / semicolon (sau , / ;).');
    const options = {
      catalog,
      today,
      seed,
      rows: numberOption(values.rows, 'rows', 1000),
      errorRate: numberOption(values['error-rate'], 'error-rate', 0),
      delimiter,
      partition: values.partition ?? '1/1',
      professorEmail: values.professor ?? null,
      bom: values.bom ?? false,
      crlf: values.crlf ?? false,
    };
    const result = generateCsv(options);
    const pct = Math.round(options.errorRate * 100);
    const name = `note-${options.rows}-erori${pct}-p${options.partition.replace('/', 'din')}.csv`;
    await writeOne(path.resolve(values.out ?? path.join(DEFAULT_DIR, name)), result);
  }
} catch (error) {
  if (error instanceof RangeError) fail(error.message);
  throw error;
} finally {
  await db.close();
}
