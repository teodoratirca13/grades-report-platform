// Valorile unice (email, matricol, cod de disciplină, cod de sesiune) le verifică baza de date, nu
// un SELECT înainte de INSERT: indexul UNIQUE e singura verificare fără cursă între două cereri.
// Încălcarea lui (UniqueConstraintError) devine 409 cu codul din Contracte.
import { UniqueConstraintError } from 'sequelize';
import { ConflictError } from '../errors.js';

/**
 * Rulează `work()`; un UniqueConstraintError devine ConflictError(code, message). Fiecare resursă de
 * administrare are o singură cheie unică de business, deci orice încălcare înseamnă aceeași valoare.
 */
export async function withUniqueConflict(code, message, work) {
  try {
    return await work();
  } catch (error) {
    if (error instanceof UniqueConstraintError) throw new ConflictError(code, message);
    throw error;
  }
}
