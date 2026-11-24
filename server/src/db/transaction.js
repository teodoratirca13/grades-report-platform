// Tranzacții de scriere: ÎNTOTDEAUNA IMMEDIATE (capcana C2).
// O tranzacție DEFERRED ia lock-ul de scriere abia la prima scriere; dacă între timp alt proces a
// scris, SQLite întoarce imediat SQLITE_BUSY, fără să respecte busy_timeout. IMMEDIATE așteaptă
// lock-ul de la început, cel mult busy_timeout (5 s).
import { Transaction } from 'sequelize';

const { IMMEDIATE } = Transaction.TYPES;

export class TransactionTypeError extends Error {
  constructor(type) {
    super(`Tranzacțiile de scriere trebuie să fie IMMEDIATE (primit: ${type ?? 'necunoscut'}).`);
    this.name = 'TransactionTypeError';
  }
}

// Tranzacțiile de scriere ale aceluiași proces rulează UNA CÂTE UNA (coadă per instanță Sequelize).
//
// De ce: driverul sqlite3 execută fiecare instrucțiune pe un fir din thread pool-ul libuv (4 fire
// implicit). Un BEGIN IMMEDIATE care așteaptă lock-ul ocupă un fir cât timp așteaptă (busy_timeout,
// până la 5 s). Cu 5 tranzacții simultane (ex. 5 uploaduri în paralel), 4 fire așteaptă lock-ul, iar
// tranzacția care îl deține nu mai găsește fir liber pentru COMMIT: totul stă până expiră
// busy_timeout, apoi SQLITE_BUSY. Cu coada, în proces așteaptă promisiuni, nu fire; între procese
// (API și worker) rămâne busy_timeout, care ține ocupat cel mult un fir per proces.
const writeQueues = new WeakMap();

function enqueueWrite(sequelize, run) {
  const previous = writeQueues.get(sequelize) ?? Promise.resolve();
  const result = previous.then(run);
  // Următoarea tranzacție așteaptă încheierea acesteia, indiferent dacă reușește sau eșuează.
  writeQueues.set(
    sequelize,
    result.then(
      () => undefined,
      () => undefined,
    ),
  );
  return result;
}

/**
 * Rulează `work(transaction)` într-o tranzacție IMMEDIATE nouă (commit / rollback automat), după ce
 * se încheie tranzacțiile de scriere deja pornite din acest proces.
 *
 * Atenție: în `work` nu se deschide altă tranzacție cu withImmediateTransaction (ar aștepta după cea
 * curentă la nesfârșit); se transmite `transaction` mai departe (vezi inWriteTransaction).
 */
export function withImmediateTransaction(sequelize, work) {
  return enqueueWrite(sequelize, () => sequelize.transaction({ type: IMMEDIATE }, work));
}

/**
 * Folosește tranzacția primită (de ex. lotul workerului, în care se face și tranziția de stare)
 * sau deschide una IMMEDIATE nouă. O tranzacție primită care nu e IMMEDIATE e refuzată.
 */
export async function inWriteTransaction(sequelize, transaction, work) {
  if (!transaction) return withImmediateTransaction(sequelize, work);
  if (transaction.options?.type !== IMMEDIATE) {
    throw new TransactionTypeError(transaction.options?.type);
  }
  return work(transaction);
}
