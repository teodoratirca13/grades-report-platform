// Rezultatele benchmark-ului DBP, scrise în docs/packages/dbp/:
//   results.md    tabelele generate (nu se editează de mână: `npm run bench:dbp` le rescrie)
//   results.json  aceleași date, pentru comparații între rulări
//   plans/*.txt   EXPLAIN QUERY PLAN pentru fiecare variantă măsurată
// Interpretarea (concluzii, limite) stă în docs/packages/dbp/README.md, scris de mână.
import { mkdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';

const ms = (value) => (value === undefined ? '—' : `${value.toFixed(2)} ms`);
const ratio = (before, after) => (after > 0 ? `${(before / after).toFixed(1)}×` : '—');

function table(header, rows) {
  const lines = [`| ${header.join(' | ')} |`, `| ${header.map(() => '---').join(' | ')} |`];
  for (const row of rows) lines.push(`| ${row.join(' | ')} |`);
  return lines.join('\n');
}

function e1Section(e1) {
  const queries = [...new Set(e1.map((r) => r.query))];
  const variants = [...new Set(e1.map((r) => r.variant))];
  const byKey = new Map(e1.map((r) => [`${r.variant}|${r.query}`, r]));
  const rows = [];
  for (const query of queries) {
    const before = byKey.get(`${variants[0]}|${query}`);
    for (const variant of variants) {
      const r = byKey.get(`${variant}|${query}`);
      rows.push([
        r.queryLabel,
        r.variantLabel,
        ms(r.median),
        ms(r.p95),
        ratio(before.median, r.median),
        `\`plans/${r.plan}.txt\``,
      ]);
    }
  }
  return table(['Interogare', 'Index', 'Mediana', 'p95', 'Câștig (mediana)', 'Plan'], rows);
}

function e2Section(e2) {
  const rows = e2.map((r) => [
    r.collection,
    r.sort,
    r.indexes,
    String(r.page),
    String(r.offset),
    ms(r.offsetMs.median),
    ms(r.offsetMs.p95),
    ms(r.cursorMs.median),
    ms(r.cursorMs.p95),
  ]);
  return table(
    [
      'Colecție',
      'Sortare',
      'Indecși',
      'Pagina',
      'OFFSET',
      'Offset mediana',
      'Offset p95',
      'Cursor mediana',
      'Cursor p95',
    ],
    rows,
  );
}

function e3Section(e3) {
  const rows = e3.map((r) => [
    r.variant === 'naiv' ? 'Buclă naivă (getUploader + COUNT per import)' : 'include + error_count',
    String(r.pageSize),
    String(r.queries),
    ms(r.median),
    ms(r.p95),
  ]);
  return table(['Varianta', 'Importuri pe pagină', 'Interogări SQL', 'Mediana', 'p95'], rows);
}

function importSection(importCost) {
  if (importCost.length === 0) return '_Măsurarea importului a fost omisă (`--import-runs 0`)._';
  const variants = [...new Set(importCost.map((r) => r.variant))];
  const average = (variant, key) => {
    const values = importCost.filter((r) => r.variant === variant).map((r) => r[key]);
    return values.reduce((a, b) => a + b, 0) / values.length;
  };
  const baseTotal = average(variants[0], 'totalMs');
  const baseApply = average(variants[0], 'applyMs');
  const percent = (value, base) =>
    `${value >= base ? '+' : ''}${(((value - base) / base) * 100).toFixed(1)}%`;
  const summary = variants.map((variant) => {
    const label = importCost.find((r) => r.variant === variant).variantLabel;
    const total = average(variant, 'totalMs');
    const apply = average(variant, 'applyMs');
    return [
      label,
      `${Math.round(average(variant, 'validationMs'))} ms`,
      `${Math.round(apply)} ms`,
      `${Math.round(total)} ms`,
      percent(apply, baseApply),
      percent(total, baseTotal),
    ];
  });
  const runs = importCost.map((r) => [
    r.variantLabel,
    String(r.run),
    `${r.validationMs} ms`,
    `${r.applyMs} ms`,
    `${r.totalMs} ms`,
  ]);
  const runCount = importCost.filter((r) => r.variant === variants[0]).length;
  return `Mediile pe ${runCount} rulări; indecșii se adaugă cumulativ, de sus în jos:

${table(['Indecși pe grades', 'Validare', 'Aplicare', 'Total', 'Aplicare față de fără', 'Total față de fără'], summary)}

Fiecare rulare:

${table(['Indecși pe grades', 'Rularea', 'Validare', 'Aplicare', 'Total'], runs)}`;
}

export function renderResults({ meta, e1, e2, e3, importCost }) {
  return `# Rezultatele benchmark-ului DBP (generat)

> Fișier generat de \`npm run bench:dbp\` la ${meta.date}. Nu se editează de mână: interpretarea e
> în [README.md](README.md).

## Configurația

| | |
| --- | --- |
| Procesor | ${meta.cpu} (${meta.cores} nuclee logice) |
| Memorie | ${meta.memoryGb} GB |
| Sistem | ${meta.os} |
| Node.js | ${meta.node} |
| SQLite | ${meta.sqlite} |
| Date | seed ${meta.seed}, ${meta.grades} note; sesiunea ${meta.session}: ${meta.sessionGrades} note; disciplina din R2/R3: ${meta.disciplineGrades} note |
| Metoda | ${meta.warmup} rulare de încălzire + ${meta.runs} rulări cronometrate; mediana și p95 (nearest-rank) |
| Indecșii migrării 009 | ${meta.queryIndexes.map((name) => `\`${name}\``).join(', ')} |

## E1 · Agregare (R1–R3)

${e1Section(e1)}

## E2 · Paginare: OFFSET vs. cursor (${meta.pageSize} rânduri pe pagină)

${e2Section(e2)}

## E3 · N+1 în istoricul importurilor (${meta.historyImports} importuri în bază)

${e3Section(e3)}

## Costul indecșilor la import (${meta.importRows} rânduri, workerul real)

${importSection(importCost)}
`;
}

export async function writeResults(outDir, results) {
  const plansDir = path.join(outDir, 'plans');
  await rm(plansDir, { recursive: true, force: true });
  await mkdir(plansDir, { recursive: true });
  for (const [name, plan] of Object.entries(results.plans)) {
    await writeFile(path.join(plansDir, `${name}.txt`), `${plan}\n`);
  }
  const { plans: _plans, ...data } = results;
  await writeFile(path.join(outDir, 'results.json'), `${JSON.stringify(data, null, 2)}\n`);
  await writeFile(path.join(outDir, 'results.md'), renderResults(results));
}
