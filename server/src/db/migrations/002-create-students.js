import { runStatements } from '../migration-helpers.js';

export const up = (params) =>
  runStatements(params, [
    `CREATE TABLE students (
      id         INTEGER PRIMARY KEY,
      matricol   TEXT    NOT NULL UNIQUE
                 CHECK (matricol GLOB '[A-Z][A-Z][0-9][0-9][0-9][0-9][0-9]'),
      last_name  TEXT    NOT NULL,
      first_name TEXT    NOT NULL,
      group_code TEXT    NOT NULL,
      study_year INTEGER NOT NULL CHECK (study_year BETWEEN 1 AND 3),
      created_at DATETIME NOT NULL,
      updated_at DATETIME NOT NULL
    )`,
  ]);

export const down = (params) => runStatements(params, ['DROP TABLE students']);
