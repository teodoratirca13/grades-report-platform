import { createServer as createHttpServer } from 'node:http';

export function createServer() {
  let mode = 'ok';
  const accepted = new Set();

  return createHttpServer(async (request, response) => {
    function reply(status) {
      response.writeHead(status).end();
    }

    if (request.method !== 'POST' || !['/notifications', '/__control'].includes(request.url)) {
      reply(404);
      return;
    }

    const chunks = [];
    let size = 0;
    let body;
    try {
      for await (const chunk of request.iterator({ destroyOnReturn: false })) {
        size += chunk.length;
        if (size > 16_384) {
          request.resume();
          reply(413);
          return;
        }
        chunks.push(chunk);
      }
      body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    } catch {
      reply(400);
      return;
    }

    if (request.url === '/__control') {
      if (!['ok', 'error', 'timeout'].includes(body?.mode)) {
        reply(400);
        return;
      }
      mode = body.mode;
      reply(200);
      return;
    }

    const key = request.headers['idempotency-key'];
    if (
      !Number.isSafeInteger(body?.importId) ||
      body.importId < 1 ||
      !Number.isSafeInteger(body.runNumber) ||
      body.runNumber < 1 ||
      key !== `import-${body.importId}-run-${body.runNumber}` ||
      !['COMPLETED', 'FAILED', 'CANCELLED'].includes(body.status) ||
      !['totalRows', 'appliedRows', 'skippedRows', 'invalidRows'].every(
        (field) => Number.isSafeInteger(body[field]) && body[field] >= 0,
      ) ||
      !(body.failureCode === null || typeof body.failureCode === 'string') ||
      typeof body.finishedAt !== 'string' ||
      Number.isNaN(Date.parse(body.finishedAt))
    ) {
      reply(400);
      return;
    }
    if (accepted.has(key)) {
      reply(202);
      return;
    }
    if (mode === 'timeout') return;
    if (mode === 'error') {
      reply(500);
      return;
    }
    accepted.add(key);
    reply(202);
  });
}
