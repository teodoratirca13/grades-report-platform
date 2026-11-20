// Serviciul de stări al importului (Contracte → „Ciclul de viață al importului”).
// TOATE tranzițiile T1–T11 trec pe aici, atât din API, cât și din worker.
//
// Regula de bază: fiecare tranziție e un singur UPDATE cu starea de plecare în WHERE
// (WHERE id = ? AND status = ?). Dacă nu se modifică niciun rând, altcineva a schimbat starea între
// timp și operația e refuzată cu INVALID_TRANSITION. Așa se rezolvă cursele dintre API și worker.
//
// Tranzițiile workerului (T4, T5, T7, T8) verifică și worker_id, ca un worker care a pierdut jobul
// să nu mai scrie nimic. Toate primesc opțional `transaction` (lotul curent al workerului, care
// trebuie să fie IMMEDIATE); fără ea, deschid singure o tranzacție IMMEDIATE.
import { Op, QueryTypes } from 'sequelize';
import {
  ACTIVE_IMPORT_STATUSES,
  CANCELLABLE_IMPORT_STATUSES,
  FAILURE_CODE,
  IMPORT_STATUS,
  NOTIFICATION_STATUS,
  RETRYABLE_FAILURE_CODES,
  ROLE,
} from '@catalog/shared/constants.js';
import { toSqlDate } from '../db/sql-date.js';
import { inWriteTransaction, withImmediateTransaction } from '../db/transaction.js';
import { InvalidTransitionError, NotFoundError, NotRetryableError } from '../errors.js';
import { buildNotificationPayload } from './notification-payload.js';

const { QUEUED, VALIDATING, APPLYING, COMPLETED, FAILED, CANCELLED } = IMPORT_STATUS;

/** Contoarele pe care workerul le poate scrie odată cu o tranziție (valori absolute). */
export const IMPORT_COUNTERS = Object.freeze([
  'processedRows',
  'validationCheckpoint',
  'applyCheckpoint',
  'validRows',
  'invalidRows',
  'skippedRows',
  'appliedRows',
  'errorCount',
]);

const VALIDATION_FAILURE_CODES = Object.freeze([
  FAILURE_CODE.VALIDATION_THRESHOLD_EXCEEDED,
  FAILURE_CODE.MALFORMED_CSV,
  FAILURE_CODE.FILE_NOT_FOUND,
]);

const RELEASED_LEASE = Object.freeze({ workerId: null, leaseUntil: null });

// --- Reguli pure, folosite și pentru câmpurile calculate din răspuns (canCancel / canRetry) ---

/** Proprietarul importului sau un admin. */
export function hasImportRights(imp, user) {
  return Boolean(user) && (user.role === ROLE.ADMIN || imp.uploaderId === user.id);
}

export function canCancel(imp, user) {
  return CANCELLABLE_IMPORT_STATUSES.includes(imp.status) && hasImportRights(imp, user);
}

export function canRetry(imp, user) {
  return (
    imp.status === FAILED &&
    RETRYABLE_FAILURE_CODES.includes(imp.failureCode) &&
    hasImportRights(imp, user)
  );
}

function pickCounters(counters = {}) {
  const unknown = Object.keys(counters).filter((key) => !IMPORT_COUNTERS.includes(key));
  if (unknown.length > 0) {
    throw new TypeError(`Contoare necunoscute pentru import: ${unknown.join(', ')}`);
  }
  return counters;
}

/**
 * @param {object} deps
 * @param {import('sequelize').Sequelize} deps.sequelize
 * @param {object} deps.models modelele din createDatabase()
 */
