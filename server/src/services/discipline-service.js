// Disciplinele: listă și detalii pentru ambele roluri, creare și modificare doar pentru admin.
//
// - Profesorul vede doar disciplinele la care e titular; filtrul se pune în server, indiferent de
//   parametrii trimiși. Disciplina altuia → 404 (I7), nu 403.
// - 409 DISCIPLINE_CODE_TAKEN: codul (normalizat cu majuscule) e deja folosit.
// - 400 VALIDATION_ERROR pe `professorId` dacă titularul nu e un profesor activ. Regula e în
//   aplicație (un CHECK din SQLite nu poate citi tabelul users) și se verifică în ACEEAȘI tranzacție
//   IMMEDIATE cu scrierea: profesorul nu poate fi dezactivat între verificare și alocare.
// - Schimbarea titularului mută accesul la rapoarte; importurile vechi rămân ale celui care le-a
//   făcut (uploader_id nu se schimbă).
import { Op } from 'sequelize';
import { API_ERROR_CODE, ROLE } from '@catalog/shared/constants.js';
import { findOwnedOr404 } from '../api/authorization.js';
import { offsetOptions, offsetPage } from '../api/pagination.js';
import { professorInclude } from '../api/serializers/admin.js';
import { withImmediateTransaction } from '../db/transaction.js';
import { containsInsensitive, upperPrefix } from '../db/search.js';
import { withUniqueConflict } from '../db/unique.js';
import { NotFoundError, ValidationError } from '../errors.js';

const SORT_ATTRIBUTES = Object.freeze({ code: 'code', name: 'name' });

const codeTaken = (work) =>
  withUniqueConflict(
    API_ERROR_CODE.DISCIPLINE_CODE_TAKEN,
    'Codul disciplinei este deja folosit.',
    work,
  );

export const INVALID_PROFESSOR = 'INVALID_PROFESSOR';

/**
 * @param {object} deps
 * @param {import('sequelize').Sequelize} deps.sequelize
 * @param {object} deps.models
 */
export function createDisciplineService({ sequelize, models }) {
  const { Discipline, User } = models;
  const include = () => [professorInclude(User)];

  /**
   * Lista, cu paginare offset și titularul inclus (JOIN, nu o interogare per disciplină).
   * `search`: prefix de cod (ex. TW) sau o parte din nume.
   */
  async function list(user, { page, pageSize, studyYear, semester, professorId, search, sort }) {
    // D17: un id din query care nu există → 404 (nu o listă goală, care ar ascunde o greșeală).
    if (professorId !== undefined && !(await User.findByPk(professorId, { attributes: ['id'] }))) {
      throw new NotFoundError('Profesorul nu există.');
    }
    const where = {};
    if (studyYear !== undefined) where.studyYear = studyYear;
    if (semester !== undefined) where.semester = semester;
    if (user.role === ROLE.ADMIN) {
      if (professorId !== undefined) where.professorId = professorId;
    } else {
      // Profesorul: doar disciplinele lui. Un professorId existent, al altcuiva, dă o listă goală.
      where.professorId = user.id;
      if (professorId !== undefined && professorId !== user.id) where.id = { [Op.in]: [] };
    }
    if (search) {
      where[Op.or] = [
        upperPrefix('code', search),
        containsInsensitive('Discipline.name', search),
      ].filter(Boolean);
    }
    const attribute = SORT_ATTRIBUTES[sort.field];
    const { rows, count } = await Discipline.findAndCountAll({
      where,
      include: include(),
      order: [
        [attribute, sort.direction],
        ['id', sort.direction],
      ],
      ...offsetOptions({ page, pageSize }),
    });
    return offsetPage(rows, { page, pageSize }, count);
  }

  /** O disciplină vizibilă pentru utilizator (cu titular), altfel 404. */
  function findVisible(id, user) {
    return findOwnedOr404(Discipline, id, user, {
      ownerField: 'professorId',
      message: 'Disciplina nu există.',
      include: include(),
    });
  }

  async function assertActiveProfessor(professorId, transaction) {
    const professor = await User.findByPk(professorId, { transaction });
    if (!professor || !professor.isActive || professor.role !== ROLE.PROFESSOR) {
      throw new ValidationError([
        {
          field: 'professorId',
          code: INVALID_PROFESSOR,
          message: 'Titularul trebuie să fie un profesor activ.',
        },
      ]);
    }
  }

  /** Recitește disciplina cu titularul, pentru răspuns. */
  const reload = (id) => Discipline.findByPk(id, { include: include() });

  async function create(data) {
    const created = await codeTaken(() =>
      withImmediateTransaction(sequelize, async (transaction) => {
        await assertActiveProfessor(data.professorId, transaction);
        return Discipline.create(data, { transaction });
      }),
    );
    return reload(created.id);
  }

  async function update(id, changes) {
    await codeTaken(() =>
      withImmediateTransaction(sequelize, async (transaction) => {
        const discipline = await Discipline.findByPk(id, { transaction });
        if (!discipline) throw new NotFoundError('Disciplina nu există.');
        if (changes.professorId !== undefined && changes.professorId !== discipline.professorId) {
          await assertActiveProfessor(changes.professorId, transaction);
        }
        return discipline.update(changes, { transaction });
      }),
    );
    return reload(id);
  }

  return { list, findVisible, create, update };
}
