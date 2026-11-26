// Fișierele încărcate: calea relativă din baza de date, mutarea din UPLOAD_TMP_DIR în UPLOAD_DIR
// (inclusiv când sunt pe discuri diferite) și ștergerea tolerantă.
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// rename() e înlocuit doar unde testul o cere (EXDEV); altfel e cel real.
const renameMock = vi.hoisted(() => ({ impl: null }));
vi.mock('node:fs/promises', async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    rename: (...args) => (renameMock.impl ?? actual.rename)(...args),
  };
});

const { moveFile, removeFile, resolveStoredPath, storedPathFor } =
  await import('../src/uploads.js');

let dir;

beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), 'catalog-uploads-'));
});

afterEach(async () => {
  renameMock.impl = null;
  await rm(dir, { recursive: true, force: true });
});

const exists = (file) =>
  readFile(file).then(
    () => true,
    () => false,
  );

describe('căile fișierelor', () => {
  it('stored_path e relativ la UPLOAD_DIR; serverul și workerul îl rezolvă la fel', () => {
    expect(storedPathFor(17)).toBe('17.csv');
    const config = { upload: { dir: '/date/uploads' } };
    expect(resolveStoredPath(config, '17.csv')).toBe(path.resolve('/date/uploads/17.csv'));
  });
});

describe('moveFile', () => {
  it('mută fișierul și creează folderul destinație', async () => {
    const from = path.join(dir, 'tmp', 'abc');
    const to = path.join(dir, 'uploads', 'nou', '1.csv');
    await mkdir(path.dirname(from), { recursive: true });
    await writeFile(from, 'matricol\n');
    await moveFile(from, to);
    expect(await readFile(to, 'utf8')).toBe('matricol\n');
    expect(await exists(from)).toBe(false);
  });

  it('pe discuri diferite (EXDEV) copiază și șterge sursa', async () => {
    const from = path.join(dir, 'sursa.csv');
    const to = path.join(dir, 'uploads', '2.csv');
    await writeFile(from, 'continut');
    renameMock.impl = async () => {
      throw Object.assign(new Error('cross-device link not permitted'), { code: 'EXDEV' });
    };
    await moveFile(from, to);
    expect(await readFile(to, 'utf8')).toBe('continut');
    expect(await exists(from)).toBe(false);
  });

  it('alte erori ale lui rename nu sunt ascunse', async () => {
    renameMock.impl = async () => {
      throw Object.assign(new Error('permission denied'), { code: 'EACCES' });
    };
    await expect(moveFile(path.join(dir, 'a'), path.join(dir, 'b'))).rejects.toMatchObject({
      code: 'EACCES',
    });
  });
});

describe('removeFile', () => {
  it('șterge fișierul; unul inexistent sau lipsa căii nu sunt erori', async () => {
    const file = path.join(dir, 'x.csv');
    await writeFile(file, '');
    await removeFile(file);
    expect(await exists(file)).toBe(false);
    await expect(removeFile(file)).resolves.toBeUndefined();
    await expect(removeFile(undefined)).resolves.toBeUndefined();
  });

  it('alte erori sunt propagate (ex. un folder în loc de fișier)', async () => {
    await expect(removeFile(dir)).rejects.toHaveProperty('code');
  });
});
