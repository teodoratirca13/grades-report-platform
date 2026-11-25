import { createReadStream } from 'node:fs';
import {
  FAILURE_CODE,
  IMPORT_STATUS,
  ROW_ERROR_CODE,
  ROW_ERROR_PHASE,
} from '@catalog/shared/constants.js';
import { CsvFormatError, readCsvRows } from '@catalog/shared/csv.js';
import { withImmediateTransaction } from '../db/index.js';
import { resolveStoredPath } from '../uploads.js';
import { findGrades, insertErrors, insertGrades } from './batch-storage.js';
import { gradeKey, prepareRow, sameGrade, uploadDay, validateRow } from './row-validator.js';

const { VALIDATING, APPLYING } = IMPORT_STATUS;

export class LeaseLostError extends Error {}
class StopRequestedError extends Error {}

async function loadCatalog(models) {
  const [students, disciplines, sessions] = await Promise.all([
    models.Student.findAll({ attributes: ['id', 'matricol'], raw: true }),
    models.Discipline.findAll({ attributes: ['id', 'code', 'professorId'], raw: true }),
    models.Session.findAll({ attributes: ['id', 'code', 'startDate', 'endDate'], raw: true }),
  ]);
  return {
    students: new Map(students.map((student) => [student.matricol, student])),
    disciplines: new Map(disciplines.map((discipline) => [discipline.code, discipline])),
    sessions: new Map(sessions.map((session) => [session.code, session])),
  };
}

