// Sesiunile de examen (decizia D2). Lista e pentru ambele roluri (filtrele din rapoarte și catalog),
// crearea și modificarea doar pentru admin.
//
// - Codul se calculează pe server: `${academicYear}-${type}` (hook-ul modelului; CHECK în migrare).
// - 409 SESSION_CODE_TAKEN: există deja sesiunea pentru același an și tip.
// - 409 SESSION_HAS_GRADES: datele nu se mai pot schimba după ce sesiunea are note; altfel note deja
//   validate ar ajunge în afara intervalului sesiunii (DATE_OUTSIDE_SESSION).
// - 400 VALIDATION_ERROR dacă intervalul rezultat se termină înainte să înceapă.
import { API_ERROR_CODE } from '@catalog/shared/constants.js';
import { withImmediateTransaction } from '../db/transaction.js';
import { withUniqueConflict } from '../db/unique.js';
import { ConflictError, NotFoundError, ValidationError } from '../errors.js';

/** Cele mai recente primele; `id` la final, ca ordinea să fie stabilă. */
const SESSION_ORDER = Object.freeze([
  ['startDate', 'DESC'],
  ['id', 'DESC'],
]);

export function invalidRangeError() {
  return new ValidationError([
    {
      field: 'endDate',
      code: 'INVALID_RANGE',
      message: 'Sesiunea nu se poate termina înainte să înceapă.',
    },
  ]);
}

/**
 * @param {object} deps
 * @param {import('sequelize').Sequelize} deps.sequelize
 * @param {object} deps.models
 */
export function createSessionService({ sequelize, models }) {
  const { Session, Grade } = models;

  /** Toate sesiunile, fără paginare (puține rânduri). */
  function list() {
    return Session.findAll({ order: SESSION_ORDER });
  }

  function create(data) {
    if (data.endDate < data.startDate) throw invalidRangeError();
    return withUniqueConflict(
      API_ERROR_CODE.SESSION_CODE_TAKEN,
      `Sesiunea ${data.academicYear}-${data.type} există deja.`,
      () =>
        withImmediateTransaction(sequelize, (transaction) => Session.create(data, { transaction })),
    );
  }

  /** @param {{ startDate?: string, endDate?: string }} changes */
  function update(id, changes) {
    return withImmediateTransaction(sequelize, async (transaction) => {
      const session = await Session.findByPk(id, { transaction });
      if (!session) throw new NotFoundError('Sesiunea nu există.');

      const startDate = changes.startDate ?? session.startDate;
      const endDate = changes.endDate ?? session.endDate;
      // Aceleași date: nimic de schimbat, deci nici regula SESSION_HAS_GRADES nu se aplică.
      if (startDate === session.startDate && endDate === session.endDate) return session;

      const hasGrades = await Grade.findOne({
        where: { sessionId: id },
        attributes: ['id'],
        transaction,
      });
      if (hasGrades) {
        throw new ConflictError(
          API_ERROR_CODE.SESSION_HAS_GRADES,
          'Datele sesiunii nu se mai pot schimba: sesiunea are deja note.',
        );
      }
      if (endDate < startDate) throw invalidRangeError();
      return session.update({ startDate, endDate }, { transaction });
    });
  }

  /** O sesiune după id, altfel 404. */
  async function get(id) {
    const session = await Session.findByPk(id);
    if (!session) throw new NotFoundError('Sesiunea nu există.');
    return session;
  }

  return { list, get, create, update };
}
