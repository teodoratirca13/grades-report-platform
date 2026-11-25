import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { ACTIVE_IMPORT_STATUSES, LIMITS } from '@catalog/shared/constants.js';
import { withImmediateTransaction } from '../db/index.js';
import { createImportStateService } from '../services/import-state-service.js';
import { processImport, LeaseLostError } from './process-import.js';
import { sendPendingNotifications } from './notifications.js';

export async function runWorker({ db, config, logger, stop, workerId = randomUUID() }) {
  const { sequelize, models } = db;
  const states = createImportStateService(db);
  const { concurrency, pollIntervalMs, maxAttempts, leaseDurationMs, heartbeatIntervalMs, faults } =
    config.worker;
  const active = new Set();
  const failedOnce = new Set();
  let notifications;

  function injectFault(imp, rowNumber) {
    if (faults.crashAtRow === rowNumber) process.kill(process.pid, 'SIGKILL');
    if (faults.failAtRow === rowNumber) throw new Error(`Eroare injectată la linia ${rowNumber}.`);
    if (faults.failOnceAtRow === rowNumber) {
      const key = `${imp.id}:${imp.runNumber}`;
      if (failedOnce.has(key)) return;
      failedOnce.add(key);
      throw new Error(`Eroare tranzitorie injectată la linia ${rowNumber}.`);
    }
  }

  function updateLease(imp, values) {
    return withImmediateTransaction(sequelize, async (transaction) => {
      const now = new Date();
      const [changed] = await models.Import.update(
        { ...values(now), updatedAt: now },
        {
          where: { id: imp.id, workerId, status: ACTIVE_IMPORT_STATUSES },
          silent: true,
          transaction,
        },
      );
      return changed;
    });
  }

  async function heartbeat(imp, done, lost) {
    while (!done.aborted) {
      try {
        await delay(heartbeatIntervalMs, undefined, { signal: done });
        if (done.aborted) return;
        const changed = await updateLease(imp, (now) => ({
          leaseUntil: new Date(now.getTime() + leaseDurationMs),
        }));
        if (!changed) {
          lost.abort();
          return;
        }
      } catch (error) {
        if (done.aborted) return;
        logger.warn('Heartbeat-ul importului a eșuat.', { importId: imp.id, workerId, error });
      }
    }
  }

  async function release(imp, graceful) {
    const backoff = LIMITS.BACKOFF_MS[Math.min(imp.attempts, LIMITS.BACKOFF_MS.length) - 1];
    await updateLease(imp, (now) => ({
      workerId: null,
      leaseUntil: null,
      availableAt: graceful ? now : new Date(now.getTime() + backoff),
      ...(graceful ? { attempts: imp.attempts - 1 } : {}),
    }));
  }

  async function runJob(imp) {
    const done = new AbortController();
    const lost = new AbortController();
    const heartbeats = heartbeat(imp, done.signal, lost);
    let failed = false;
    try {
      await processImport({
        db,
        config,
        states,
        imp,
        workerId,
        stop,
        lost: lost.signal,
        injectFault,
      });
    } catch (error) {
      if (!(error instanceof LeaseLostError)) {
        failed = true;
        logger.warn('Procesarea importului va fi reluată dacă mai are încercări.', {
          importId: imp.id,
          workerId,
          error,
        });
      }
    } finally {
      done.abort();
      await heartbeats;
      if (!lost.signal.aborted && (stop.aborted || failed)) await release(imp, stop.aborted);
      if (!failed || imp.attempts >= maxAttempts) failedOnce.delete(`${imp.id}:${imp.runNumber}`);
    }
  }

  logger.info('Worker pornit.', { workerId, concurrency });
  try {
    while (!stop.aborted) {
      try {
        if (active.size < concurrency) await states.failExhausted({ maxAttempts });
        while (!stop.aborted && active.size < concurrency) {
          const imp = await states.claimNext({ workerId, leaseDurationMs, maxAttempts });
          if (!imp) break;
          const job = runJob(imp)
            .catch((error) =>
              logger.error('Eliberarea importului a eșuat.', { importId: imp.id, workerId, error }),
            )
            .finally(() => active.delete(job));
          active.add(job);
        }
        if (!stop.aborted && !notifications) {
          notifications = sendPendingNotifications(db, config, logger, stop)
            .catch((error) =>
              logger.error('Procesarea notificărilor a eșuat.', { workerId, error }),
            )
            .finally(() => {
              notifications = undefined;
            });
        }
      } catch (error) {
        logger.error('Iterația workerului a eșuat.', { workerId, error });
      }
      if (!stop.aborted) {
        try {
          await delay(pollIntervalMs, undefined, { signal: stop });
        } catch (error) {
          if (!stop.aborted) throw error;
        }
      }
    }
  } finally {
    await Promise.all([...active, notifications]);
    logger.info('Worker oprit.', { workerId });
  }
}
