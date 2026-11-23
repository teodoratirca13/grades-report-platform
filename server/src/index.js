// Punctul de intrare al serverului: npm run dev (cu repornire la modificări) sau npm start.
import { loadConfigOrExit } from './config/index.js';
import { createApp } from './api/app.js';
import { createDatabase } from './db/index.js';
import { createMigrator } from './db/migrate.js';
import { createLogger } from './logger.js';

const config = loadConfigOrExit();
const logger = createLogger({ level: config.logLevel });
const db = createDatabase({ storage: config.databasePath });

const pending = await createMigrator(db.sequelize).pending();
if (pending.length > 0) {
  logger.fatal('Baza de date nu are toate migrările: rulează `npm run migrate`.', {
    pending: pending.map((m) => m.name),
  });
  await db.close();
  process.exit(1);
}

const app = createApp({ config, db, logger });
const server = app.listen(config.port, () => {
  logger.info(`API pornit pe http://localhost:${config.port}/api`, {
    env: config.env,
    database: config.databasePath,
  });
});

let stopping = false;
async function shutdown(signal) {
  if (stopping) return;
  stopping = true;
  logger.info(`Oprire (${signal})…`);
  server.close(async () => {
    await db.close();
    process.exit(0);
  });
  // Conexiunile keep-alive nu trebuie să țină procesul pornit la nesfârșit.
  setTimeout(() => process.exit(1), 10_000).unref();
  server.closeIdleConnections();
}

process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
