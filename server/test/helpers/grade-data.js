// Note în masă pentru testele de rapoarte și catalog: un singur import COMPLETED deține toate notele,
// iar inserarea e un singur bulkCreate (factory-ul `grade` creează câte un import per notă).
let rowSequence = 0;

/**
 * @param {object} db baza de test
 * @param {ReturnType<import('./factories.js').createFactories>} make
 * @param {Array<{ student, discipline, session, value: number, examDate?: string }>} grades
 */
export async function insertGrades(db, make, grades, { importId } = {}) {
  const ownerImport = importId ?? (await make.import({ status: 'COMPLETED' })).id;
  return db.models.Grade.bulkCreate(
    grades.map(({ student, discipline, session, value, examDate }) => ({
      studentId: student.id,
      disciplineId: discipline.id,
      sessionId: session.id,
      value,
      examDate: examDate ?? '2026-01-20',
      importId: ownerImport,
      rowNumber: (rowSequence += 1) + 1,
    })),
  );
}
