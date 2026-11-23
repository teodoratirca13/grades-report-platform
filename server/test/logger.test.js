import { describe, expect, it } from 'vitest';
import { createLogger } from '../src/logger.js';

describe('createLogger', () => {
  it('scrie o linie JSON, doar de la nivelul configurat în sus', () => {
    const lines = [];
    const logger = createLogger({
      level: 'warn',
      write: (line, level) => lines.push([level, line]),
    });
    logger.info('ignorat');
    logger.warn('atenție', { importId: 7 });
    logger.error('eșec', { error: new TypeError('rău') });
    expect(lines.map(([level]) => level)).toEqual(['warn', 'error']);
    const warn = JSON.parse(lines[0][1]);
    expect(warn).toMatchObject({ level: 'warn', message: 'atenție', importId: 7 });
    const error = JSON.parse(lines[1][1]);
    expect(error.error).toMatchObject({ name: 'TypeError', message: 'rău' });
    expect(error.error.stack).toMatch(/TypeError: rău/);
  });

  it('nu scrie nimic cu nivelul silent', () => {
    const lines = [];
    const logger = createLogger({ level: 'silent', write: (line) => lines.push(line) });
    logger.fatal('nimic');
    expect(lines).toEqual([]);
  });
});
