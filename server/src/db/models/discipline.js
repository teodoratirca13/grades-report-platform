import { DataTypes, Model } from 'sequelize';
import { LIMITS } from '@catalog/shared/constants.js';

export function initDiscipline(sequelize) {
  class Discipline extends Model {}

  Discipline.init(
    {
      id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
      code: { type: DataTypes.TEXT, allowNull: false, unique: true },
      name: { type: DataTypes.TEXT, allowNull: false },
      studyYear: {
        type: DataTypes.INTEGER,
        allowNull: false,
        validate: { min: LIMITS.STUDY_YEAR_MIN, max: LIMITS.STUDY_YEAR_MAX },
      },
      semester: { type: DataTypes.INTEGER, allowNull: false, validate: { isIn: [[1, 2]] } },
      credits: {
        type: DataTypes.INTEGER,
        allowNull: false,
        validate: { min: LIMITS.CREDITS_MIN, max: LIMITS.CREDITS_MAX },
      },
      professorId: { type: DataTypes.INTEGER, allowNull: false },
    },
    {
      sequelize,
      modelName: 'Discipline',
      tableName: 'disciplines',
      hooks: {
        beforeValidate(discipline) {
          if (typeof discipline.code === 'string') {
            discipline.code = discipline.code.trim().toUpperCase();
          }
          if (typeof discipline.name === 'string') discipline.name = discipline.name.trim();
        },
      },
    },
  );
  return Discipline;
}
