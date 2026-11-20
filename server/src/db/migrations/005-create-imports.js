import { runStatements } from '../migration-helpers.js';

export const up = (params) =>
  runStatements(params, [
    `CREATE TABLE imports (
      id                    INTEGER PRIMARY KEY,
      uploader_id           INTEGER NOT NULL REFERENCES users (id) ON DELETE RESTRICT,
      original_filename     TEXT    NOT NULL CHECK (length(original_filename) <= 255),
      stored_path           TEXT    NOT NULL,
      file_size             INTEGER NOT NULL CHECK (file_size >= 0),
      file_hash             TEXT    NOT NULL CHECK (length(file_hash) = 64),
      idempotency_key       TEXT    NOT NULL,
      delimiter             TEXT    NOT NULL CHECK (delimiter IN (',', ';')),
      status                TEXT    NOT NULL CHECK (status IN
                              ('QUEUED', 'VALIDATING', 'APPLYING', 'COMPLETED', 'FAILED', 'CANCELLED')),
      run_number            INTEGER NOT NULL DEFAULT 1 CHECK (run_number >= 1),
      total_rows            INTEGER NOT NULL CHECK (total_rows > 0),
      processed_rows        INTEGER NOT NULL DEFAULT 0 CHECK (processed_rows >= 0),
      validation_checkpoint INTEGER NOT NULL DEFAULT 0 CHECK (validation_checkpoint >= 0),
      apply_checkpoint      INTEGER NOT NULL DEFAULT 0 CHECK (apply_checkpoint >= 0),
      valid_rows            INTEGER NOT NULL DEFAULT 0 CHECK (valid_rows >= 0),
      invalid_rows          INTEGER NOT NULL DEFAULT 0 CHECK (invalid_rows >= 0),
      skipped_rows          INTEGER NOT NULL DEFAULT 0 CHECK (skipped_rows >= 0),
      applied_rows          INTEGER NOT NULL DEFAULT 0 CHECK (applied_rows >= 0),
      error_count           INTEGER NOT NULL DEFAULT 0 CHECK (error_count >= 0),
      attempts              INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
      available_at          DATETIME NOT NULL,
      worker_id             TEXT,
      lease_until           DATETIME,
      failure_code          TEXT CHECK (failure_code IN ('VALIDATION_THRESHOLD_EXCEEDED',
                              'MALFORMED_CSV', 'FILE_NOT_FOUND', 'MAX_ATTEMPTS_EXCEEDED')),
      failure_message       TEXT,
      started_at            DATETIME,
      validated_at          DATETIME,
      finished_at           DATETIME,
      created_at            DATETIME NOT NULL,
      updated_at            DATETIME NOT NULL,
      UNIQUE (uploader_id, idempotency_key),
      CHECK ((status = 'FAILED') = (failure_code IS NOT NULL)),
      CHECK ((status IN ('COMPLETED', 'FAILED', 'CANCELLED')) = (finished_at IS NOT NULL)),
      CHECK (valid_rows + invalid_rows <= total_rows)
    )`,
    // Decizia D6: același fișier poate fi reimportat după o anulare.
    `CREATE UNIQUE INDEX imports_uploader_file_hash_active_uq
       ON imports (uploader_id, file_hash)
       WHERE status <> 'CANCELLED'`,
  ]);

export const down = (params) => runStatements(params, ['DROP TABLE imports']);
