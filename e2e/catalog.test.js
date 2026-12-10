import { spawn } from 'node:child_process';
import { mkdir, mkdtemp } from 'node:fs/promises';
import path from 'node:path';
import { expect, test } from '@playwright/test';
import { createApp } from '../server/src/api/app.js';
import { loadConfig } from '../server/src/config/index.js';
import { createDatabase } from '../server/src/db/index.js';
import { createServer as createNotifications } from '../mock-notifications/server.js';
import { runSeed } from '../scripts/lib/run-seed.js';
import { loadCatalog } from '../scripts/lib/load-catalog.js';
import { generateCsv, todayInBucharest } from '../scripts/lib/csv-generator.js';
import { isolatedEnv, listen } from '../load/run.js';

let database;
let server;
let notifications;
let worker;
let baseURL;
let configEnv;
let csv;

async function close(server) {
  if (!server) return;
  const closed = new Promise((resolve) => server.close(resolve));
  server.closeAllConnections();
  await closed;
}

test.beforeAll(async () => {
  await mkdir('data', { recursive: true });
  const directory = await mkdtemp(path.resolve('data', 'e2e-'));
  notifications = await listen(createNotifications());
  configEnv = isolatedEnv(directory, notifications.address().port);
  const config = loadConfig(configEnv);
  await runSeed({
    storage: config.databasePath,
    seed: 42,
    students: 100,
    grades: 1000,
    bcryptCost: 4,
  });
  database = createDatabase({ storage: config.databasePath });
  const catalog = await loadCatalog(database.sequelize);
  csv = generateCsv({ catalog, today: todayInBucharest(), seed: 42, rows: 100, errorRate: 0.03 });
  server = await listen(
    createApp({ config, db: database, clientDir: path.resolve('client', 'dist') }),
  );
  baseURL = 'http://127.0.0.1:' + server.address().port;
});

test.afterAll(async () => {
  if (worker && worker.exitCode === null && worker.signalCode === null) {
    const stopped = new Promise((resolve) => worker.once('exit', resolve));
    worker.kill();
    await stopped;
  }
  await close(server);
  await close(notifications);
  await database?.close();
});

async function login(page, email, password) {
  await page.getByLabel('Adresă de e-mail').fill(email);
  await page.getByLabel('Parolă').fill(password);
  await page.getByRole('button', { name: 'Conectează-te' }).click();
}

test('F1: login, CSV, polling real, rezultat, erori și export', async ({ page }) => {
  await page.goto(baseURL + '/imports/new');
  await expect(page).toHaveURL(/\/login$/);
  await login(page, 'admin@catalog.test', 'admin-dev-123');
  await expect(page.getByRole('heading', { name: 'Importă note' })).toBeVisible();

  await page.getByLabel('Fișier CSV').setInputFiles({
    name: 'flux-f1.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from(csv.text),
  });
  let key;
  await page.route(
    '**/api/imports',
    async (route) => {
      key = route.request().headers()['idempotency-key'];
      await route.fulfill({ status: 503 });
    },
    { times: 1 },
  );
  await page.getByRole('button', { name: 'Încarcă fișierul' }).click();
  await expect(page.getByRole('alert')).toContainText('Cererea nu a putut fi finalizată');
  const accepted = page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname === '/api/imports' &&
      response.request().method() === 'POST' &&
      response.status() === 202,
  );
  await page.getByRole('button', { name: 'Încarcă fișierul' }).click();
  const acceptedResponse = await accepted;
  expect(key).toBeTruthy();
  expect(acceptedResponse.request().headers()['idempotency-key']).toBe(key);
  const created = await acceptedResponse.json();
  await expect(page.getByRole('status').filter({ hasText: 'În așteptare' })).toBeVisible();
  const polled = page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname === '/api/imports/' + created.id &&
      response.request().method() === 'GET',
  );
  await polled;
  worker = spawn(process.execPath, ['server/src/worker/index.js'], {
    env: configEnv,
    stdio: 'inherit',
    windowsHide: true,
  });
  await expect(page.getByRole('status').filter({ hasText: 'Finalizat' })).toBeVisible({
    timeout: 30_000,
  });
  await expect(page.getByText('Note aplicate: 97', { exact: false })).toBeVisible();
  await expect(page.getByText('Rânduri invalide: 3', { exact: false })).toBeVisible();
  const table = page.getByRole('table');
  await expect(table.getByRole('row')).toHaveCount(csv.expected.errors.length + 1);
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Exportă CSV' }).click();
  expect((await download).suggestedFilename()).toMatch(/\.csv$/);
});

