// Fiecare test lucrează pe o bază nouă, într-un fișier temporar, cu migrările aplicate.
// Nu se folosește seed-ul mare (Contracte → „Calitate și instrumente”).
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createDatabase, migrateUp } from '../../src/db/index.js';

export async function createTestDatabase() {
  const dir = await mkdtemp(path.join(tmpdir(), 'catalog-test-'));
  const storage = path.join(dir, 'test.sqlite');
  const db = createDatabase({ storage });
  await migrateUp(db.sequelize);
  return {
    ...db,
    storage,
    async destroy() {
      await db.close();
      await rm(dir, { recursive: true, force: true });
    },
  };
}
