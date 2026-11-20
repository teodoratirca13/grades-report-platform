import { runStatements } from '../migration-helpers.js';

// O notificare per rulare a importului (run_number crește la fiecare retry manual, T11).
export const up = (params) =>
  runStatements(params, [
    `CREATE TABLE notifications (
      id              INTEGER PRIMARY KEY,
      import_id       INTEGER NOT NULL REFERENCES imports (id) ON DELETE RESTRICT,
      run_number      INTEGER NOT NULL,
      status          TEXT    NOT NULL CHECK (status IN ('PENDING', 'SENT', 'FAILED')),
      payload         TEXT    NOT NULL,
      attempts        INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
      next_attempt_at DATETIME NOT NULL,
      last_error      TEXT,
      sent_at         DATETIME,
      created_at      DATETIME NOT NULL,
      updated_at      DATETIME NOT NULL,
      UNIQUE (import_id, run_number)
    )`,
  ]);

export const down = (params) => runStatements(params, ['DROP TABLE notifications']);
