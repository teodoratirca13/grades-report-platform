import { describe, expect, it, vi } from 'vitest';
import { keepAwake } from './keep-awake.js';

function fakeSpawn() {
  const child = { on: vi.fn(), unref: vi.fn(), kill: vi.fn() };
  const spawnFn = vi.fn(() => child);
  return { spawnFn, child };
}

describe('keepAwake', () => {
  it('pe macOS pornește caffeinate -i legat de procesul curent și îl oprește la stop()', () => {
    const { spawnFn, child } = fakeSpawn();
    const awake = keepAwake({ platform: 'darwin', spawnFn });
    expect(awake.active).toBe(true);
    expect(spawnFn).toHaveBeenCalledWith('caffeinate', ['-i', '-w', String(process.pid)], {
      stdio: 'ignore',
    });
    expect(child.unref).toHaveBeenCalled();
    awake.stop();
    expect(child.kill).toHaveBeenCalled();
  });

  it('pe alte sisteme nu face nimic', () => {
    const { spawnFn } = fakeSpawn();
    const awake = keepAwake({ platform: 'linux', spawnFn });
    expect(awake.active).toBe(false);
    expect(spawnFn).not.toHaveBeenCalled();
    expect(() => awake.stop()).not.toThrow();
  });

  it('dacă pornirea eșuează, măsurătoarea continuă fără protecție', () => {
    const spawnFn = vi.fn(() => {
      throw new Error('ENOENT');
    });
    expect(keepAwake({ platform: 'darwin', spawnFn }).active).toBe(false);
  });
});
