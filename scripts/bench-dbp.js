// Benchmark-ul pachetului DBP: experimentele E1–E3 și costul indecșilor la import.
//
//   npm run bench:dbp
//   npm run bench:dbp -- --runs 20 --grades 200000 --seed 42 --import-runs 3 --out docs/packages/dbp
//
// Lucrează pe o bază PROPRIE, într-un director temporar (baza de dezvoltare nu e atinsă). Rezultatele
// și planurile EXPLAIN QUERY PLAN ajung în docs/packages/dbp/ (vezi scripts/lib/bench/report.js).
// Durează câteva minute: 200.000 de note, 20 de rulări pe măsurătoare și 6 importuri de 100.000.
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { ROOT_DIR } from '../server/src/config/index.js';
import { runDbpBench } from './lib/bench/dbp-bench.js';
import { writeResults } from './lib/bench/report.js';
import { keepAwake } from './lib/keep-awake.js';

function integer(values, name, fallback, min = 0) {
  if (values[name] === undefined) return fallback;
  const value = Number(values[name]);
  if (!Number.isInteger(value) || value < min) {
    console.error(`--${name} trebuie să fie un întreg ≥ ${min} (primit: ${values[name]}).`);
    process.exit(1);
  }
  return value;
}

const { values } = parseArgs({
  options: {
    seed: { type: 'string' },
    grades: { type: 'string' },
    runs: { type: 'string' },
    'import-rows': { type: 'string' },
    'import-runs': { type: 'string' },
    out: { type: 'string' },
    keep: { type: 'boolean' },
  },
});

const options = {
  seed: integer(values, 'seed', 42),
  grades: integer(values, 'grades', 200_000, 1),
  runs: integer(values, 'runs', 20, 1),
  importRows: integer(values, 'import-rows', 100_000, 1),
  importRuns: integer(values, 'import-runs', 3),
};
const outDir = path.resolve(ROOT_DIR, values.out ?? 'docs/packages/dbp');
const workDir = await mkdtemp(path.join(tmpdir(), 'catalog-bench-dbp-'));

// Un sleep al sistemului în mijlocul măsurătorii ar strica mediana și p95 (vezi lib/keep-awake.js).
const awake = keepAwake();
if (awake.active) console.log('Sistemul e ținut treaz cât rulează benchmark-ul (caffeinate).');

const started = Date.now();
try {
  const results = await runDbpBench({ workDir, ...options, log: (line) => console.log(line) });
  await writeResults(outDir, results);
  console.log(
    `\nGata în ${((Date.now() - started) / 1000).toFixed(0)} s. Rezultate: ${path.relative(ROOT_DIR, outDir)}/results.md`,
  );
} finally {
  awake.stop();
  if (values.keep) console.log(`Baza benchmark-ului a rămas în ${workDir}`);
  else await rm(workDir, { recursive: true, force: true });
}
