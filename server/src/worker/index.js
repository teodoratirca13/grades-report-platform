import { loadConfigOrExit } from '../config/index.js';
import { createDatabase } from '../db/index.js';
import { createLogger } from '../logger.js';
import { runWorker } from './run-worker.js';

const config = loadConfigOrExit();
const logger = createLogger({ level: config.logLevel });
const db = createDatabase({ storage: config.databasePath });
const stop = new AbortController();
const shutdown = () => stop.abort();
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

try {
  await db.sequelize.authenticate();
  await runWorker({ db, config, logger, stop: stop.signal });
} catch (error) {
  logger.fatal('Workerul nu poate continua.', { error });
  process.exitCode = 1;
} finally {
  process.off('SIGINT', shutdown);
  process.off('SIGTERM', shutdown);
  await db.close();
}
