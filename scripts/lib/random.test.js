import { describe, expect, it } from 'vitest';
import { createRandom, mulberry32 } from './random.js';

describe('mulberry32', () => {
  it('dă aceeași secvență pentru aceeași sămânță și alta pentru altă sămânță', () => {
    const a = mulberry32(42);
    const b = mulberry32(42);
    const c = mulberry32(43);
    const seqA = Array.from({ length: 5 }, a);
    expect(Array.from({ length: 5 }, b)).toEqual(seqA);
    expect(Array.from({ length: 5 }, c)).not.toEqual(seqA);
  });

  it('dă numere în [0, 1)', () => {
    const next = mulberry32(1);
    for (let i = 0; i < 10_000; i += 1) {
      const x = next();
      expect(x).toBeGreaterThanOrEqual(0);
      expect(x).toBeLessThan(1);
    }
  });
});

describe('createRandom', () => {
  it('int() rămâne în interval și atinge ambele capete', () => {
    const random = createRandom(5);
    const seen = new Set(Array.from({ length: 2000 }, () => random.int(1, 10)));
    expect([...seen].sort((x, y) => x - y)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  });

  it('shuffle() e o permutare deterministă', () => {
    const items = Array.from({ length: 50 }, (_, i) => i);
    const first = createRandom(9).shuffle([...items]);
    expect(createRandom(9).shuffle([...items])).toEqual(first);
    expect([...first].sort((x, y) => x - y)).toEqual(items);
    expect(first).not.toEqual(items);
  });

  it('weighted() respectă ponderile zero', () => {
    const random = createRandom(3);
    for (let i = 0; i < 1000; i += 1) expect(random.weighted(['a', 'b'], [0, 1])).toBe('b');
  });

  it('uuid() are formatul unui UUID v4 și e determinist', () => {
    const uuid = createRandom(1).uuid();
    expect(uuid).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(createRandom(1).uuid()).toBe(uuid);
  });

  it('refuză o sămânță care nu e întreg', () => {
    expect(() => createRandom('42')).toThrow(TypeError);
  });
});
