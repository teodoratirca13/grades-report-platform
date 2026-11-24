// Condiții de căutare pentru listele de administrare (`?search=…`).
//
// Textul căutat NU intră într-un LIKE: `%` și `_` ar fi tratate ca wildcard („a_b” ar găsi „axb”).
// Pentru „conține” folosim instr(), care compară exact; pentru prefix (matricol, cod), LIKE doar
// când textul nu poate conține wildcard-uri.
//
// lower() din SQLite schimbă doar literele ASCII: „Ș” și „ș” rămân diferite. E acceptabil pentru
// listele de administrare (Contractele nu cer altceva).
import { Op, Sequelize } from 'sequelize';

const { col, fn, where } = Sequelize;

/** `expression` conține `text`, fără diferențe între literele mari și mici (ASCII). */
export function containsInsensitive(expression, text) {
  const target = typeof expression === 'string' ? col(expression) : expression;
  return where(fn('instr', fn('lower', target), text.toLowerCase()), Op.gt, 0);
}

/** Text care poate fi pus într-un LIKE fără să conțină wildcard-uri. */
const SAFE_PREFIX = /^[A-Za-z0-9-]+$/;

/**
 * `column` începe cu `text` (scris cu majuscule: matricol, cod de disciplină). Întoarce null dacă
 * textul nu poate fi un prefix al unei astfel de valori (conține alte caractere).
 */
export function upperPrefix(column, text) {
  if (!SAFE_PREFIX.test(text)) return null;
  return { [column]: { [Op.like]: `${text.toUpperCase()}%` } };
}
