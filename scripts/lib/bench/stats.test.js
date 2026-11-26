import { describe, expect, it } from 'vitest';
import { measure, median, percentile, summarize } from './stats.js';

describe('statistica benchmark-ului', () => {
  const twenty = Array.from({ length: 20 }, (_, i) => i + 1); // 1 … 20

  it('mediana: valoarea din mijloc sau media celor două', () => {
    expect(median([1, 2, 3])).toBe(2);
    expect(median(twenty)).toBe(10.5);
  });

  it('p95 nearest-rank: din 20 de valori, a 19-a', () => {
    expect(percentile(twenty, 95)).toBe(19);
    expect(percentile(twenty, 100)).toBe(20);
    expect(percentile([7], 95)).toBe(7);
    expect(() => percentile([], 95)).toThrow(RangeError);
  });

  it('summarize sortează și rotunjește la 2 zecimale', () => {
    expect(summarize([3.14159, 1, 2])).toEqual({
      runs: 3,
      median: 2,
      p95: 3.14,
      min: 1,
      max: 3.14,
    });
  });

  it('measure: încălzirea nu intră în statistică', async () => {
    let calls = 0;
    const { runs, result } = await measure(() => ++calls, { runs: 5, warmup: 2 });
    expect(calls).toBe(7);
    expect(runs).toBe(5);
    expect(result).toBe(7);
  });
});
