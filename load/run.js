import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { cpus, platform, release, totalmem } from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { loadConfig } from '../server/src/config/index.js';
import { createApp } from '../server/src/api/app.js';
import { createDatabase } from '../server/src/db/index.js';
import { createLogger } from '../server/src/logger.js';
import { createServer as createNotifications } from '../mock-notifications/server.js';
import { runSeed } from '../scripts/lib/run-seed.js';
import { loadCatalog } from '../scripts/lib/load-catalog.js';
import { generateCsv, todayInBucharest } from '../scripts/lib/csv-generator.js';

export function isolatedEnv(directory, notifyPort = 0) {
  return {
    ...process.env,
    NODE_ENV: 'test',
    JWT_SECRET: randomUUID() + randomUUID(),
    COOKIE_SECURE: 'false',
    DATABASE_PATH: path.join(directory, 'catalog.sqlite'),
    UPLOAD_DIR: path.join(directory, 'uploads'),
    UPLOAD_TMP_DIR: path.join(directory, 'tmp'),
    NOTIFY_URL: 'http://127.0.0.1:' + (notifyPort || 4010) + '/notifications',
    LOG_LEVEL: 'warn',
    FAULT_CRASH_AT_ROW: '',
    FAULT_FAIL_AT_ROW: '',
    FAULT_FAIL_ONCE_AT_ROW: '',
  };
}

export async function listen(app, port = 0) {
  return new Promise((resolve, reject) => {
    const server = app.listen(port, '127.0.0.1', () => resolve(server));
    server.once('error', reject);
  });
}

function startChild(command, args, env, stdio = 'inherit') {
  const child = spawn(command, args, { env, stdio, windowsHide: true });
  const result = new Promise((resolve) => {
    child.once('error', (error) => resolve({ error }));
    child.once('close', (code) => resolve({ code }));
  });
  return { child, result };
}

async function stopChild({ child, result }) {
  if (child.exitCode === null) child.kill();
  await result;
}

async function login(base) {
  const response = await fetch(base + '/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'admin@catalog.test', password: 'admin-dev-123' }),
  });
  if (!response.ok) throw new Error('Autentificarea pentru k6 a eșuat: ' + response.status);
  return response.headers.get('set-cookie').split(';')[0];
}

async function enqueue(base, cookie, csv, name) {
  const body = new FormData();
  body.set('file', new Blob([csv], { type: 'text/csv' }), name);
  const started = performance.now();
  const response = await fetch(base + '/api/imports', {
    method: 'POST',
    headers: { cookie, 'Idempotency-Key': randomUUID() },
    body,
  });
  const job = await response.json();
  if (response.status !== 202) throw new Error(JSON.stringify(job));
  return { id: job.id, uploadMs: Math.round(performance.now() - started), start: Date.now() };
}

async function waitJobs(base, cookie, submissions) {
  const deadline = Date.now() + 300_000;
  const pending = new Map(submissions.map((job) => [job.id, job]));
  const completed = [];
  while (pending.size && Date.now() < deadline) {
    for (const [id, submission] of pending) {
      const response = await fetch(base + '/api/imports/' + id, { headers: { cookie } });
      if (!response.ok) throw new Error('Nu se poate verifica importul ' + id);
      const job = await response.json();
      if (['COMPLETED', 'FAILED', 'CANCELLED'].includes(job.status)) {
        completed.push({
          id,
          status: job.status,
          appliedRows: job.appliedRows,
          failureCode: job.failureCode,
          uploadMs: submission.uploadMs,
          elapsedMs: Date.parse(job.finishedAt) - submission.start,
        });
        pending.delete(id);
      }
    }
    if (pending.size) await delay(1000);
  }
  return [...completed, ...[...pending.keys()].map((id) => ({ id, status: 'TIMEOUT' }))];
}

function resourceSampler(worker) {
  const cpu = process.cpuUsage();
  const started = performance.now();
  let apiPeak = process.memoryUsage().rss;
  let workerPeak = 0;
  let workerCpu = 0;
  let sampling = false;
  const timer = setInterval(async () => {
    apiPeak = Math.max(apiPeak, process.memoryUsage().rss);
    if (!worker?.pid || sampling) return;
    sampling = true;
    const command = platform() === 'win32' ? 'powershell.exe' : 'ps';
    const args =
      platform() === 'win32'
        ? [
            '-NoProfile',
            '-Command',
            '$p=Get-Process -Id ' +
              worker.pid +
              ' -ErrorAction SilentlyContinue; if($p){$p.CPU.ToString([cultureinfo]::InvariantCulture); $p.WorkingSet64}',
          ]
        : ['-p', String(worker.pid), '-o', 'times=,rss='];
    const processSample = startChild(command, args, process.env, ['ignore', 'pipe', 'ignore']);
    let output = '';
    processSample.child.stdout.setEncoding('utf8').on('data', (part) => {
      output += part;
    });
    await processSample.result;
    const [seconds, memory] = output.trim().split(/\s+/).map(Number);
    if (Number.isFinite(memory)) {
      workerPeak = Math.max(workerPeak, memory * (platform() === 'win32' ? 1 : 1024));
      workerCpu = Math.max(workerCpu, seconds);
    }
    sampling = false;
  }, 2000);
  return () => {
    clearInterval(timer);
    const usage = process.cpuUsage(cpu);
    const elapsed = performance.now() - started;
    const mb = (bytes) => Math.round(bytes / 1048576);
    return {
      apiProcessCpuPctOneCore: Math.round((usage.user + usage.system) / (elapsed * 10)),
      apiProcessPeakRssMiB: mb(apiPeak),
      workerCpuPctOneCore: workerPeak ? Math.round((workerCpu * 100000) / elapsed) : null,
      workerPeakRssMiB: workerPeak ? mb(workerPeak) : null,
    };
  };
}

