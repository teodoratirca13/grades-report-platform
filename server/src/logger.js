// Logger minimal, cu nivelul din LOG_LEVEL. Scrie o linie JSON pe eveniment (stderr pentru
// warn/error), ca logurile să poată fi filtrate ușor. Stack trace-urile ajung DOAR aici, niciodată
// în răspunsurile API.
const LEVELS = Object.freeze({ trace: 10, debug: 20, info: 30, warn: 40, error: 50, fatal: 60 });

function serialize(value) {
  if (value instanceof Error) {
    return { name: value.name, message: value.message, code: value.code, stack: value.stack };
  }
  return value;
}

/**
 * @param {object} [options]
 * @param {string} [options.level] trace | debug | info | warn | error | fatal | silent
 * @param {(line: string, level: string) => void} [options.write] destinația (implicit consola)
 */
export function createLogger({ level = 'info', write } = {}) {
  const threshold = level === 'silent' ? Infinity : (LEVELS[level] ?? LEVELS.info);
  const output =
    write ??
    ((line, lvl) =>
      (LEVELS[lvl] >= LEVELS.warn ? process.stderr : process.stdout).write(`${line}\n`));

  const log = (lvl) => (message, context) => {
    if (LEVELS[lvl] < threshold) return;
    const entry = { time: new Date().toISOString(), level: lvl, message };
    if (context !== undefined) {
      for (const [key, value] of Object.entries(context)) entry[key] = serialize(value);
    }
    output(JSON.stringify(entry), lvl);
  };

  return Object.fromEntries(Object.keys(LEVELS).map((lvl) => [lvl, log(lvl)]));
}

/** Logger care nu scrie nimic (teste). */
export const silentLogger = createLogger({ level: 'silent' });
