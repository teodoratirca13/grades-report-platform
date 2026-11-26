// Migrările bazei de date (decizia D13): Umzug, cu migrări scrise ca module ES.
// Rulare: npm run migrate          (aplică migrările noi)
//         npm run migrate -- down  (anulează ultima migrare)
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { SequelizeStorage, Umzug } from 'umzug';

const MIGRATIONS_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), 'migrations');

export function createMigrator(sequelize, { logger = undefined } = {}) {
  return new Umzug({
    migrations: {
      glob: ['*.js', { cwd: MIGRATIONS_DIR }],
      resolve: ({ name, path: file, context }) => ({
        name,
        up: async () => (await import(pathToFileURL(file).href)).up({ context }),
        down: async () => (await import(pathToFileURL(file).href)).down({ context }),
      }),
    },
    context: sequelize.getQueryInterface(),
    storage: new SequelizeStorage({ sequelize, tableName: 'schema_migrations' }),
    logger,
  });
}

/** Aplică toate migrările noi. */
export async function migrateUp(sequelize, options) {
  return createMigrator(sequelize, options).up();
}

async function main() {
  const { loadConfigOrExit } = await import('../config/index.js');
  const { createSequelize } = await import('./connection.js');
  const config = loadConfigOrExit();
  const sequelize = createSequelize({ storage: config.databasePath });
  try {
    const migrator = createMigrator(sequelize, { logger: console });
    if (process.argv[2] === 'down') await migrator.down();
    else await migrator.up();
    console.log(`Baza de date: ${config.databasePath}`);
  } finally {
    await sequelize.close();
  }
}

// Rulat direct (`node migrate.js`), nu importat; process.argv[1] lipsește la `node -e` sau în REPL.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(error);
    process.exit(1);
  });
}
