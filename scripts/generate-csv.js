// Generează fișiere CSV de test pe baza catalogului din baza de date (rulează întâi `npm run seed`).
//
// Un fișier:
//   npm run csv -- --rows 1000 --error-rate 0.03 --delimiter semicolon --partition 2/5 \
//                  [--professor profesor1@catalog.test] [--seed 42] [--bom] [--crlf] [--out f.csv]
// Setul standard (valid, 3%, 10%, ambele separatoare, 5 partiții, unul pentru profesor), fiecare
// fișier pe partiția lui din SAMPLE_PARTITIONS, deci cu chei disjuncte:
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

/**
 * Numărul de partiții din care setul standard își ia cheile. Fiecare fișier are partiția LUI, deci
 * cheile rândurilor valide sunt disjuncte între fișiere: setul se poate importa integral pe aceeași
 * bază, în orice ordine, fără GRADE_CONFLICT în plus față de .expected.json.
 *
 * 12 e cel mai mare număr la care mare-100k încape: cu seed-ul implicit (--grades 200000) sunt
 * 8.000 × 60 × 3 − 200.000 = 1.240.000 de chei libere, deci 103.333 pe partiție (≥ 100.000).
 * Se folosesc 10 partiții (1–10); 11 și 12 rămân libere pentru fișiere generate separat.
 */
const SAMPLE_PARTITIONS = 12;

const sample = (k) => `${k}/${SAMPLE_PARTITIONS}`;

/** Fișierele din setul standard. */
function sampleSpecs(professorEmail) {
  // Excepție intenționată: valid-virgula și valid-punct-virgula au ACEEAȘI partiție și aceleași
  // opțiuni (în afară de format), deci aceleași chei și note. Importate unul după altul, al doilea
  // trebuie să iasă COMPLETED cu toate rândurile „deja prezent” (skipped_rows, decizia D1).
  const specs = [
    { name: 'valid-virgula', rows: 1000, errorRate: 0, delimiter: ',', partition: sample(1) },
    {
      name: 'valid-punct-virgula',
      rows: 1000,
      errorRate: 0,
      delimiter: ';',
      bom: true,
      crlf: true,
      partition: sample(1),
    },
    { name: 'erori-3', rows: 1000, errorRate: 0.03, delimiter: ',', partition: sample(2) },
    { name: 'erori-10', rows: 1000, errorRate: 0.1, delimiter: ';', partition: sample(3) },
    { name: 'mare-100k', rows: 100_000, errorRate: 0.01, delimiter: ',', partition: sample(4) },
  ];
  // Scenariul ASY cu 5 importuri simultane: partiții 5–9.
  for (let k = 1; k <= 5; k += 1) {
    specs.push({
      name: `partitie-${k}-din-5`,
      rows: 2000,
      errorRate: 0.02,
      partition: sample(4 + k),
    });
  }
  if (professorEmail) {
    specs.push({
      name: 'profesor',
      rows: 500,
      errorRate: 0.04,
      delimiter: ';',
      professorEmail,
      partition: sample(10),
    });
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
