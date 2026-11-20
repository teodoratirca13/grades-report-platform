import { DataTypes, Model } from 'sequelize';
import { LIMITS, ROLES } from '@catalog/shared/constants.js';

export function initUser(sequelize) {
  class User extends Model {}

  User.init(
    {
      id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
      email: { type: DataTypes.TEXT, allowNull: false, unique: true },
      passwordHash: { type: DataTypes.TEXT, allowNull: false },
      name: {
        type: DataTypes.TEXT,
        allowNull: false,
        validate: { len: [LIMITS.NAME_MIN_LENGTH, LIMITS.NAME_MAX_LENGTH] },
      },
      role: { type: DataTypes.TEXT, allowNull: false, validate: { isIn: [ROLES] } },
      isActive: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: true },
    },
    {
      sequelize,
      modelName: 'User',
      tableName: 'users',
      hooks: {
        beforeValidate(user) {
          if (typeof user.email === 'string') user.email = user.email.trim().toLowerCase();
          if (typeof user.name === 'string') user.name = user.name.trim();
        },
      },
    },
  );
  return User;
}
