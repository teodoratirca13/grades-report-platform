// Conexiunea Sequelize pe SQLite.
//
// Capcana C1: SQLite are cheile străine dezactivate implicit. Sequelize (dialectul sqlite) deschide
// o conexiune nouă pentru fiecare tranzacție, deci setările de mai jos se aplică pe FIECARE
// conexiune nouă, nu o singură dată la pornire.
//
// Capcana C2: tranzacțiile implicite (DEFERRED) dau SQLITE_BUSY imediat când mai mulți scriitori
// lucrează în paralel. Tipul implicit al tranzacțiilor e IMMEDIATE; vezi și ./transaction.js.
import { Sequelize, Transaction } from 'sequelize';

export const SQLITE_PRAGMAS = Object.freeze([
  'PRAGMA foreign_keys = ON',
  'PRAGMA journal_mode = WAL',
  'PRAGMA busy_timeout = 5000',
  'PRAGMA synchronous = NORMAL',
]);

const PRAGMAS_APPLIED = Symbol('catalog.pragmasApplied');

function exec(connection, sql) {
  return new Promise((resolve, reject) => {
    connection.exec(sql, (error) => (error ? reject(error) : resolve()));
  });
}

/**
 * Creează instanța Sequelize.
 * @param {object} options
 * @param {string} options.storage calea fișierului SQLite (sau ':memory:')
 * @param {false|Function} [options.logging] funcția de logging a Sequelize (implicit dezactivat)
 */
export function createSequelize({ storage, logging = false }) {
  const sequelize = new Sequelize({
    dialect: 'sqlite',
    storage,
    logging,
    transactionType: Transaction.TYPES.IMMEDIATE,
    define: {
      underscored: true,
    },
  });

  const manager = sequelize.connectionManager;
  const getConnection = manager.getConnection.bind(manager);
  manager.getConnection = async (options) => {
    const connection = await getConnection(options);
    if (!connection[PRAGMAS_APPLIED]) {
      // Fiecare PRAGMA separat: busy_timeout trebuie să fie activ înainte de journal_mode, care
      // poate avea nevoie de lock dacă altă conexiune scrie în același moment.
      const [foreignKeys, journalMode, busyTimeout, synchronous] = SQLITE_PRAGMAS;
      for (const pragma of [busyTimeout, foreignKeys, synchronous, journalMode]) {
        await exec(connection, pragma);
      }
      connection[PRAGMAS_APPLIED] = true;
    }
    return connection;
  };

  return sequelize;
}
