// Durata cererilor API în log: debug pentru fiecare, warn pentru cele lente, fără query (date
// personale), și pentru cererile abandonate de client.
import { createServer } from 'node:http';
import express from 'express';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createRequestLog } from '../../src/api/middleware/request-log.js';
import { createLogger } from '../../src/logger.js';

function setup({ slowMs = 50, level = 'debug' } = {}) {
  const entries = [];
  const logger = createLogger({ level, write: (line) => entries.push(JSON.parse(line)) });
  const app = express();
  app.use('/api', createRequestLog(logger, { slowMs }));
  app.get('/api/rapid', (_req, res) => res.json({ ok: true }));
  app.get('/api/lent', (_req, res) => setTimeout(() => res.json({ ok: true }), slowMs + 30));
  app.get('/api/blocat', () => {}); // nu răspunde niciodată
  return { app, entries };
}

describe('createRequestLog', () => {
  it('loghează fiecare cerere la debug, cu ruta completă, statusul și durata, fără query', async () => {
    const { app, entries } = setup();
    await request(app).get('/api/rapid?matricol=IE10234').expect(200);
    expect(entries).toEqual([
      expect.objectContaining({
        level: 'debug',
        message: 'Cerere',
        method: 'GET',
        path: '/api/rapid',
        status: 200,
        ms: expect.any(Number),
      }),
    ]);
    expect(JSON.stringify(entries)).not.toContain('IE10234');
  });

  it('o cerere lentă apare ca warn și la nivelul implicit (info)', async () => {
    const { app, entries } = setup({ level: 'info' });
    await request(app).get('/api/rapid').expect(200);
    await request(app).get('/api/lent').expect(200);
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({ level: 'warn', message: 'Cerere lentă', path: '/api/lent' });
    expect(entries[0].ms).toBeGreaterThanOrEqual(50);
  });

  it('o cerere abandonată de client e logată ca aborted', async () => {
    const { app, entries } = setup({ slowMs: 10_000 });
    const server = createServer(app).listen(0);
    const { port } = server.address();
    const controller = new AbortController();
    const pending = fetch(`http://127.0.0.1:${port}/api/blocat`, { signal: controller.signal });
    await new Promise((resolve) => setTimeout(resolve, 50));
    controller.abort();
    await pending.catch(() => {});
    await new Promise((resolve) => setTimeout(resolve, 50));
    server.closeAllConnections();
    server.close();
    expect(entries).toEqual([expect.objectContaining({ path: '/api/blocat', aborted: true })]);
  });
});
