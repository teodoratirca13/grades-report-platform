import { DataTypes, Model } from 'sequelize';
import { ACADEMIC_YEAR_PATTERN, SESSION_TYPES } from '@catalog/shared/constants.js';

export function initSession(sequelize) {
  class Session extends Model {}

  Session.init(
    {
      id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
      // Calculat pe server din anul universitar și tip (ex. 2026-2027-IARNA).
      code: { type: DataTypes.TEXT, allowNull: false, unique: true },
      academicYear: {
        type: DataTypes.TEXT,
        allowNull: false,
        validate: { is: ACADEMIC_YEAR_PATTERN },
      },
      type: { type: DataTypes.TEXT, allowNull: false, validate: { isIn: [SESSION_TYPES] } },
      startDate: { type: DataTypes.DATEONLY, allowNull: false },
      endDate: { type: DataTypes.DATEONLY, allowNull: false },
    },
    {
      sequelize,
      modelName: 'Session',
      tableName: 'sessions',
      hooks: {
        beforeValidate(session) {
          if (typeof session.type === 'string') session.type = session.type.trim().toUpperCase();
          if (session.academicYear && session.type) {
            session.code = `${session.academicYear}-${session.type}`;
          }
        },
      },
    },
  );
  return Session;
}
