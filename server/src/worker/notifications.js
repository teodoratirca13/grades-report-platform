import { Op } from 'sequelize';
import { LIMITS, NOTIFICATION_STATUS } from '@catalog/shared/constants.js';
import { withImmediateTransaction } from '../db/index.js';
import { notificationIdempotencyKey } from '../services/notification-payload.js';

const { PENDING, SENT, FAILED } = NOTIFICATION_STATUS;

export async function sendPendingNotifications(db, config, logger, stop) {
  const { Notification } = db.models;
  const pending = await Notification.findAll({
    where: { status: PENDING, nextAttemptAt: { [Op.lte]: new Date() } },
    order: [
      ['nextAttemptAt', 'ASC'],
      ['id', 'ASC'],
    ],
    limit: 10,
  });

  const results = await Promise.allSettled(
    pending.map(async (notification) => {
      if (stop.aborted) return;
      const attempts = notification.attempts + 1;
      let failure;
      try {
        const response = await fetch(config.notify.url, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Idempotency-Key': notificationIdempotencyKey(notification),
          },
          body: JSON.stringify(notification.payload),
          signal: AbortSignal.timeout(config.notify.timeoutMs),
        });
        await response.body?.cancel();
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
      } catch (error) {
        failure = error;
        logger.warn('Trimiterea notificării a eșuat.', { notificationId: notification.id, error });
      }
      await withImmediateTransaction(db.sequelize, (transaction) => {
        const now = new Date();
        const values = failure
          ? {
              status: attempts >= LIMITS.MAX_ATTEMPTS ? FAILED : PENDING,
              lastError: failure.message,
              nextAttemptAt: new Date(now.getTime() + LIMITS.BACKOFF_MS[attempts - 1]),
            }
          : { status: SENT, sentAt: now, lastError: null };
        return Notification.update(
          { ...values, attempts, updatedAt: now },
          {
            where: { id: notification.id, status: PENDING, attempts: notification.attempts },
            transaction,
            silent: true,
          },
        );
      });
    }),
  );
  for (const result of results) {
    if (result.status === 'rejected') {
      logger.error('Actualizarea notificării a eșuat.', { error: result.reason });
    }
  }
}
