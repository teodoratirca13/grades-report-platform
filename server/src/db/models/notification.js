import { DataTypes, Model } from 'sequelize';
import { NOTIFICATION_STATUSES } from '@catalog/shared/constants.js';

export function initNotification(sequelize) {
  class Notification extends Model {}

  Notification.init(
    {
      id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
      importId: { type: DataTypes.INTEGER, allowNull: false },
      runNumber: { type: DataTypes.INTEGER, allowNull: false },
      status: {
        type: DataTypes.TEXT,
        allowNull: false,
        validate: { isIn: [NOTIFICATION_STATUSES] },
      },
      // JSON-ul trimis serviciului de notificări, salvat ca text.
      payload: {
        type: DataTypes.TEXT,
        allowNull: false,
        get() {
          const raw = this.getDataValue('payload');
          return raw === null || raw === undefined ? raw : JSON.parse(raw);
        },
        set(value) {
          this.setDataValue('payload', typeof value === 'string' ? value : JSON.stringify(value));
        },
      },
      attempts: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
      nextAttemptAt: { type: DataTypes.DATE, allowNull: false },
      lastError: { type: DataTypes.TEXT },
      sentAt: { type: DataTypes.DATE },
    },
    { sequelize, modelName: 'Notification', tableName: 'notifications' },
  );
  return Notification;
}
