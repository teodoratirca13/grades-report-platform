import { DataTypes, Model } from 'sequelize';
import { LIMITS } from '@catalog/shared/constants.js';

// Notele sunt imutabile (fără updatedAt). Workerul le inserează cu INSERT … ON CONFLICT DO NOTHING
// (capcana C3: niciodată bulkCreate cu ignoreDuplicates).
export function initGrade(sequelize) {
  class Grade extends Model {}

  Grade.init(
    {
      id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
      studentId: { type: DataTypes.INTEGER, allowNull: false },
      disciplineId: { type: DataTypes.INTEGER, allowNull: false },
      sessionId: { type: DataTypes.INTEGER, allowNull: false },
      value: {
        type: DataTypes.INTEGER,
        allowNull: false,
        validate: { min: LIMITS.GRADE_MIN, max: LIMITS.GRADE_MAX },
      },
      examDate: { type: DataTypes.DATEONLY, allowNull: false },
      importId: { type: DataTypes.INTEGER, allowNull: false },
      rowNumber: { type: DataTypes.INTEGER, allowNull: false },
    },
    { sequelize, modelName: 'Grade', tableName: 'grades', updatedAt: false },
  );
  return Grade;
}
