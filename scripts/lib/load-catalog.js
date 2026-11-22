// Citește din baza de date catalogul de care are nevoie generatorul de CSV.
import { QueryTypes } from 'sequelize';

export async function loadCatalog(sequelize) {
  const select = (sql) => sequelize.query(sql, { type: QueryTypes.SELECT });
  const [students, disciplines, sessions, grades] = await Promise.all([
    select('SELECT matricol FROM students ORDER BY id'),
    select(
      `SELECT d.code, u.email AS professorEmail
         FROM disciplines d JOIN users u ON u.id = d.professor_id
        ORDER BY d.id`,
    ),
    select(
      `SELECT code, start_date AS startDate, end_date AS endDate FROM sessions ORDER BY start_date`,
    ),
    select(
      `SELECT st.matricol, d.code AS disciplineCode, s.code AS sessionCode, g.value,
              g.exam_date AS examDate
         FROM grades g
         JOIN students st ON st.id = g.student_id
         JOIN disciplines d ON d.id = g.discipline_id
         JOIN sessions s ON s.id = g.session_id
        ORDER BY g.id`,
    ),
  ]);
  return { students, disciplines, sessions, grades };
}
