import { DataTypes, Model } from 'sequelize';
import { LIMITS, MATRICOL_PATTERN } from '@catalog/shared/constants.js';

export function initStudent(sequelize) {
  class Student extends Model {}

  Student.init(
    {
      id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
      matricol: {
        type: DataTypes.TEXT,
        allowNull: false,
        unique: true,
        validate: { is: MATRICOL_PATTERN },
      },
      lastName: { type: DataTypes.TEXT, allowNull: false },
      firstName: { type: DataTypes.TEXT, allowNull: false },
      groupCode: { type: DataTypes.TEXT, allowNull: false },
      studyYear: {
        type: DataTypes.INTEGER,
        allowNull: false,
        validate: { min: LIMITS.STUDY_YEAR_MIN, max: LIMITS.STUDY_YEAR_MAX },
      },
    },
    {
      sequelize,
      modelName: 'Student',
      tableName: 'students',
      hooks: {
        beforeValidate(student) {
          if (typeof student.matricol === 'string') {
            student.matricol = student.matricol.trim().toUpperCase();
          }
          for (const field of ['lastName', 'firstName', 'groupCode']) {
            if (typeof student[field] === 'string') student[field] = student[field].trim();
          }
        },
      },
    },
  );
  return Student;
}
