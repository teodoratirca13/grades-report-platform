import { runStatements } from '../migration-helpers.js';

// Indecșii pentru rapoarte și catalog (pachetul DBP), într-o migrare SEPARATĂ de cele de bază: fără
// ea, baza e starea „înainte” din experimente, iar `npm run bench:dbp` o anulează și o reaplică.
// Fiecare index e ales după EXPLAIN QUERY PLAN (docs/packages/dbp/), nu ghicit:
//
// - (session_id, discipline_id, value): index ACOPERITOR pentru R1 și R2 (SEARCH … USING COVERING
//   INDEX, fără să citească tabelul) și sortarea catalogului după notă când e aleasă o disciplină.
//   Pentru R3 dă căutarea pe (sesiune, disciplină); grupa vine din students.
// - (session_id, value) și (session_id, exam_date): sortarea catalogului (R4) pe o sesiune, fără
//   TEMP B-TREE, deci pagina 2.000 cu cursor costă cât pagina 1. Coloana `id` nu se scrie: într-un
//   tabel cu rowid, SQLite adaugă rowid-ul (adică `id`) la finalul fiecărui index, deci ordinea
//   (value, id) cerută de cursor (C18) e deja ordinea indexului.
//
// Cheile străine (C6) sunt acoperite de prefixul unui index existent (student_id, import_id,
// session_id) sau nu sunt folosite pentru căutări în copil (discipline_id, professor_id): tabelul
// de justificare e în docs/packages/dbp/README.md.
const INDEXES = [
  ['grades_session_discipline_value_idx', 'grades (session_id, discipline_id, value)'],
  ['grades_session_value_idx', 'grades (session_id, value)'],
  ['grades_session_exam_date_idx', 'grades (session_id, exam_date)'],
];

export const QUERY_INDEX_NAMES = Object.freeze(INDEXES.map(([name]) => name));

export const up = (params) =>
  runStatements(
    params,
    INDEXES.map(([name, target]) => `CREATE INDEX ${name} ON ${target}`),
  );

export const down = (params) =>
  runStatements(
    params,
    INDEXES.map(([name]) => `DROP INDEX ${name}`),
  );
