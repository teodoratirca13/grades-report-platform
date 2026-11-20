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

/** Rulează `work(transaction)` într-o tranzacție IMMEDIATE nouă (commit / rollback automat). */
export function withImmediateTransaction(sequelize, work) {
  return sequelize.transaction({ type: IMMEDIATE }, work);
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
