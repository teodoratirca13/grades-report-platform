// Administrarea utilizatorilor (Contracte → „Endpointuri → Utilizatori, studenți, discipline,
// sesiuni”). Doar adminul ajunge aici (requireRole în rute). Nicio ștergere: un cont se dezactivează.
//
// Regulile:
// - 409 EMAIL_TAKEN: emailul (normalizat cu litere mici) e deja folosit;
// - 409 CANNOT_MODIFY_SELF: adminul își schimbă propriul rol sau se dezactivează (altfel ar putea
//   rămâne aplicația fără niciun admin);
// - 409 USER_HAS_DISCIPLINES: un profesor titular de discipline e dezactivat sau își pierde rolul;
//   disciplinele se realocă întâi, altfel ar rămâne cu un titular care nu se poate loga.
//
// Verificările și scrierea se fac în aceeași tranzacție IMMEDIATE: între numărarea disciplinelor și
// dezactivare, nicio altă cerere nu poate aloca o disciplină profesorului.
import { Op } from 'sequelize';
import { API_ERROR_CODE, ROLE } from '@catalog/shared/constants.js';
import { offsetOptions, offsetPage } from '../api/pagination.js';
import { withImmediateTransaction } from '../db/transaction.js';
import { containsInsensitive } from '../db/search.js';
import { withUniqueConflict } from '../db/unique.js';
import { ConflictError, NotFoundError } from '../errors.js';
import { hashPassword as defaultHashPassword } from './auth-service.js';

const SORT_ATTRIBUTES = Object.freeze({ name: 'name', email: 'email', createdAt: 'createdAt' });

/**
 * @param {object} deps
 * @param {import('sequelize').Sequelize} deps.sequelize
 * @param {object} deps.models
 * @param {(password: string) => Promise<string>} [deps.hashPassword] bcrypt cost 12 (testele pot
 *   da o funcție mai rapidă)
 */
export function createUserService({ sequelize, models, hashPassword = defaultHashPassword }) {
  const { User, Discipline } = models;

  /** Lista, cu paginare offset. `search` caută în nume și email. */
  async function list({ page, pageSize, role, isActive, search, sort }) {
    const where = {};
    if (role) where.role = role;
    if (isActive !== undefined) where.isActive = isActive;
    if (search) {
      where[Op.or] = [containsInsensitive('name', search), containsInsensitive('email', search)];
    }
    const attribute = SORT_ATTRIBUTES[sort.field];
    const { rows, count } = await User.findAndCountAll({
      where,
      order: [
        [attribute, sort.direction],
        ['id', sort.direction],
      ],
      ...offsetOptions({ page, pageSize }),
    });
    return offsetPage(rows, { page, pageSize }, count);
  }

  async function create({ email, name, role, password }) {
    // Hash-ul (≈ 250 ms) se calculează înainte de tranzacție, ca să nu țină lock-ul de scriere.
    const passwordHash = await hashPassword(password);
    return withUniqueConflict(API_ERROR_CODE.EMAIL_TAKEN, 'Emailul este deja folosit.', () =>
      withImmediateTransaction(sequelize, (transaction) =>
        User.create({ email, name, role, passwordHash, isActive: true }, { transaction }),
      ),
    );
  }

  /**
   * @param {number} id
   * @param {{ name?: string, role?: string, isActive?: boolean, password?: string }} changes
   * @param {{ id: number }} actor adminul autentificat
   */
  async function update(id, { password, ...changes }, actor) {
    const passwordHash = password === undefined ? undefined : await hashPassword(password);

    return withImmediateTransaction(sequelize, async (transaction) => {
      const user = await User.findByPk(id, { transaction });
      if (!user) throw new NotFoundError('Utilizatorul nu există.');

      const roleChanges = changes.role !== undefined && changes.role !== user.role;
      const deactivates = changes.isActive === false && user.isActive;

      if (user.id === actor.id && (roleChanges || deactivates)) {
        throw new ConflictError(
          API_ERROR_CODE.CANNOT_MODIFY_SELF,
          'Nu îți poți schimba propriul rol și nici nu te poți dezactiva.',
        );
      }

      if (user.role === ROLE.PROFESSOR && (roleChanges || deactivates)) {
        const disciplines = await Discipline.count({ where: { professorId: id }, transaction });
        if (disciplines > 0) {
          throw new ConflictError(
            API_ERROR_CODE.USER_HAS_DISCIPLINES,
            `Profesorul este titular la ${disciplines} ${disciplines === 1 ? 'disciplină' : 'discipline'}. Realocă-le întâi altui profesor.`,
            { disciplineCount: disciplines },
          );
        }
      }

      const fields = { ...changes };
      if (passwordHash !== undefined) fields.passwordHash = passwordHash;
      return user.update(fields, { transaction });
    });
  }

  /** Un utilizator după id, altfel 404. */
  async function get(id) {
    const user = await User.findByPk(id);
    if (!user) throw new NotFoundError('Utilizatorul nu există.');
    return user;
  }

  return { list, get, create, update };
}
