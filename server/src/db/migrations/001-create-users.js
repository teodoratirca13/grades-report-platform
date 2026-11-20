import { runStatements } from '../migration-helpers.js';

export const up = (params) =>
  runStatements(params, [
    `CREATE TABLE users (
      id            INTEGER PRIMARY KEY,
      email         TEXT    NOT NULL UNIQUE
                    CHECK (length(email) > 0 AND email = lower(trim(email))),
      password_hash TEXT    NOT NULL,
      name          TEXT    NOT NULL CHECK (length(name) BETWEEN 2 AND 100),
      role          TEXT    NOT NULL CHECK (role IN ('ADMIN', 'PROFESSOR')),
      is_active     INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
      created_at    DATETIME NOT NULL,
      updated_at    DATETIME NOT NULL
    )`,
  ]);

export const down = (params) => runStatements(params, ['DROP TABLE users']);
