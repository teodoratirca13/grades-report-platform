// Punctul de intrare al bazei de date, folosit de server, worker, scripturi și teste.
import { createSequelize } from './connection.js';
import { initModels } from './models/index.js';

export { migrateUp } from './migrate.js';
export { toSqlDate } from './sql-date.js';
export { inWriteTransaction, withImmediateTransaction } from './transaction.js';

/**
 * @param {object} options
 * @param {string} options.storage calea fișierului SQLite
 * @param {false|Function} [options.logging]
 */
export function createDatabase({ storage, logging = false }) {
  const sequelize = createSequelize({ storage, logging });
  const models = initModels(sequelize);
  return { sequelize, models, close: () => sequelize.close() };
}
