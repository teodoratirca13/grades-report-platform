import { runStatements } from '../migration-helpers.js';

// Regula „professor_id e un utilizator activ cu rolul PROFESSOR” se verifică în aplicație:
// un CHECK din SQLite nu poate citi alt tabel.
export const up = (params) =>
  runStatements(params, [
    `CREATE TABLE disciplines (
      id           INTEGER PRIMARY KEY,
      code         TEXT    NOT NULL UNIQUE
                   CHECK (length(code) > 0 AND code = upper(trim(code))),
      name         TEXT    NOT NULL,
      study_year   INTEGER NOT NULL CHECK (study_year BETWEEN 1 AND 3),
      semester     INTEGER NOT NULL CHECK (semester IN (1, 2)),
      credits      INTEGER NOT NULL CHECK (credits BETWEEN 1 AND 30),
      professor_id INTEGER NOT NULL REFERENCES users (id) ON DELETE RESTRICT,
      created_at   DATETIME NOT NULL,
      updated_at   DATETIME NOT NULL
    )`,
  ]);

export const down = (params) => runStatements(params, ['DROP TABLE disciplines']);
