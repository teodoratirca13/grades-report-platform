import { runStatements } from '../migration-helpers.js';

// Notele sunt imutabile: fără updated_at. Se inserează doar prin import și se șterg doar la
// eșecul importului care le-a creat.
export const up = (params) =>
  runStatements(params, [
    `CREATE TABLE grades (
      id            INTEGER PRIMARY KEY,
      student_id    INTEGER NOT NULL REFERENCES students (id) ON DELETE RESTRICT,
      discipline_id INTEGER NOT NULL REFERENCES disciplines (id) ON DELETE RESTRICT,
      session_id    INTEGER NOT NULL REFERENCES sessions (id) ON DELETE RESTRICT,
      value         INTEGER NOT NULL CHECK (value BETWEEN 1 AND 10),
      exam_date     TEXT    NOT NULL
                    CHECK (exam_date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
      import_id     INTEGER NOT NULL REFERENCES imports (id) ON DELETE RESTRICT,
      row_number    INTEGER NOT NULL,
      created_at    DATETIME NOT NULL,
      UNIQUE (student_id, discipline_id, session_id),
      UNIQUE (import_id, row_number)
    )`,
  ]);

export const down = (params) => runStatements(params, ['DROP TABLE grades']);
