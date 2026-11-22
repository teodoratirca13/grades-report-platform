// Generator pseudo-aleator determinist (mulberry32): aceeași sămânță dă mereu aceleași date.
// Seed-ul și generatorul de CSV îl folosesc în loc de Math.random(), ca măsurătorile DBP și
// testele să fie reproductibile.

/** mulberry32: întoarce o funcție care dă numere în [0, 1). */
export function mulberry32(seed) {
  let state = seed >>> 0;
  return function next() {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function createRandom(seed) {
  if (!Number.isInteger(seed)) throw new TypeError('Sămânța trebuie să fie un număr întreg.');
  const next = mulberry32(seed);

  /** Întreg în [min, max], inclusiv capetele. */
  const int = (min, max) => min + Math.floor(next() * (max - min + 1));

  const pick = (items) => items[int(0, items.length - 1)];

  /** Alege o valoare după ponderi (aceeași lungime ca `values`). */
  const weighted = (values, weights) => {
    const total = weights.reduce((sum, w) => sum + w, 0);
    let roll = next() * total;
    for (let i = 0; i < values.length; i += 1) {
      roll -= weights[i];
      if (roll < 0) return values[i];
    }
    return values[values.length - 1];
  };

  /** Fisher–Yates, pe loc. */
  const shuffle = (items) => {
    for (let i = items.length - 1; i > 0; i -= 1) {
      const j = int(0, i);
      [items[i], items[j]] = [items[j], items[i]];
    }
    return items;
  };

  /** UUID v4 ca format, dar determinist (pentru cheile de idempotență generate). */
  const uuid = () => {
    const bytes = Array.from({ length: 16 }, () => int(0, 255));
    bytes[6] = (bytes[6] & 0x0f) | 0x40;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    const hex = bytes.map((b) => b.toString(16).padStart(2, '0')).join('');
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
  };

  return { next, int, pick, weighted, shuffle, uuid };
}
