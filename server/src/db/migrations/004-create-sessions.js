import { runStatements } from '../migration-helpers.js';

// Decizia D2: sesiunile au tabel propriu. O restanță e o notă într-o altă sesiune.
export const up = (params) =>
  runStatements(params, [
    `CREATE TABLE sessions (
      id            INTEGER PRIMARY KEY,
      code          TEXT NOT NULL UNIQUE CHECK (code = academic_year || '-' || type),
      academic_year TEXT NOT NULL
                    CHECK (academic_year GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9][0-9][0-9]'),
      type          TEXT NOT NULL CHECK (type IN ('IARNA', 'VARA', 'RESTANTE')),
      start_date    TEXT NOT NULL
                    CHECK (start_date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
      end_date      TEXT NOT NULL
                    CHECK (end_date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
      created_at    DATETIME NOT NULL,
      updated_at    DATETIME NOT NULL,
      CHECK (end_date >= start_date),
      UNIQUE (academic_year, type)
    )`,
  ]);

export const down = (params) => runStatements(params, ['DROP TABLE sessions']);
