// Măsurarea din benchmark-ul DBP: o rulare de încălzire (cache-ul de pagini SQLite, JIT-ul, planul
// pregătit), apoi `runs` rulări cronometrate. Se raportează mediana și p95, nu media: o singură
// rulare întârziată de sistemul de operare ar muta media, dar nu și mediana.

/** Percentila `p` (0–100) cu metoda nearest-rank: p95 din 20 de valori e a 19-a cea mai mică. */
export function percentile(sorted, p) {
  if (sorted.length === 0) throw new RangeError('percentile() are nevoie de cel puțin o valoare.');
  const rank = Math.ceil((p / 100) * sorted.length);
  return sorted[Math.min(sorted.length, Math.max(1, rank)) - 1];
}

/** Mediana: valoarea din mijloc sau media celor două din mijloc. */
export function median(sorted) {
  if (sorted.length === 0) throw new RangeError('median() are nevoie de cel puțin o valoare.');
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

const round = (ms) => Math.round(ms * 100) / 100;

/** { runs, median, p95, min, max } în milisecunde, cu 2 zecimale. */
export function summarize(samples) {
  const sorted = [...samples].sort((a, b) => a - b);
  return {
    runs: sorted.length,
    median: round(median(sorted)),
    p95: round(percentile(sorted, 95)),
    min: round(sorted[0]),
    max: round(sorted.at(-1)),
  };
}

/**
 * Rulează `fn` de `warmup` ori fără cronometru, apoi de `runs` ori cu cronometru.
 * Întoarce sumarul și ultimul rezultat al lui `fn` (pentru verificări).
 */
export async function measure(fn, { runs = 20, warmup = 1 } = {}) {
  let result;
  for (let i = 0; i < warmup; i += 1) result = await fn();
  const samples = [];
  for (let i = 0; i < runs; i += 1) {
    const start = performance.now();
    result = await fn();
    samples.push(performance.now() - start);
  }
  return { ...summarize(samples), result };
}
