import { runStatements } from '../migration-helpers.js';

// Capcana C5: column_name e NOT NULL ('' = eroare pe tot rândul), pentru că în SQLite două NULL-uri
// nu sunt egale, iar UNIQUE de mai jos n-ar mai opri dublurile.
export const up = (params) =>
  runStatements(params, [
    `CREATE TABLE row_errors (
      id          INTEGER PRIMARY KEY,
      import_id   INTEGER NOT NULL REFERENCES imports (id) ON DELETE RESTRICT,
      row_number  INTEGER NOT NULL,
      column_name TEXT    NOT NULL DEFAULT '' CHECK (column_name IN
                    ('', 'matricol', 'cod_disciplina', 'sesiune', 'nota', 'data_examen')),
      code        TEXT    NOT NULL CHECK (code IN (
                    'WRONG_COLUMN_COUNT', 'REQUIRED', 'INVALID_FORMAT', 'OUT_OF_RANGE',
                    'UNKNOWN_STUDENT', 'UNKNOWN_DISCIPLINE', 'UNKNOWN_SESSION',
                    'DATE_OUTSIDE_SESSION', 'DATE_IN_FUTURE', 'NOT_DISCIPLINE_OWNER',
                    'DUPLICATE_IN_FILE', 'GRADE_CONFLICT')),
      message     TEXT    NOT NULL,
      raw_value   TEXT    CHECK (raw_value IS NULL OR length(raw_value) <= 200),
      phase       TEXT    NOT NULL CHECK (phase IN ('VALIDATION', 'APPLY')),
      created_at  DATETIME NOT NULL,
      UNIQUE (import_id, row_number, column_name, code)
    )`,
  ]);

export const down = (params) => runStatements(params, ['DROP TABLE row_errors']);