test('profesorul are sesiune persistentă și operațiile de admin sunt blocate', async ({ page }) => {
  await page.goto(baseURL + '/login');
  await login(page, 'profesor1@catalog.test', 'profesor-dev-123');
  await expect(page.getByRole('heading', { name: 'Importă note' })).toBeVisible();
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Importă note' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Administrare' })).toHaveCount(0);
  await page.goto(baseURL + '/admin/users');
  await expect(page.getByRole('alert')).toHaveText('Nu ai acces la administrare.');
  expect((await page.request.get(baseURL + '/api/users')).status()).toBe(403);
  await page.getByRole('link', { name: 'Catalog' }).click();
  await expect(page.getByRole('heading', { name: 'Catalog' })).toBeVisible();
  await expect(page.getByLabel('Sesiune')).not.toHaveValue('');
  await page.getByRole('button', { name: 'Deconectează-te' }).click();
  await expect(page).toHaveURL(/\/login$/);
});

test('adminul poate edita o disciplină, consulta rapoartele și exporta catalogul', async ({
  page,
}) => {
  await page.goto(baseURL + '/login');
  await login(page, 'admin@catalog.test', 'admin-dev-123');
  await page.getByRole('link', { name: 'Administrare' }).click();
  await page.getByRole('link', { name: 'Discipline' }).click();
  await page.getByRole('button', { name: 'Adaugă', exact: true }).click();
  await page.getByLabel('Cod', { exact: true }).fill('E2E-DEMO');
  await page.getByLabel('Denumire').fill('Disciplină demonstrativă');
  await page.getByLabel('Profesor titular').selectOption({ index: 1 });
  await page.getByRole('button', { name: 'Salvează' }).click();
  await expect(
    page.getByRole('status').filter({ hasText: 'Înregistrarea a fost salvată.' }),
  ).toBeVisible();
  await page.getByLabel('Caută').fill('E2E-DEMO');
  await page.getByRole('button', { name: 'Aplică filtrele' }).click();
  const newRow = page.getByRole('row').filter({ hasText: 'Disciplină demonstrativă' });
  await newRow.getByRole('button', { name: 'Editează' }).click();
  await page.getByLabel('Denumire').fill('Disciplină verificată');
  await page.getByRole('button', { name: 'Salvează' }).click();
  await expect(page.getByRole('row').filter({ hasText: 'Disciplină verificată' })).toBeVisible();

  await page.getByRole('link', { name: 'Rapoarte' }).click();
  await page.getByLabel('Sesiune', { exact: true }).selectOption({ label: '2025-2026-IARNA' });
  await page.getByRole('button', { name: 'Aplică filtrele' }).click();
  await expect(page.getByRole('table').getByRole('columnheader', { name: 'Medie' })).toBeVisible();
  await page.getByLabel('Tip raport').selectOption('distribution');
  await page.getByLabel('Sesiune', { exact: true }).selectOption({ label: '2025-2026-IARNA' });
  await page.getByLabel('Disciplină', { exact: true }).selectOption({ index: 2 });
  await page.getByRole('button', { name: 'Aplică filtrele' }).click();
  await expect(page.getByRole('table').getByRole('row')).toHaveCount(11);

  await page.getByRole('link', { name: 'Catalog' }).click();
  await page.getByLabel('Sesiune', { exact: true }).selectOption({ label: '2025-2026-IARNA' });
  await page.getByRole('button', { name: 'Aplică filtrele' }).click();
  const rows = page.getByRole('table').getByRole('row');
  await expect(rows).toHaveCount(51);
  await page.getByRole('button', { name: 'Încarcă mai multe' }).click();
  await expect(rows).toHaveCount(101);
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Exportă CSV' }).click();
  expect((await download).suggestedFilename()).toMatch(/catalog.*\.csv$/);
});