export async function processImport({
  db,
  config,
  states,
  imp,
  workerId,
  stop,
  lost,
  injectFault,
}) {
  const { sequelize, models } = db;
  const { batchSize, leaseDurationMs, invalidThreshold } = config.worker;
  const file = resolveStoredPath(config, imp.storedPath);
  let status = imp.status;

  function checkActive() {
    if (lost.aborted) throw new LeaseLostError();
    if (stop.aborted) throw new StopRequestedError();
  }

  function writeBatch(work) {
    return withImmediateTransaction(sequelize, async (transaction) => {
      checkActive();
      const now = new Date();
      const where = { id: imp.id, workerId, status };
      const [changed] = await models.Import.update(
        { leaseUntil: new Date(now.getTime() + leaseDurationMs), updatedAt: now },
        { where, transaction, silent: true },
      );
      if (!changed) throw new LeaseLostError();
      return work({ now, workerId, transaction }, where);
    });
  }

  function updateCounters(counters, where, { now, transaction }) {
    return models.Import.update(
      { ...counters, updatedAt: now },
      { where, transaction, silent: true },
    );
  }

  async function readBatches(checkpoint, handleRow, persist) {
    const stream = createReadStream(file);
    let batch = [];
    let count = 0;
    try {
      for await (const row of readCsvRows(stream)) {
        checkActive();
        count += 1;
        if (row.rowNumber > checkpoint && batch.length === batchSize) {
          await persist(batch, false);
          batch = [];
          checkActive();
        }
        const prepared = handleRow(row, row.rowNumber <= checkpoint);
        if (row.rowNumber > checkpoint) batch.push(prepared);
      }
      if (count !== imp.totalRows) {
        throw new CsvFormatError(
          'MALFORMED_CSV',
          'Numărul de rânduri diferă de cel de la încărcare.',
        );
      }
      await persist(batch, true);
    } finally {
      stream.destroy();
    }
  }

  try {
    checkActive();
    const catalog = await loadCatalog(models);
    if (status === VALIDATING) {
      const context = {
        catalog,
        uploader: await models.User.findByPk(imp.uploaderId),
        today: uploadDay(imp.createdAt),
        seen: new Map(),
      };
      const counters = {
        processedRows: imp.processedRows,
        validationCheckpoint: imp.validationCheckpoint,
        validRows: imp.validRows,
        invalidRows: imp.invalidRows,
        errorCount: imp.errorCount,
      };
      let result;
      await readBatches(
        counters.validationCheckpoint,
        (row, replay) => {
          const prepared = prepareRow(row, catalog);
          if (replay && prepared.grade) {
            const key = gradeKey(prepared.grade);
            if (!context.seen.has(key)) context.seen.set(key, row.rowNumber);
          }
          return prepared;
        },
        (batch, last) =>
          writeBatch(async (options, where) => {
            const existing = await findGrades(
              sequelize,
              batch.map(({ grade }) => grade).filter(Boolean),
              options.transaction,
            );
            const errors = [];
            for (const { row, values, grade } of batch) {
              const rowErrors = validateRow(row, values, grade, { ...context, existing });
              counters.processedRows += 1;
              counters.validationCheckpoint = row.rowNumber;
              if (rowErrors.length) counters.invalidRows += 1;
              else counters.validRows += 1;
              for (const error of rowErrors) errors.push(error);
            }
            counters.errorCount += errors.length;
            await insertErrors(
              sequelize,
              imp.id,
              ROW_ERROR_PHASE.VALIDATION,
              errors,
              options.now,
              options.transaction,
            );
            if (!last) return updateCounters(counters, where, options);
            if (counters.invalidRows / imp.totalRows > invalidThreshold) {
              result = await states.failValidation(imp.id, {
                ...options,
                counters,
                failureCode: FAILURE_CODE.VALIDATION_THRESHOLD_EXCEEDED,
                failureMessage: `${counters.invalidRows} din ${imp.totalRows} rânduri sunt invalide.`,
              });
            } else {
              result = await states.startApplying(imp.id, { ...options, counters });
            }
          }),
      );
      imp = result;
      status = imp.status;
    }

    if (status !== APPLYING) return;
    const invalidLines = new Set(
      (
        await models.RowError.findAll({
          attributes: ['rowNumber'],
          where: { importId: imp.id, phase: ROW_ERROR_PHASE.VALIDATION },
          group: ['rowNumber'],
          raw: true,
        })
      ).map(({ rowNumber }) => rowNumber),
    );
    const counters = {
      processedRows: imp.processedRows,
      applyCheckpoint: imp.applyCheckpoint,
      appliedRows: imp.appliedRows,
      skippedRows: imp.skippedRows,
      validRows: imp.validRows,
      invalidRows: imp.invalidRows,
      errorCount: imp.errorCount,
    };
    await readBatches(
      counters.applyCheckpoint,
      (row, replay) => {
        if (replay || invalidLines.has(row.rowNumber)) return { row, grade: null };
        const prepared = prepareRow(row, catalog);
        if (!prepared.grade)
          throw new CsvFormatError('MALFORMED_CSV', 'Un rând validat nu mai poate fi aplicat.');
        return prepared;
      },
      (batch, last) =>
        writeBatch(async (options, where) => {
          for (const { row } of batch) injectFault(imp, row.rowNumber);
          const candidates = batch.filter(({ grade }) => grade);
          const inserted = await insertGrades(
            sequelize,
            imp.id,
            candidates,
            options.now,
            options.transaction,
          );
          const uninserted = candidates.filter(({ row }) => !inserted.has(row.rowNumber));
          const existing = await findGrades(
            sequelize,
            uninserted.map(({ grade }) => grade),
            options.transaction,
          );
          const errors = [];
          counters.appliedRows += inserted.size;
          for (const { row, grade } of uninserted) {
            const prior = existing.get(gradeKey(grade));
            if (prior && sameGrade(prior, grade)) {
              if (prior.importId === imp.id && prior.rowNumber === row.rowNumber)
                counters.appliedRows += 1;
              else counters.skippedRows += 1;
            } else {
              counters.validRows -= 1;
              counters.invalidRows += 1;
              errors.push({
                rowNumber: row.rowNumber,
                columnName: '',
                code: ROW_ERROR_CODE.GRADE_CONFLICT,
                message: 'În catalog există o notă diferită pentru aceeași cheie.',
                rawValue: null,
              });
            }
          }
          counters.processedRows += batch.length;
          counters.applyCheckpoint = batch.at(-1)?.row.rowNumber ?? counters.applyCheckpoint;
          counters.errorCount += errors.length;
          await insertErrors(
            sequelize,
            imp.id,
            ROW_ERROR_PHASE.APPLY,
            errors,
            options.now,
            options.transaction,
          );
          if (last) return states.complete(imp.id, { ...options, counters });
          return updateCounters(counters, where, options);
        }),
    );
  } catch (error) {
    if (error instanceof StopRequestedError) return;
    if (error.code !== 'ENOENT' && !(error instanceof CsvFormatError)) throw error;
    const failureCode =
      error.code === 'ENOENT' ? FAILURE_CODE.FILE_NOT_FOUND : FAILURE_CODE.MALFORMED_CSV;
    try {
      await writeBatch((options) => {
        const failure = {
          ...options,
          failureCode,
          failureMessage:
            error.code === 'ENOENT' ? 'Fișierul încărcat nu mai există pe disc.' : error.message,
        };
        return status === VALIDATING
          ? states.failValidation(imp.id, failure)
          : states.failApplying(imp.id, failure);
      });
    } catch (writeError) {
      if (!(writeError instanceof StopRequestedError)) throw writeError;
    }
  }
}
