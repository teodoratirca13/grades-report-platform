// Rapoartele R1–R3 (Contracte → „Endpointuri → Rapoarte și catalog”).
//
// - Toate agregările se fac în SQL (GROUP BY, AVG, COUNT), niciodată prin încărcarea notelor în Node.
// - Capcana C10: AVG pe întregi dă 7.333333…; rotunjirea se face tot în SQL: average cu 2 zecimale,
//   passRate (fracțiune 0…1, promovat = notă ≥ 5) cu 4 zecimale.
// - Toate rapoartele cer sessionId (D11). Profesorul vede doar disciplinele lui: R1 e filtrat pe
//   titular, iar un disciplineId străin dă 404 (verificat de serviciul de acces, nu aici).
//
// Interogările sunt scrise direct în SQL, ca planul lor (EXPLAIN QUERY PLAN) să fie exact cel măsurat
// în pachetul DBP: R1 și R2 pot fi acoperite de indexul (session_id, discipline_id, value).
import { QueryTypes } from 'sequelize';
import { LIMITS, ROLE } from '@catalog/shared/constants.js';

/** Valorile posibile ale unei note: R2 are mereu câte un element pentru fiecare. */
export const GRADE_VALUES = Object.freeze(
  Array.from({ length: LIMITS.GRADE_MAX - LIMITS.GRADE_MIN + 1 }, (_, i) => LIMITS.GRADE_MIN + i),
);

/** R1: situația pe discipline. */
export const DISCIPLINES_REPORT_SQL = ({ studyYear, semester, professorId }) => `
  SELECT d.id AS id, d.code AS code, d.name AS name,
         COUNT(*)                                   AS gradeCount,
         ROUND(AVG(g.value), 2)                     AS average,
         MIN(g.value)                               AS min,
         MAX(g.value)                               AS max,
         ROUND(AVG(g.value >= :passingGrade), 4)    AS passRate
    FROM grades g
    JOIN disciplines d ON d.id = g.discipline_id
   WHERE g.session_id = :sessionId
     ${studyYear === undefined ? '' : 'AND d.study_year = :studyYear'}
     ${semester === undefined ? '' : 'AND d.semester = :semester'}
     ${professorId === undefined ? '' : 'AND d.professor_id = :professorId'}
   GROUP BY g.discipline_id
   ORDER BY d.code, d.id`;

/** R2: distribuția notelor (doar valorile care apar; restul le completează reportDistribution). */
export const DISTRIBUTION_REPORT_SQL = `
  SELECT g.value AS value, COUNT(*) AS count
    FROM grades g
   WHERE g.session_id = :sessionId AND g.discipline_id = :disciplineId
   GROUP BY g.value`;

/** R3: situația pe grupe. */
export const GROUPS_REPORT_SQL = `
  SELECT s.group_code                               AS groupCode,
         COUNT(*)                                   AS gradeCount,
         ROUND(AVG(g.value), 2)                     AS average,
         ROUND(AVG(g.value >= :passingGrade), 4)    AS passRate
    FROM grades g
    JOIN students s ON s.id = g.student_id
   WHERE g.session_id = :sessionId AND g.discipline_id = :disciplineId
   GROUP BY s.group_code
   ORDER BY s.group_code`;

/**
 * @param {object} deps
 * @param {import('sequelize').Sequelize} deps.sequelize
 */
export function createReportService({ sequelize }) {
  const select = (sql, replacements) =>
    sequelize.query(sql, {
      type: QueryTypes.SELECT,
      replacements: { passingGrade: LIMITS.PASSING_GRADE, ...replacements },
    });

  /**
   * R1. Doar disciplinele cu cel puțin o notă în sesiune, sortate după cod.
   * @param {{ id: number, role: string }} user
   * @param {{ sessionId: number, studyYear?: number, semester?: number }} query
   */
  async function disciplines(user, { sessionId, studyYear, semester }) {
    const professorId = user.role === ROLE.ADMIN ? undefined : user.id;
    const filters = { sessionId, studyYear, semester, professorId };
    const replacements = Object.fromEntries(
      Object.entries(filters).filter(([, value]) => value !== undefined),
    );
    const rows = await select(DISCIPLINES_REPORT_SQL(filters), replacements);
    return rows.map((row) => ({
      discipline: { id: row.id, code: row.code, name: row.name },
      gradeCount: row.gradeCount,
      average: row.average,
      min: row.min,
      max: row.max,
      passRate: row.passRate,
    }));
  }

  /** R2. Mereu 10 elemente { value, count }, de la 1 la 10, cu count 0 unde lipsesc. */
  async function distribution({ sessionId, disciplineId }) {
    const rows = await select(DISTRIBUTION_REPORT_SQL, { sessionId, disciplineId });
    const counts = new Map(rows.map((row) => [row.value, row.count]));
    return GRADE_VALUES.map((value) => ({ value, count: counts.get(value) ?? 0 }));
  }

  /** R3. Sortat după grupă. */
  function groups({ sessionId, disciplineId }) {
    return select(GROUPS_REPORT_SQL, { sessionId, disciplineId });
  }

  return { disciplines, distribution, groups };
}
