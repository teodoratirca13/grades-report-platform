// Autorizarea pe obiect (invariantul I7): un obiect care există, dar nu aparține utilizatorului
// (importul altui profesor, o disciplină la care nu e titular) întoarce 404, ca să nu dezvăluim
// că obiectul există. Adminul vede tot.
//
//   const imp = await findOwnedOr404(models.Import, req.validated.params.id, req.user, {
//     ownerField: 'uploaderId',
//   });
import { ROLE } from '@catalog/shared/constants.js';
import { NotFoundError } from '../errors.js';

/**
 * @param {typeof import('sequelize').Model} Model
 * @param {number} id
 * @param {{ id: number, role: string }} user utilizatorul autentificat (req.user)
 * @param {object} options
 * @param {string} options.ownerField atributul cu id-ul proprietarului (uploaderId, professorId…)
 * @param {string} [options.message] mesajul pentru 404
 * Restul opțiunilor (include, attributes, transaction…) merg la findByPk.
 */
export async function findOwnedOr404(Model, id, user, { ownerField, message, ...findOptions }) {
  if (!ownerField) throw new TypeError('findOwnedOr404() are nevoie de ownerField.');
  if (!user) throw new TypeError('findOwnedOr404() are nevoie de utilizatorul autentificat.');

  const attributes = findOptions.attributes;
  if (Array.isArray(attributes) && !attributes.includes(ownerField)) {
    findOptions.attributes = [...attributes, ownerField];
  }

  const row = await Model.findByPk(id, findOptions);
  const visible = row && (user.role === ROLE.ADMIN || row[ownerField] === user.id);
  if (!visible) throw new NotFoundError(message ?? 'Resursa nu există.');
  return row;
}
