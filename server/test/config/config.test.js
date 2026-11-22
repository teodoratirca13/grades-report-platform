import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { ConfigError, ROOT_DIR, loadConfig } from '../../src/config/index.js';
import { EXAMPLE_JWT_SECRET } from '../../src/config/schema.js';

const SECRET = 'x'.repeat(32);

const problemsOf = (env) => {
  try {
    loadConfig(env);
  } catch (error) {
    expect(error).toBeInstanceOf(ConfigError);
    return error.problems;
  }
  throw new Error('loadConfig trebuia să eșueze');
};

describe('loadConfig (C20)', () => {
  it('refuză pornirea fără JWT_SECRET, cu un mesaj clar', () => {
    expect(problemsOf({})).toEqual([expect.stringMatching(/^JWT_SECRET: lipsește/)]);
  });

  it('refuză un JWT_SECRET mai scurt de 32 de caractere', () => {
    expect(problemsOf({ JWT_SECRET: 'scurt' })).toEqual([
      expect.stringMatching(/JWT_SECRET: .*32/),
    ]);
  });

  it('raportează toate problemele odată, nu doar prima', () => {
    const problems = problemsOf({ PORT: 'abc', NODE_ENV: 'staging', COOKIE_SECURE: 'poate' });
    expect(problems.map((p) => p.split(':')[0]).sort()).toEqual([
      'COOKIE_SECURE',
      'JWT_SECRET',
      'NODE_ENV',
      'PORT',
    ]);
  });

  it('aplică valorile implicite din contracte', () => {
    const config = loadConfig({ JWT_SECRET: SECRET });
    expect(config).toMatchObject({
      env: 'development',
      port: 3000,
      databasePath: path.join(ROOT_DIR, 'data/catalog.sqlite'),
      auth: {
        jwtExpiresIn: '8h',
        sessionSeconds: 8 * 3600,
        cookieSecure: false,
        loginRateLimit: 10,
      },
      upload: {
        dir: path.join(ROOT_DIR, 'data/uploads'),
        tmpDir: path.join(ROOT_DIR, 'data/tmp'),
        maxBytes: 50 * 1024 * 1024,
      },
      worker: {
        batchSize: 1000,
        concurrency: 5,
        pollIntervalMs: 1000,
        leaseDurationMs: 30_000,
        heartbeatIntervalMs: 10_000,
        maxAttempts: 3,
        invalidThreshold: 0.05,
      },
      notify: { url: 'http://localhost:4010/notifications', timeoutMs: 3000, mockPort: 4010 },
      logLevel: 'info',
    });
    expect(Object.isFrozen(config.worker)).toBe(true);
  });

  it('convertește tipurile din text', () => {
    const config = loadConfig({
      JWT_SECRET: SECRET,
      PORT: '8080',
      COOKIE_SECURE: 'true',
      INVALID_THRESHOLD: '0.1',
    });
    expect(config.port).toBe(8080);
    expect(config.auth.cookieSecure).toBe(true);
    expect(config.worker.invalidThreshold).toBe(0.1);
  });

  it('validează JWT_EXPIRES_IN și îl transformă în secunde', () => {
    expect(loadConfig({ JWT_SECRET: SECRET, JWT_EXPIRES_IN: '30m' }).auth.sessionSeconds).toBe(
      1800,
    );
    expect(loadConfig({ JWT_SECRET: SECRET, JWT_EXPIRES_IN: '1d' }).auth.sessionSeconds).toBe(
      86_400,
    );
    expect(problemsOf({ JWT_SECRET: SECRET, JWT_EXPIRES_IN: '8 ore' })).toEqual([
      expect.stringMatching(/^JWT_EXPIRES_IN/),
    ]);
  });

  it('refuză în producție secretul din .env.example', () => {
    expect(problemsOf({ NODE_ENV: 'production', JWT_SECRET: EXAMPLE_JWT_SECRET })).toEqual([
      expect.stringMatching(/JWT_SECRET: în producție/),
    ]);
    expect(loadConfig({ NODE_ENV: 'development', JWT_SECRET: EXAMPLE_JWT_SECRET }).env).toBe(
      'development',
    );
  });

  it('refuză un BATCH_SIZE peste 4000 (C7) și un heartbeat mai lung decât lease-ul', () => {
    const problems = problemsOf({
      JWT_SECRET: SECRET,
      BATCH_SIZE: '5000',
      HEARTBEAT_INTERVAL_MS: '30000',
    });
    expect(problems).toEqual([
      expect.stringMatching(/^BATCH_SIZE/),
      expect.stringMatching(/^HEARTBEAT_INTERVAL_MS/),
    ]);
  });

  it('citește variabilele de injectare a defectelor doar cu NODE_ENV=test', () => {
    const faults = { FAULT_CRASH_AT_ROW: '50', FAULT_FAIL_AT_ROW: '', FAULT_FAIL_ONCE_AT_ROW: '7' };
    expect(loadConfig({ JWT_SECRET: SECRET, NODE_ENV: 'test', ...faults }).worker.faults).toEqual({
      crashAtRow: 50,
      failAtRow: null,
      failOnceAtRow: 7,
    });
    expect(
      loadConfig({ JWT_SECRET: SECRET, NODE_ENV: 'production', ...faults }).worker.faults,
    ).toEqual({ crashAtRow: null, failAtRow: null, failOnceAtRow: null });
  });
});
