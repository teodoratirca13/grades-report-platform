// Obiectele de administrare din răspunsurile API: student, disciplină, sesiune. (Utilizatorul are
// serializeUser din services/auth-service.js, același pentru /auth/me și /users.)
//
// Ca la import, câmpurile sunt scrise explicit (whitelist): o coloană nouă în model nu ajunge în
// răspuns din greșeală.

/** Atributele titularului încărcate cu `include: professor` (doar ce apare în răspuns). */
export const PROFESSOR_ATTRIBUTES = Object.freeze(['id', 'name']);

/** `include` pentru interogările care întorc discipline serializabile. */
export function professorInclude(User) {
  return { model: User, as: 'professor', attributes: [...PROFESSOR_ATTRIBUTES] };
}

/** { id, matricol, lastName, firstName, groupCode, studyYear } */
export function serializeStudent(student) {
  return {
    id: student.id,
    matricol: student.matricol,
    lastName: student.lastName,
    firstName: student.firstName,
    groupCode: student.groupCode,
    studyYear: student.studyYear,
  };
}

/** { id, code, name, studyYear, semester, credits, professor: { id, name } } */
export function serializeDiscipline(discipline) {
  if (!discipline.professor) {
    throw new TypeError('serializeDiscipline() are nevoie de disciplina încărcată cu professor.');
  }
  return {
    id: discipline.id,
    code: discipline.code,
    name: discipline.name,
    studyYear: discipline.studyYear,
    semester: discipline.semester,
    credits: discipline.credits,
    professor: { id: discipline.professor.id, name: discipline.professor.name },
  };
}

/** { id, code, academicYear, type, startDate, endDate } (datele: YYYY-MM-DD) */
export function serializeSession(session) {
  return {
    id: session.id,
    code: session.code,
    academicYear: session.academicYear,
    type: session.type,
    startDate: session.startDate,
    endDate: session.endDate,
  };
}
