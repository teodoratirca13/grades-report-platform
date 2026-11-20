// Formatul datelor în SQL brut (capcana C4).
//
// Sequelize salvează coloanele DATETIME ca text, în formatul 'YYYY-MM-DD HH:mm:ss.SSS +00:00' (UTC).
// Comparațiile din SQL (available_at <= :now, lease_until < :now) sunt comparații de text, deci
// ambele părți trebuie să aibă exact același format.
//
// ATENȚIE: un obiect Date trimis direct în `replacements` e formatat de Sequelize în fusul orar
// LOCAL (ex. '+02:00'), nu în UTC, iar comparația dă rezultate greșite. În SQL brut, momentele se
// trimit întotdeauna prin toSqlDate(). Nu se folosește nici datetime('now') din SQLite.

/** @param {Date} date */
export function toSqlDate(date) {
  if (!(date instanceof Date) || Number.isNaN(date.getTime())) {
    throw new TypeError('toSqlDate primește un Date valid.');
  }
  return `${date.toISOString().slice(0, 23).replace('T', ' ')} +00:00`;
}
