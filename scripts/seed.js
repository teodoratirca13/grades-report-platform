// Recreează baza de dezvoltare de la zero (migrări + date deterministe).
// Utilizare: npm run seed -- --seed 42 --grades 200000 [--students 8000]
import { parseArgs } from 'node:util';
import { loadConfigOrExit } from '../server/src/config/index.js';
import { DEFAULTS } from './lib/seed-data.js';
import { runSeed } from './lib/run-seed.js';

function integerOption(values, name) {
  const raw = values[name];
  if (raw === undefined) return DEFAULTS[name];
  const value = Number(raw);
  if (!Number.isInteger(value)) {
    console.error(`--${name} trebuie să fie un număr întreg (primit: ${raw}).`);
    process.exit(1);
  }
  return value;
}

const { values } = parseArgs({
  options: {
    seed: { type: 'string' },
    grades: { type: 'string' },
    students: { type: 'string' },
  },
});

const config = loadConfigOrExit();
if (config.isProduction) {
  console.error('Seed-ul șterge baza de date: nu rulează cu NODE_ENV=production.');
  process.exit(1);
}

const options = {
  seed: integerOption(values, 'seed'),
  grades: integerOption(values, 'grades'),
  students: integerOption(values, 'students'),
};

const started = Date.now();
console.log(`Seed ${JSON.stringify(options)} → ${config.databasePath}`);
try {
  await runSeed({ storage: config.databasePath, ...options, log: (m) => console.log(m) });
  console.log(`Gata în ${((Date.now() - started) / 1000).toFixed(1)} s.`);
} catch (error) {
  console.error(error instanceof RangeError ? error.message : error);
  process.exit(1);
}
