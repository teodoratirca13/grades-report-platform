import { DataTypes, Model } from 'sequelize';
import { ROW_ERROR_CODES, ROW_ERROR_PHASES, WHOLE_ROW_COLUMN } from '@catalog/shared/constants.js';

export function initRowError(sequelize) {
  class RowError extends Model {}

  RowError.init(
    {
      id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
      importId: { type: DataTypes.INTEGER, allowNull: false },
      rowNumber: { type: DataTypes.INTEGER, allowNull: false },
      // '' = eroare pe tot rândul (capcana C5); API-ul îl transformă în null.
      columnName: { type: DataTypes.TEXT, allowNull: false, defaultValue: WHOLE_ROW_COLUMN },
      code: { type: DataTypes.TEXT, allowNull: false, validate: { isIn: [ROW_ERROR_CODES] } },
      message: { type: DataTypes.TEXT, allowNull: false },
      rawValue: { type: DataTypes.TEXT },
      phase: { type: DataTypes.TEXT, allowNull: false, validate: { isIn: [ROW_ERROR_PHASES] } },
    },
    { sequelize, modelName: 'RowError', tableName: 'row_errors', updatedAt: false },
  );
  return RowError;
}
