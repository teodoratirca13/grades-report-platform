import { once } from 'node:events';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { createServer } from '../../../mock-notifications/server.js';
import { silentLogger } from '../../src/logger.js';
import { sendPendingNotifications } from '../../src/worker/notifications.js';
import {
  buildNotificationPayload,
  notificationIdempotencyKey,
} from '../../src/services/notification-payload.js';
import { createTestDatabase } from '../helpers/test-db.js';
import { createFactories } from '../helpers/factories.js';

let db;
let server;
let base;
let imp;
let notification;
const stop = new AbortController().signal;

beforeEach(async () => {
  db = await createTestDatabase();
  imp = await createFactories(db).import({ status: 'COMPLETED' });
  notification = await db.models.Notification.create({
    importId: imp.id,
    runNumber: imp.runNumber,
    status: 'PENDING',
    nextAttemptAt: new Date(),
    payload: buildNotificationPayload(imp),
  });
  server = createServer().listen(0, '127.0.0.1');
  await once(server, 'listening');
  base = `http://127.0.0.1:${server.address().port}`;
});

afterEach(async () => {
  const closed = once(server, 'close');
  server.close();
  server.closeAllConnections();
  await closed;
  await db.destroy();
});

function control(mode) {
  return fetch(`${base}/__control`, { method: 'POST', body: JSON.stringify({ mode }) });
}

async function send() {
  await sendPendingNotifications(
    db,
    { notify: { url: `${base}/notifications`, timeoutMs: 250 } },
    silentLogger,
    stop,
  );
  return notification.reload();
}

it('reîncearcă după HTTP 500 și timeout, apoi marchează notificarea SENT', async () => {
  await control('error');
  expect(await send()).toMatchObject({ status: 'PENDING', attempts: 1, lastError: 'HTTP 500' });
  expect(notification.nextAttemptAt.getTime()).toBeGreaterThan(Date.now());
  await notification.update({ nextAttemptAt: new Date(0) });
  await control('timeout');
  expect(await send()).toMatchObject({ status: 'PENDING', attempts: 2 });
  await notification.update({ nextAttemptAt: new Date(0) });
  await control('ok');
  expect(await send()).toMatchObject({ status: 'SENT', attempts: 3, lastError: null });
  await control('error');
  const duplicate = await fetch(`${base}/notifications`, {
    method: 'POST',
    headers: { 'Idempotency-Key': notificationIdempotencyKey(notification) },
    body: JSON.stringify(notification.payload),
  });
  expect(duplicate.status).toBe(202);
});

it('după trei eșecuri lasă notificarea FAILED și importul COMPLETED', async () => {
  await control('error');
  for (let i = 0; i < 3; i += 1) {
    await notification.update({ nextAttemptAt: new Date(0) });
    await send();
  }
  expect(notification).toMatchObject({ status: 'FAILED', attempts: 3 });
  expect((await imp.reload()).status).toBe('COMPLETED');
});