async function runLevel(root, vus, count, duration, rows, seedGrades) {
  const directory = await mkdtemp(path.join(root, 'run-'));
  const notifications = await listen(createNotifications());
  const configEnv = isolatedEnv(directory, notifications.address().port);
  const config = loadConfig(configEnv);
  await runSeed({ storage: config.databasePath, seed: 42, students: 8000, grades: seedGrades });
  const db = createDatabase({ storage: config.databasePath });
  const server = await listen(createApp({ config, db, logger: createLogger({ level: 'warn' }) }));
  let worker;
  try {
    const catalog = await loadCatalog(db.sequelize);
    const base = 'http://127.0.0.1:' + server.address().port;
    const cookie = await login(base);
    const submissions = await Promise.all(
      Array.from({ length: count }, (_, i) => {
        const csv = generateCsv({
          catalog,
          today: todayInBucharest(),
          seed: 42,
          rows,
          partition: i + 1 + '/' + count,
        });
        return enqueue(base, cookie, csv.text, 'incarcare-' + (i + 1) + '.csv');
      }),
    );
    worker = startChild(process.execPath, ['server/src/worker/index.js'], configEnv, [
      'ignore',
      'ignore',
      'inherit',
    ]);
    const stopSampling = resourceSampler(worker.child);
    const status = waitJobs(base, cookie, submissions).then(
      (jobs) => ({ jobs }),
      (error) => ({ error }),
    );
    let resultFile;
    let exit;
    if (vus) {
      resultFile = path.join(directory, 'k6.json');
      const session = await db.models.Session.findOne({ where: { code: '2025-2026-IARNA' } });
      const discipline = await db.models.Discipline.findOne();
      const workload = startChild(
        process.env.K6_BIN || 'k6',
        ['run', '--quiet', 'load/catalog.js'],
        {
          ...process.env,
          BASE_URL: base,
          AUTH_COOKIE: cookie,
          VUS: String(vus),
          DURATION: duration,
          SESSION: String(session.id),
          DISCIPLINE: String(discipline.id),
          JOBS: JSON.stringify(submissions.map(({ id }) => id)),
          RESULT_FILE: resultFile,
        },
      );
      const result = await workload.result;
      if (result.error) {
        stopSampling();
        throw result.error;
      }
      exit = result.code;
    }
    const jobsResult = await status;
    const resources = stopSampling();
    if (jobsResult.error) throw jobsResult.error;
    const data = resultFile ? JSON.parse(await readFile(resultFile, 'utf8')) : null;
    const values = (metric) => data?.metrics[metric]?.values;
    return {
      vus,
      imports: count,
      rowsPerImport: rows,
      seedGrades,
      duration: vus ? duration : null,
      exit,
      jobs: jobsResult.jobs,
      resources,
      requests: values('http_reqs')?.count,
      throughput: values('http_reqs')?.rate,
      p50Ms: values('reports_and_lists_ms')?.['p(50)'],
      p95Ms: values('reports_and_lists_ms')?.['p(95)'],
      errorRate: values('catalog_errors')?.rate,
      k6Raw: path.relative('.', resultFile ?? directory),
    };
  } finally {
    if (worker) await stopChild(worker);
    const closed = new Promise((resolve) => server.close(resolve));
    server.closeAllConnections();
    await closed;
    await db.close();
    notifications.closeAllConnections();
    await new Promise((resolve) => notifications.close(resolve));
  }
}

async function main() {
  const root = path.resolve('data', 'capacity');
  await mkdir(root, { recursive: true });
  const small = process.argv.includes('--smoke');
  const results = {
    environment: {
      os: platform() + ' ' + release(),
      cpu: cpus()[0]?.model,
      logicalCpus: cpus().length,
      memoryGiB: Math.round(totalmem() / 1073741824),
      node: process.version,
    },
    measurements: [],
  };
  const rows = small ? 100 : 100_000;
  const seed = small ? 1000 : 200_000;
  const report = path.join(root, small ? 'smoke-results.json' : 'results.json');
  for (const vus of small ? [0, 5] : [0, 5, 20, 50]) {
    const result = await runLevel(root, vus, vus ? 5 : 1, small ? '8s' : '3m', rows, seed);
    results.measurements.push(result);
    await writeFile(report, JSON.stringify(results, null, 2) + '\n');
    console.log(JSON.stringify(result));
  }
  if (
    results.measurements.some(
      ({ jobs, exit }) =>
        (exit && exit !== 0) ||
        jobs.some((job) => job.status !== 'COMPLETED' || job.appliedRows !== rows),
    )
  ) {
    process.exitCode = 1;
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve('load/run.js')) await main();
