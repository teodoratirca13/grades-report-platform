// Aplicația Express pe o bază temporară, pentru teste cu supertest (fără port).
import { loadConfig } from '../../src/config/index.js';
import { createApp } from '../../src/api/app.js';
import { createLogger } from '../../src/logger.js';
import { createTestDatabase } from './test-db.js';

export const TEST_JWT_SECRET = 'test-secret-test-secret-test-secret-0123';

export function testConfig(overrides = {}) {
  return loadConfig({ NODE_ENV: 'test', JWT_SECRET: TEST_JWT_SECRET, ...overrides });
}

/** Logger care păstrează intrările în memorie, ca testele să verifice ce s-a logat. */
export function memoryLogger() {
  const entries = [];
  const logger = createLogger({ level: 'trace', write: (line) => entries.push(JSON.parse(line)) });
  return { logger, entries };
}

export async function createTestApp({ env = {}, logger } = {}) {
  const db = await createTestDatabase();
  const config = testConfig(env);
  const app = createApp({ config, db, logger });
  return { app, db, config };
}
