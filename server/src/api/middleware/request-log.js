// Durata fiecărei cereri API, în log (Planul → Etapa 8: diagnosticarea testului k6).
//
// - debug: fiecare cerere (metodă, rută, status, durată), activat cu LOG_LEVEL=debug;
// - warn: cererile mai lente de SLOW_REQUEST_MS, mereu (nivelul implicit e info).
//
// Durata se măsoară până la terminarea răspunsului ('finish') sau la închiderea conexiunii înainte
// de final ('close', ex. clientul a renunțat). Astfel, o cerere care stă în API apare în log, iar
// una care nu apare deloc n-a ajuns în server. Query-ul nu se loghează: poate conține filtre cu date
// personale (matricol).
export const SLOW_REQUEST_MS = 1000;

/** @param {ReturnType<import('../../logger.js').createLogger>} logger */
export function createRequestLog(logger, { slowMs = SLOW_REQUEST_MS } = {}) {
  return function requestLog(req, res, next) {
    const started = process.hrtime.bigint();
    let logged = false;
    const done = (event) => {
      if (logged) return;
      logged = true;
      const ms = Number(process.hrtime.bigint() - started) / 1e6;
      const entry = {
        method: req.method,
        path: req.baseUrl + req.path,
        status: res.statusCode,
        ms: Math.round(ms * 10) / 10,
        ...(event === 'close' ? { aborted: true } : {}),
      };
      if (ms >= slowMs) logger.warn('Cerere lentă', entry);
      else logger.debug('Cerere', entry);
    };
    res.once('finish', () => done('finish'));
    res.once('close', () => done(res.writableFinished ? 'finish' : 'close'));
    next();
  };
}
