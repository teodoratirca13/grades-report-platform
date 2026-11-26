// Rularea completă a benchmark-ului, pe date mici (câteva secunde), ca scriptul să nu se strice
// neobservat între rulările reale. Timpii nu se verifică aici (pe 2.000 de note nu spun nimic), doar
// forma rezultatelor și faptele care nu depind de volum: planurile și numărul de interogări.
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { pageDepths, runDbpBench } from './dbp-bench.js';
import { writeResults } from './report.js';

let dir;
let results;

beforeAll(async () => {
  dir = await mkdtemp(path.join(tmpdir(), 'catalog-bench-test-'));
  results = await runDbpBench({
    workDir: path.join(dir, 'work'),
    grades: 2000,
    students: 300,
    runs: 2,
    historyImports: 60,
    errorRows: 400,
    importRows: 200,
    importRuns: 1,
  });
}, 60_000);

afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe('pageDepths', () => {
  it('ia adâncimile cerute care încap și mereu ultima pagină', () => {
    expect(pageDepths(80_000)).toEqual([1, 10, 100, 500, 1000, 1600]);
    expect(pageDepths(1517)).toEqual([1, 10, 31]);
    expect(pageDepths(30)).toEqual([1]);
  });
});

describe('runDbpBench', () => {
  it('E1: indexul acoperitor e folosit de R1 și R2; fără index, R2 scanează tabelul', () => {
    expect(results.plans['e1-r2-fara-index']).toContain('SCAN g');
    expect(results.plans['e1-r2-acoperitor']).toContain(
      'USING COVERING INDEX grades_session_discipline_value_idx',
    );
    expect(results.plans['e1-r1-acoperitor']).toContain('USING COVERING INDEX');
    expect(results.e1).toHaveLength(4 * 4); // 4 variante × 4 interogări
  });

  it('E2: cu indecși, cursorul caută în index după valoarea din cursor', () => {
    const plan = Object.entries(results.plans).find(
      ([name]) =>
        name.startsWith('e2-catalog-value-asc-cursor') &&
        name.endsWith('cu-indecsi') &&
        !name.includes('-p1-'),
    )[1];
    expect(plan).toContain('USING INDEX grades_session_value_idx (session_id=? AND value>?)');
    expect(plan).not.toContain('TEMP B-TREE');
  });

  it('E3: bucla naivă face 2 + 2 interogări per import; include face 2, oricât de mare e pagina', () => {
    const queries = Object.fromEntries(
      results.e3.map((r) => [`${r.variant}-${r.pageSize}`, r.queries]),
    );
    expect(queries).toEqual({ 'naiv-20': 42, 'include-20': 2, 'naiv-50': 102, 'include-50': 2 });
  });

  it('costul importului: workerul real aplică fișierul fără și cu indecși', () => {
    expect(results.importCost.map((r) => r.variant)).toEqual([
      'fara-indecsi',
      'acoperitor',
      'acoperitor-value',
      'migrarea-009',
    ]);
    for (const run of results.importCost) expect(run.totalMs).toBeGreaterThanOrEqual(0);
  });

  it('scrie results.md, results.json și planurile', async () => {
    const out = path.join(dir, 'out');
    await writeResults(out, results);
    const markdown = await readFile(path.join(out, 'results.md'), 'utf8');
    expect(markdown).toContain('## E1 · Agregare (R1–R3)');
    expect(markdown).toContain('## Costul indecșilor la import');
    const json = JSON.parse(await readFile(path.join(out, 'results.json'), 'utf8'));
    expect(json).not.toHaveProperty('plans');
    expect((await readdir(path.join(out, 'plans'))).length).toBe(Object.keys(results.plans).length);
  });
});
