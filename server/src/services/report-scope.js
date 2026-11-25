// Verificările comune rapoartelor și catalogului, înainte de orice interogare pe note:
// - sesiunea cerută (sessionId, obligatoriu, D11) trebuie să existe → altfel 404;
// - disciplina cerută trebuie să fie vizibilă: adminul le vede pe toate, profesorul doar pe ale lui.
//   Una străină (sau inexistentă) → 404, nu 403 (I7), ca să nu dezvăluim că există.
import { findOwnedOr404 } from '../api/authorization.js';
import { NotFoundError } from '../errors.js';

/** @param {{ models: object }} deps */
export function createReportScope({ models }) {
  const { Session, Discipline } = models;

  async function session(sessionId) {
    const found = await Session.findByPk(sessionId, { attributes: ['id', 'code'] });
    if (!found) throw new NotFoundError('Sesiunea nu există.');
    return found;
  }

  function discipline(disciplineId, user) {
    return findOwnedOr404(Discipline, disciplineId, user, {
      ownerField: 'professorId',
      message: 'Disciplina nu există.',
      attributes: ['id', 'code', 'name'],
    });
  }

  /**
   * Sesiunea și, dacă e cerută, disciplina. Întoarce `{ session, discipline }` (discipline null
   * dacă nu s-a cerut una).
   */
  async function resolve(user, { sessionId, disciplineId }) {
    const found = await session(sessionId);
    const visible = disciplineId === undefined ? null : await discipline(disciplineId, user);
    return { session: found, discipline: visible };
  }

  return { session, discipline, resolve };
}
