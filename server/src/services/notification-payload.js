// O singură funcție care construiește corpul notificării (Contracte → „Contractul cu serviciul de
// notificări”), folosită de serviciul de stări și de worker.

/** @param {object} imp importul (instanță Sequelize sau obiect cu aceleași câmpuri camelCase) */
export function buildNotificationPayload(imp) {
  return {
    importId: imp.id,
    runNumber: imp.runNumber,
    status: imp.status,
    totalRows: imp.totalRows,
    appliedRows: imp.appliedRows,
    skippedRows: imp.skippedRows,
    invalidRows: imp.invalidRows,
    failureCode: imp.failureCode ?? null,
    finishedAt: imp.finishedAt ? new Date(imp.finishedAt).toISOString() : null,
  };
}

/** Header-ul Idempotency-Key trimis simulatorului: o notificare per rulare. */
export function notificationIdempotencyKey({ importId, runNumber }) {
  return `import-${importId}-run-${runNumber}`;
}
