// Administrarea studenților. Doar adminul ajunge aici; nicio ștergere.
// 409 MATRICOL_TAKEN: matricolul (normalizat cu majuscule) e deja folosit, la creare sau modificare.
import { Op } from 'sequelize';
import { API_ERROR_CODE } from '@catalog/shared/constants.js';
import { offsetOptions, offsetPage } from '../api/pagination.js';
import { withImmediateTransaction } from '../db/transaction.js';
import { containsInsensitive, upperPrefix } from '../db/search.js';
import { withUniqueConflict } from '../db/unique.js';
import { NotFoundError } from '../errors.js';

/** Sortările permise → coloanele, în ordine (id-ul se adaugă la final, C18). */
const SORT_COLUMNS = Object.freeze({
  lastName: ['lastName', 'firstName'],
  matricol: ['matricol'],
});

const matricolTaken = (work) =>
  withUniqueConflict(API_ERROR_CODE.MATRICOL_TAKEN, 'Matricolul este deja folosit.', work);

/**
 * @param {object} deps
 * @param {import('sequelize').Sequelize} deps.sequelize
 * @param {object} deps.models
 */
export function createStudentService({ sequelize, models }) {
  const { Student } = models;

  /**
   * Lista, cu paginare offset. `search`: prefix de matricol (ex. IE10) sau o parte din nume
   * („Popescu”, „Ana Popescu”, „Popescu Ana”).
   */
  async function list({ page, pageSize, search, groupCode, studyYear, sort }) {
    const where = {};
    if (groupCode) where.groupCode = groupCode;
    if (studyYear !== undefined) where.studyYear = studyYear;
    if (search) {
      // Coloane fixe, nu text de la utilizator: literal-ul e sigur.
      const fullName = (a, b) => sequelize.literal(`${a} || ' ' || ${b}`);
      where[Op.or] = [
        upperPrefix('matricol', search),
        containsInsensitive(fullName('last_name', 'first_name'), search),
        containsInsensitive(fullName('first_name', 'last_name'), search),
      ].filter(Boolean);
    }
    const { rows, count } = await Student.findAndCountAll({
      where,
      order: [...SORT_COLUMNS[sort.field], 'id'].map((column) => [column, sort.direction]),
      ...offsetOptions({ page, pageSize }),
    });
    return offsetPage(rows, { page, pageSize }, count);
  }

  function create(data) {
    return matricolTaken(() =>
      withImmediateTransaction(sequelize, (transaction) => Student.create(data, { transaction })),
    );
  }

  function update(id, changes) {
    return matricolTaken(() =>
      withImmediateTransaction(sequelize, async (transaction) => {
        const student = await Student.findByPk(id, { transaction });
        if (!student) throw new NotFoundError('Studentul nu există.');
        return student.update(changes, { transaction });
      }),
    );
  }

  /** Un student după id, altfel 404. */
  async function get(id) {
    const student = await Student.findByPk(id);
    if (!student) throw new NotFoundError('Studentul nu există.');
    return student;
  }

  return { list, get, create, update };
}