export function createImportStateService({ sequelize, models }) {
  const { Import, Grade, RowError, Notification } = models;

  /** UPDATE … WHERE id = ? AND <condiție>; aruncă INVALID_TRANSITION dacă nu modifică nimic. */
  async function guardedUpdate({ id, where, values, now, transaction, from, to }) {
    const [count] = await Import.update(
      { ...values, updatedAt: now },
      { where: { id, ...where }, transaction, silent: true },
    );
    if (count === 0) {
      const current = await Import.findByPk(id, { attributes: ['status'], transaction });
      if (!current) throw new NotFoundError('Importul nu există.');
      throw new InvalidTransitionError(current.status ?? from, to);
    }
    return Import.findByPk(id, { transaction });
  }

  /** Notificarea de la stările finale, scrisă în aceeași tranzacție cu tranziția. */
  function createNotification(imp, now, transaction) {
    return Notification.create(
      {
        importId: imp.id,
        runNumber: imp.runNumber,
        status: NOTIFICATION_STATUS.PENDING,
        payload: buildNotificationPayload(imp),
        attempts: 0,
        nextAttemptAt: now,
      },
      { transaction },
    );
  }

  async function finish(imp, now, transaction) {
    await createNotification(imp, now, transaction);
    return imp;
  }

  // --- T1: API, la upload ---

  /**
   * T1 — creează importul în QUEUED. Verificările fișierului (extensie, mărime, antet, rânduri)
   * le face API-ul înainte. O cursă pe același fișier ajunge aici ca UniqueConstraintError.
   */
  async function createQueued(fields, { now = new Date(), transaction } = {}) {
    return inWriteTransaction(sequelize, transaction, async (t) => {
      const created = await Import.create(
        {
          uploaderId: fields.uploaderId,
          originalFilename: fields.originalFilename,
          storedPath: fields.storedPath,
          fileSize: fields.fileSize,
          fileHash: fields.fileHash,
          idempotencyKey: fields.idempotencyKey,
          delimiter: fields.delimiter,
          totalRows: fields.totalRows,
          status: QUEUED,
          availableAt: now,
          createdAt: now,
          updatedAt: now,
        },
        { transaction: t, silent: true },
      );
      // Recitit, ca valorile implicite din baza de date (contoare, NULL-uri) să fie prezente.
      return Import.findByPk(created.id, { transaction: t });
    });
  }

  // --- T2, T3, T6: worker, revendicare ---

  /**
   * T2 / T3 / T6 — revendică atomic următorul job disponibil (instrucțiunea din Contracte →
   * „Bucla workerului”). Întoarce importul revendicat sau null.
   * Momentele merg în SQL prin toSqlDate() (capcana C4).
   */
  async function claimNext({ workerId, leaseDurationMs, maxAttempts, now = new Date() }) {
    const leaseUntil = new Date(now.getTime() + leaseDurationMs);
    const rows = await sequelize.query(
      `UPDATE imports
          SET status      = CASE WHEN status = 'QUEUED' THEN 'VALIDATING' ELSE status END,
              worker_id   = :workerId,
              lease_until = :leaseUntil,
              attempts    = attempts + 1,
              started_at  = COALESCE(started_at, :now),
              updated_at  = :now
        WHERE id = (
          SELECT id FROM imports
           WHERE available_at <= :now
             AND attempts < :maxAttempts
             AND (status = 'QUEUED'
                  OR (status IN ('VALIDATING', 'APPLYING')
                      AND (lease_until IS NULL OR lease_until < :now)))
           ORDER BY created_at, id
           LIMIT 1
        )
      RETURNING id`,
      {
        replacements: {
          workerId,
          leaseUntil: toSqlDate(leaseUntil),
          now: toSqlDate(now),
          maxAttempts,
        },
        type: QueryTypes.SELECT,
      },
    );
    // Recitit prin model, ca datele să fie Date și cheile camelCase (RETURNING dă text brut).
    return rows.length > 0 ? Import.findByPk(rows[0].id) : null;
  }

  // --- T4, T5: worker, finalul validării ---

  /** T4 — VALIDATING → APPLYING. `counters` = valorile absolute ale ultimului lot de validare. */
  async function startApplying(id, { workerId, counters, now = new Date(), transaction }) {
    return inWriteTransaction(sequelize, transaction, (t) =>
      guardedUpdate({
        id,
        where: { status: VALIDATING, workerId },
        values: {
          ...pickCounters(counters),
          status: APPLYING,
          validatedAt: now,
          processedRows: 0,
          applyCheckpoint: 0,
        },
        now,
        transaction: t,
        from: VALIDATING,
        to: APPLYING,
      }),
    );
  }

  /** T5 — VALIDATING → FAILED (prag depășit, CSV corupt, fișier lipsă). Nicio notă nu există. */
  async function failValidation(
    id,
    { workerId, failureCode, failureMessage = null, counters, now = new Date(), transaction },
  ) {
    if (!VALIDATION_FAILURE_CODES.includes(failureCode)) {
      throw new TypeError(`Cod de eșec nepermis la validare: ${failureCode}`);
    }
    return inWriteTransaction(sequelize, transaction, async (t) => {
      const imp = await guardedUpdate({
        id,
        where: { status: VALIDATING, workerId },
        values: {
          ...pickCounters(counters),
          ...RELEASED_LEASE,
          status: FAILED,
          failureCode,
          failureMessage,
          finishedAt: now,
        },
        now,
        transaction: t,
        from: VALIDATING,
        to: FAILED,
      });
      return finish(imp, now, t);
    });
  }

  // --- T7, T8: worker, finalul aplicării ---

  /** T7 — APPLYING → COMPLETED, în aceeași tranzacție cu ultimul lot. */
  async function complete(id, { workerId, counters, now = new Date(), transaction }) {
    return inWriteTransaction(sequelize, transaction, async (t) => {
      const imp = await guardedUpdate({
        id,
        where: { status: APPLYING, workerId },
        values: {
          ...pickCounters(counters),
          ...RELEASED_LEASE,
          status: COMPLETED,
          finishedAt: now,
        },
        now,
        transaction: t,
        from: APPLYING,
        to: COMPLETED,
      });
      return finish(imp, now, t);
    });
  }

  /** T8 — APPLYING → FAILED (fișier lipsă). Șterge notele scrise de import, în aceeași tranzacție. */
  async function failApplying(
    id,
    {
      workerId,
      failureCode = FAILURE_CODE.FILE_NOT_FOUND,
      failureMessage = null,
      counters,
      now = new Date(),
      transaction,
    },
  ) {
    return inWriteTransaction(sequelize, transaction, async (t) => {
      const imp = await guardedUpdate({
        id,
        where: { status: APPLYING, workerId },
        values: {
          ...pickCounters(counters),
          ...RELEASED_LEASE,
          status: FAILED,
          failureCode,
          failureMessage,
          appliedRows: 0,
          finishedAt: now,
        },
        now,
        transaction: t,
        from: APPLYING,
        to: FAILED,
      });
      await Grade.destroy({ where: { importId: id }, transaction: t });
      return finish(imp, now, t);
    });
  }

  // --- T9: worker, curățenie la preluare ---

  /**
   * T9 — joburile VALIDATING / APPLYING cu lease expirat sau eliberat și attempts >= maxAttempts
   * trec în FAILED cu MAX_ATTEMPTS_EXCEEDED; dacă erau în APPLYING, notele lor se șterg.
   * Fiecare job într-o tranzacție separată. Întoarce importurile trecute în FAILED.
   */
  async function failExhausted({ maxAttempts, now = new Date() }) {
    const exhaustedWhere = {
      status: ACTIVE_IMPORT_STATUSES,
      attempts: { [Op.gte]: maxAttempts },
      [Op.or]: [{ leaseUntil: null }, { leaseUntil: { [Op.lt]: now } }],
    };
    const candidates = await Import.findAll({
      attributes: ['id', 'status'],
      where: exhaustedWhere,
      order: [['id', 'ASC']],
    });

    const failed = [];
    for (const candidate of candidates) {
      const imp = await withImmediateTransaction(sequelize, async (t) => {
        const [count] = await Import.update(
          {
            ...RELEASED_LEASE,
            status: FAILED,
            failureCode: FAILURE_CODE.MAX_ATTEMPTS_EXCEEDED,
            failureMessage: `Importul a eșuat de ${maxAttempts} ori la rând.`,
            finishedAt: now,
            updatedAt: now,
            ...(candidate.status === APPLYING ? { appliedRows: 0 } : {}),
          },
          {
            where: { ...exhaustedWhere, id: candidate.id, status: candidate.status },
            transaction: t,
            silent: true,
          },
        );
        if (count === 0) return null; // preluat sau anulat între timp
        if (candidate.status === APPLYING) {
          await Grade.destroy({ where: { importId: candidate.id }, transaction: t });
        }
        return finish(await Import.findByPk(candidate.id, { transaction: t }), now, t);
      });
      if (imp) failed.push(imp);
    }
    return failed;
  }

  // --- T10, T11: API, la cererea proprietarului sau a unui admin ---

  /** Citește importul pentru o acțiune a utilizatorului; 404 dacă nu există sau nu e al lui (I7). */
  async function findForActor(id, actor, transaction) {
    const imp = await Import.findByPk(id, { transaction });
    if (!imp || !hasImportRights(imp, actor)) throw new NotFoundError('Importul nu există.');
    return imp;
  }

  /**
   * T10 — QUEUED / VALIDATING → CANCELLED. Anularea unui import deja CANCELLED întoarce importul
   * neschimbat (idempotent); din APPLYING, COMPLETED sau FAILED → INVALID_TRANSITION.
   * Workerul observă la următorul lot că jobul nu mai e al lui. Erorile deja salvate rămân.
   */
  async function cancel(id, { actor, now = new Date() }) {
    return withImmediateTransaction(sequelize, async (t) => {
      const imp = await findForActor(id, actor, t);
      if (imp.status === CANCELLED) return imp;
      if (!CANCELLABLE_IMPORT_STATUSES.includes(imp.status)) {
        throw new InvalidTransitionError(imp.status, CANCELLED);
      }
      const cancelled = await guardedUpdate({
        id,
        where: { status: CANCELLABLE_IMPORT_STATUSES },
        values: { ...RELEASED_LEASE, status: CANCELLED, finishedAt: now },
        now,
        transaction: t,
        from: imp.status,
        to: CANCELLED,
      });
      return finish(cancelled, now, t);
    });
  }

  /**
   * T11 — FAILED → QUEUED, doar pentru coduri de eșec retryable. Reluare de la zero (D7): șterge
   * erorile pe rând, resetează contoarele, checkpoint-urile, attempts, failure_*, datele de start /
   * validare / final, și crește run_number.
   */
  async function retry(id, { actor, now = new Date() }) {
    return withImmediateTransaction(sequelize, async (t) => {
      const imp = await findForActor(id, actor, t);
      if (imp.status !== FAILED) throw new InvalidTransitionError(imp.status, QUEUED);
      if (!RETRYABLE_FAILURE_CODES.includes(imp.failureCode)) {
        throw new NotRetryableError(imp.failureCode);
      }
      const resetCounters = Object.fromEntries(IMPORT_COUNTERS.map((key) => [key, 0]));
      const queued = await guardedUpdate({
        id,
        where: { status: FAILED, failureCode: RETRYABLE_FAILURE_CODES },
        values: {
          ...resetCounters,
          ...RELEASED_LEASE,
          status: QUEUED,
          runNumber: sequelize.literal('run_number + 1'),
          attempts: 0,
          availableAt: now,
          failureCode: null,
          failureMessage: null,
          startedAt: null,
          validatedAt: null,
          finishedAt: null,
        },
        now,
        transaction: t,
        from: FAILED,
        to: QUEUED,
      });
      await RowError.destroy({ where: { importId: id }, transaction: t });
      return queued;
    });
  }

  return {
    canCancel,
    canRetry,
    createQueued,
    claimNext,
    startApplying,
    failValidation,
    complete,
    failApplying,
    failExhausted,
    cancel,
    retry,
  };
}
