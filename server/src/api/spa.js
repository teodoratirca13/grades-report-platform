// Clientul React în producție (descrierea proiectului → „Securitate de bază”): Express servește
// build-ul din client/dist pe aceeași origine ca API-ul, deci cookie-ul merge fără CORS și CORS
// rămâne închis. În dezvoltare, același rol îl are proxy-ul Vite.
//
// - Fișierele din assets/ au hash în nume (Vite), deci pot sta în cache un an: un build nou are alte
//   nume. index.html nu se păstrează în cache, ca un deploy nou să fie văzut imediat.
// - Rutele clientului (React Router: /login, /imports/17…) nu există pe disc: orice GET care cere
//   HTML, nu e sub /api și nu are extensie de fișier primește index.html. Sub /api, o rută
//   necunoscută rămâne 404 JSON; un fișier lipsă (ex. un asset vechi) dă 404.
import { existsSync } from 'node:fs';
import path from 'node:path';
import express, { Router } from 'express';

export const ASSET_CACHE = 'public, max-age=31536000, immutable';
export const INDEX_CACHE = 'no-cache';

/** Calea fișierului index.html al build-ului, dacă există. */
export function clientIndexFile(clientDir) {
  const file = path.join(clientDir, 'index.html');
  return existsSync(file) ? file : null;
}

/** @param {string} clientDir folderul build-ului (client/dist) */
export function createSpaRouter(clientDir) {
  const indexFile = clientIndexFile(clientDir);
  if (!indexFile) {
    throw new Error(`Lipsește build-ul clientului (${clientDir}): rulează \`npm run build\`.`);
  }

  const router = Router();
  router.use(
    express.static(clientDir, {
      index: false, // index.html trece prin fallback-ul de mai jos, cu antetul lui de cache
      setHeaders(res, file) {
        const inAssets = path.relative(clientDir, file).split(path.sep)[0] === 'assets';
        res.setHeader('Cache-Control', inAssets ? ASSET_CACHE : INDEX_CACHE);
      },
    }),
  );

  router.get(/^(?!\/api(?:\/|$)).*/, (req, res, next) => {
    // O cale cu extensie e un fișier (ex. un asset dintr-un build vechi): lipsa lui e 404, nu
    // index.html, pe care browserul l-ar primi în loc de JavaScript.
    if (path.extname(req.path) !== '' || !req.accepts('html')) {
      next();
      return;
    }
    res.set('Cache-Control', INDEX_CACHE);
    res.sendFile(indexFile);
  });

  return router;
}
