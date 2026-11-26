import { EventEmitter } from 'node:events';
import { describe, expect, it } from 'vitest';
import { csvCell, csvLine, drainOrClose, startCsvResponse } from '../../src/services/csv-export.js';
import { startOfNextZonedDay, startOfZonedDay } from '../../src/time.js';

describe('csvCell', () => {
  it('lasă neschimbate textul simplu și numerele', () => {
    expect(csvCell('IE10234')).toBe('IE10234');
    expect(csvCell(9)).toBe('9');
    expect(csvCell(-3)).toBe('-3');
  });

  it('null / undefined devin celule goale', () => {
    expect(csvCell(null)).toBe('');
    expect(csvCell(undefined)).toBe('');
  });

  it.each(['=SUM(A1:A2)', '+1', '-1+2', '@cmd', '\tx'])(
    'protejează %j la CSV injection cu un apostrof',
    (value) => {
      expect(csvCell(value).replace(/^"/, '')).toMatch(/^'/);
    },
  );

  it('pune între ghilimele valorile cu separator, ghilimele sau sfârșit de linie', () => {
    expect(csvCell('a,b')).toBe('"a,b"');
    expect(csvCell('zis "da"')).toBe('"zis ""da"""');
    expect(csvCell('două\nlinii')).toBe('"două\nlinii"');
  });

  it('csvLine: virgulă și CRLF', () => {
    expect(csvLine([1, null, 'Ștefan'])).toBe('1,,Ștefan\r\n');
  });
});

/** Un răspuns HTTP fals al cărui buffer e mereu plin: fiecare write() cere așteptarea lui drain. */
function slowResponse() {
  const res = new EventEmitter();
  res.chunks = [];
  res.status = () => res;
  res.set = () => res;
  res.write = (chunk) => {
    res.chunks.push(chunk);
    queueMicrotask(() => res.emit('drain'));
    return false;
  };
  res.end = () => res.emit('finish');
  return res;
}

describe('scrierea în streaming', () => {
  it('drainOrClose scoate ambii listeneri, indiferent care eveniment vine primul', async () => {
    for (const event of ['drain', 'close']) {
      const res = new EventEmitter();
      const waiting = drainOrClose(res);
      res.emit(event);
      await waiting;
      expect([res.listenerCount('drain'), res.listenerCount('close')]).toEqual([0, 0]);
    }
  });

  it('un export lung nu adună listeneri pe răspuns (la fiecare drain)', async () => {
    const res = slowResponse();
    const csv = startCsvResponse(res, { filename: 'x.csv', header: ['a'] });
    for (let i = 0; i < 50; i += 1) await csv.writeRow([i]);
    await csv.end();
    expect(res.chunks).toHaveLength(51);
    // Rămâne doar listenerul `close` care urmărește închiderea conexiunii.
    expect(res.listenerCount('close')).toBe(1);
    expect(res.listenerCount('drain')).toBe(0);
    expect(res.listenerCount('error')).toBe(0);
  });
});

describe('zilele din România (C11)', () => {
  it('începutul zilei, iarna (UTC+2) și vara (UTC+3)', () => {
    expect(startOfZonedDay('2027-01-25').toISOString()).toBe('2027-01-24T22:00:00.000Z');
    expect(startOfZonedDay('2027-07-01').toISOString()).toBe('2027-06-30T21:00:00.000Z');
  });

  it('ziua următoare, inclusiv la schimbarea orei și la final de an', () => {
    // 2027-03-28: ora de vară începe la 03:00 → ziua are 23 de ore.
    expect(startOfNextZonedDay('2027-03-27').toISOString()).toBe('2027-03-27T22:00:00.000Z');
    expect(startOfNextZonedDay('2027-03-28').toISOString()).toBe('2027-03-28T21:00:00.000Z');
    expect(startOfNextZonedDay('2026-12-31').toISOString()).toBe('2026-12-31T22:00:00.000Z');
  });
});
