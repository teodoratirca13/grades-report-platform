// Clientul servit de Express în producție: fișierele build-ului, fallback-ul pentru rutele React
// Router și separarea de API (sub /api, o rută necunoscută rămâne 404 JSON).
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../src/api/app.js';
import { ASSET_CACHE, INDEX_CACHE, createSpaRouter } from '../../src/api/spa.js';
import { createTestDatabase } from '../helpers/test-db.js';
import { testConfig } from '../helpers/test-app.js';

const INDEX_HTML = '<!doctype html><div id="root"></div>';

let dir;
let db;
let app;

beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), 'catalog-spa-'));
  await mkdir(path.join(dir, 'assets'));
  await writeFile(path.join(dir, 'index.html'), INDEX_HTML);
  await writeFile(path.join(dir, 'assets', 'index-abc123.js'), 'console.log(1)');
  await writeFile(path.join(dir, 'favicon.svg'), '<svg/>');
  db = await createTestDatabase();
  app = createApp({ config: testConfig(), db, clientDir: dir });
});

afterEach(async () => {
  await db.destroy();
  await rm(dir, { recursive: true, force: true });
});

describe('clientul servit în producție', () => {
  it('servește index.html la rădăcină și pe rutele React Router, fără cache', async () => {
    for (const route of ['/', '/login', '/imports/17', '/reports/disciplines']) {
      const res = await request(app).get(route).set('Accept', 'text/html').expect(200);
      expect(res.text).toBe(INDEX_HTML);
      expect(res.headers['cache-control']).toBe(INDEX_CACHE);
    }
  });

  it('servește asset-urile cu hash cu cache lung, iar celelalte fișiere fără', async () => {
    const asset = await request(app).get('/assets/index-abc123.js').expect(200);
    expect(asset.headers['cache-control']).toBe(ASSET_CACHE);
    expect(asset.headers['content-type']).toMatch(/javascript/);
    const icon = await request(app).get('/favicon.svg').expect(200);
    expect(icon.headers['cache-control']).toBe(INDEX_CACHE);
  });

  it('API-ul rămâne JSON: rutele existente merg, cele necunoscute dau 404 în formatul comun', async () => {
    await request(app).get('/api/health').expect(200, { status: 'ok', db: 'ok' });
    for (const route of ['/api', '/api/nu-exista', '/api/imports/17/nimic']) {
      const res = await request(app).get(route).set('Accept', 'text/html').expect(404);
      expect(res.body.error.code).toBe('NOT_FOUND');
    }
  });

  it('nu răspunde cu HTML la cereri care nu cer HTML sau nu sunt GET', async () => {
    const json = await request(app).get('/ceva').set('Accept', 'application/json').expect(404);
    expect(json.body.error.code).toBe('NOT_FOUND');
    await request(app).post('/login').send({}).expect(404);
    // Un fișier lipsă (ex. un asset dintr-un build vechi) nu primește index.html, pe care browserul
    // l-ar primi în loc de JavaScript.
    for (const file of ['/assets/index-vechi.js', '/favicon.ico']) {
      const res = await request(app).get(file).set('Accept', '*/*').expect(404);
      expect(res.headers['content-type']).toMatch(/json/);
    }
  });

  it('fără build, routerul refuză să se creeze, cu un mesaj clar', () => {
    expect(() => createSpaRouter(path.join(dir, 'nu-exista'))).toThrow(/npm run build/);
  });
});

describe('fără clientDir (dezvoltare, teste)', () => {
  it('nu servește nimic în afara /api', async () => {
    const devApp = createApp({ config: testConfig(), db });
    await request(devApp).get('/').set('Accept', 'text/html').expect(404);
  });
});
