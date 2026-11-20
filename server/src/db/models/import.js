import { DataTypes, Model } from 'sequelize';
import { FAILURE_CODES, IMPORT_STATUSES } from '@catalog/shared/constants.js';

// Starea importului se schimbă DOAR prin serviciul de stări (services/import-state-service.js).
const counter = () => ({ type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 });

export function initImport(sequelize) {
  class Import extends Model {}

  Import.init(
    {
      id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
      uploaderId: { type: DataTypes.INTEGER, allowNull: false },
      originalFilename: { type: DataTypes.TEXT, allowNull: false },
      storedPath: { type: DataTypes.TEXT, allowNull: false },
      fileSize: { type: DataTypes.INTEGER, allowNull: false },
      fileHash: { type: DataTypes.TEXT, allowNull: false },
      idempotencyKey: { type: DataTypes.TEXT, allowNull: false },
      delimiter: { type: DataTypes.TEXT, allowNull: false },
      status: { type: DataTypes.TEXT, allowNull: false, validate: { isIn: [IMPORT_STATUSES] } },
      runNumber: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 1 },
      totalRows: { type: DataTypes.INTEGER, allowNull: false },
      processedRows: counter(),
      validationCheckpoint: counter(),
      applyCheckpoint: counter(),
      validRows: counter(),
      invalidRows: counter(),
      skippedRows: counter(),
      appliedRows: counter(),
      errorCount: counter(),
      attempts: counter(),
      availableAt: { type: DataTypes.DATE, allowNull: false },
      workerId: { type: DataTypes.TEXT },
      leaseUntil: { type: DataTypes.DATE },
      failureCode: { type: DataTypes.TEXT, validate: { isIn: [FAILURE_CODES] } },
      failureMessage: { type: DataTypes.TEXT },
      startedAt: { type: DataTypes.DATE },
      validatedAt: { type: DataTypes.DATE },
      finishedAt: { type: DataTypes.DATE },
    },
    { sequelize, modelName: 'Import', tableName: 'imports' },
  );
  return Import;
}
