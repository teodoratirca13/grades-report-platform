# Rezultatele benchmark-ului DBP (generat)

> Fișier generat de `npm run bench:dbp` la 2026-11-25T16:19:02.759Z. Nu se editează de mână: interpretarea e
> în [README.md](README.md).

## Configurația

| | |
| --- | --- |
| Procesor | Apple M5 (10 nuclee logice) |
| Memorie | 16 GB |
| Sistem | Darwin 25.6.0 (arm64) |
| Node.js | v26.13.1 |
| SQLite | 3.52.0 |
| Date | seed 42, 200000 note; sesiunea 2025-2026-IARNA: 80000 note; disciplina din R2/R3: 2667 note |
| Metoda | 1 rulare de încălzire + 20 rulări cronometrate; mediana și p95 (nearest-rank) |
| Indecșii migrării 009 | `grades_session_discipline_value_idx`, `grades_session_value_idx`, `grades_session_exam_date_idx` |

## E1 · Agregare (R1–R3)

| Interogare | Index | Mediana | p95 | Câștig (mediana) | Plan |
| --- | --- | --- | --- | --- | --- |
| R1 · situația pe discipline (admin) | Fără index | 63.89 ms | 68.08 ms | 1.0× | `plans/e1-r1-fara-index.txt` |
| R1 · situația pe discipline (admin) | Simplu (session_id) | 27.55 ms | 28.18 ms | 2.3× | `plans/e1-r1-simplu.txt` |
| R1 · situația pe discipline (admin) | Compus (session_id, discipline_id) | 37.72 ms | 38.82 ms | 1.7× | `plans/e1-r1-compus.txt` |
| R1 · situația pe discipline (admin) | Acoperitor (session_id, discipline_id, value): migrarea 009 | 4.18 ms | 4.25 ms | 15.3× | `plans/e1-r1-acoperitor.txt` |
| R1 · situația pe discipline (profesor) | Fără index | 14.69 ms | 14.95 ms | 1.0× | `plans/e1-r1-profesor-fara-index.txt` |
| R1 · situația pe discipline (profesor) | Simplu (session_id) | 13.71 ms | 14.57 ms | 1.1× | `plans/e1-r1-profesor-simplu.txt` |
| R1 · situația pe discipline (profesor) | Compus (session_id, discipline_id) | 8.49 ms | 9.02 ms | 1.7× | `plans/e1-r1-profesor-compus.txt` |
| R1 · situația pe discipline (profesor) | Acoperitor (session_id, discipline_id, value): migrarea 009 | 2.47 ms | 2.55 ms | 5.9× | `plans/e1-r1-profesor-acoperitor.txt` |
| R2 · distribuția notelor | Fără index | 5.27 ms | 5.57 ms | 1.0× | `plans/e1-r2-fara-index.txt` |
| R2 · distribuția notelor | Simplu (session_id) | 7.38 ms | 7.53 ms | 0.7× | `plans/e1-r2-simplu.txt` |
| R2 · distribuția notelor | Compus (session_id, discipline_id) | 1.27 ms | 1.35 ms | 4.1× | `plans/e1-r2-compus.txt` |
| R2 · distribuția notelor | Acoperitor (session_id, discipline_id, value): migrarea 009 | 0.10 ms | 0.11 ms | 52.7× | `plans/e1-r2-acoperitor.txt` |
| R3 · situația pe grupe | Fără index | 5.86 ms | 6.04 ms | 1.0× | `plans/e1-r3-fara-index.txt` |
| R3 · situația pe grupe | Simplu (session_id) | 7.96 ms | 8.05 ms | 0.7× | `plans/e1-r3-simplu.txt` |
| R3 · situația pe grupe | Compus (session_id, discipline_id) | 1.80 ms | 1.96 ms | 3.3× | `plans/e1-r3-compus.txt` |
| R3 · situația pe grupe | Acoperitor (session_id, discipline_id, value): migrarea 009 | 2.14 ms | 2.31 ms | 2.7× | `plans/e1-r3-acoperitor.txt` |

## E2 · Paginare: OFFSET vs. cursor (50 rânduri pe pagină)

| Colecție | Sortare | Indecși | Pagina | OFFSET | Offset mediana | Offset p95 | Cursor mediana | Cursor p95 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| catalog | value | fara-indecsi | 1 | 0 | 50.80 ms | 51.75 ms | 51.04 ms | 51.70 ms |
| catalog | value | fara-indecsi | 500 | 24950 | 95.95 ms | 97.55 ms | 51.49 ms | 52.16 ms |
| catalog | value | fara-indecsi | 1600 | 79950 | 152.88 ms | 154.22 ms | 48.22 ms | 49.58 ms |
| catalog | -examDate | fara-indecsi | 1 | 0 | 51.04 ms | 51.51 ms | 51.00 ms | 51.66 ms |
| catalog | -examDate | fara-indecsi | 500 | 24950 | 97.99 ms | 98.68 ms | 52.29 ms | 56.82 ms |
| catalog | -examDate | fara-indecsi | 1600 | 79950 | 155.95 ms | 157.11 ms | 49.47 ms | 50.01 ms |
| catalog | studentName | fara-indecsi | 1 | 0 | 9.27 ms | 9.38 ms | 9.23 ms | 9.33 ms |
| catalog | studentName | fara-indecsi | 500 | 24950 | 77.22 ms | 77.91 ms | 9.86 ms | 10.38 ms |
| catalog | studentName | fara-indecsi | 1600 | 79950 | 119.35 ms | 120.30 ms | 8.06 ms | 8.34 ms |
| catalog | value | cu-indecsi | 1 | 0 | 0.60 ms | 0.68 ms | 0.60 ms | 0.64 ms |
| catalog | value | cu-indecsi | 10 | 450 | 0.93 ms | 0.99 ms | 0.66 ms | 0.69 ms |
| catalog | value | cu-indecsi | 100 | 4950 | 4.13 ms | 4.60 ms | 0.70 ms | 0.78 ms |
| catalog | value | cu-indecsi | 500 | 24950 | 13.10 ms | 13.25 ms | 0.67 ms | 0.75 ms |
| catalog | value | cu-indecsi | 1000 | 49950 | 22.24 ms | 22.38 ms | 0.99 ms | 1.04 ms |
| catalog | value | cu-indecsi | 1600 | 79950 | 33.05 ms | 33.27 ms | 0.97 ms | 1.04 ms |
| catalog | -examDate | cu-indecsi | 1 | 0 | 0.60 ms | 0.64 ms | 0.60 ms | 0.62 ms |
| catalog | -examDate | cu-indecsi | 10 | 450 | 0.86 ms | 0.98 ms | 0.66 ms | 0.73 ms |
| catalog | -examDate | cu-indecsi | 100 | 4950 | 3.80 ms | 4.08 ms | 0.73 ms | 0.79 ms |
| catalog | -examDate | cu-indecsi | 500 | 24950 | 16.30 ms | 16.56 ms | 0.72 ms | 0.80 ms |
| catalog | -examDate | cu-indecsi | 1000 | 49950 | 32.25 ms | 32.75 ms | 0.70 ms | 0.77 ms |
| catalog | -examDate | cu-indecsi | 1600 | 79950 | 50.92 ms | 51.47 ms | 0.76 ms | 0.90 ms |
| catalog | studentName | cu-indecsi | 1 | 0 | 9.13 ms | 9.26 ms | 9.11 ms | 9.37 ms |
| catalog | studentName | cu-indecsi | 10 | 450 | 12.04 ms | 12.13 ms | 10.22 ms | 10.48 ms |
| catalog | studentName | cu-indecsi | 100 | 4950 | 30.56 ms | 30.93 ms | 10.04 ms | 10.23 ms |
| catalog | studentName | cu-indecsi | 500 | 24950 | 76.75 ms | 77.17 ms | 9.69 ms | 10.06 ms |
| catalog | studentName | cu-indecsi | 1000 | 49950 | 108.78 ms | 109.79 ms | 9.11 ms | 9.51 ms |
| catalog | studentName | cu-indecsi | 1600 | 79950 | 119.82 ms | 122.58 ms | 8.01 ms | 8.33 ms |
| erori | rowNumber | existente | 1 | 0 | 0.33 ms | 0.51 ms | 0.35 ms | 0.38 ms |
| erori | rowNumber | existente | 100 | 4950 | 1.14 ms | 1.24 ms | 0.37 ms | 0.40 ms |
| erori | rowNumber | existente | 1200 | 59950 | 11.17 ms | 11.38 ms | 0.35 ms | 0.40 ms |

## E3 · N+1 în istoricul importurilor (300 importuri în bază)

| Varianta | Importuri pe pagină | Interogări SQL | Mediana | p95 |
| --- | --- | --- | --- | --- |
| Buclă naivă (getUploader + COUNT per import) | 20 | 42 | 4.70 ms | 4.89 ms |
| include + error_count | 20 | 2 | 0.97 ms | 1.07 ms |
| Buclă naivă (getUploader + COUNT per import) | 50 | 102 | 9.58 ms | 9.77 ms |
| include + error_count | 50 | 2 | 1.81 ms | 1.96 ms |

## Costul indecșilor la import (100000 rânduri, workerul real)

Mediile pe 3 rulări; indecșii se adaugă cumulativ, de sus în jos:

| Indecși pe grades | Validare | Aplicare | Total | Aplicare față de fără | Total față de fără |
| --- | --- | --- | --- | --- | --- |
| Fără indecși | 436 ms | 1856 ms | 2292 ms | +0.0% | +0.0% |
| + (session_id, discipline_id, value) | 423 ms | 2823 ms | 3247 ms | +52.1% | +41.6% |
| + (session_id, value) | 417 ms | 3066 ms | 3484 ms | +65.2% | +52.0% |
| + (session_id, exam_date): migrarea 009 completă | 413 ms | 3489 ms | 3902 ms | +88.0% | +70.2% |

Fiecare rulare:

| Indecși pe grades | Rularea | Validare | Aplicare | Total |
| --- | --- | --- | --- | --- |
| Fără indecși | 1 | 469 ms | 1875 ms | 2344 ms |
| + (session_id, discipline_id, value) | 1 | 426 ms | 2829 ms | 3255 ms |
| + (session_id, value) | 1 | 434 ms | 3040 ms | 3474 ms |
| + (session_id, exam_date): migrarea 009 completă | 1 | 412 ms | 3501 ms | 3913 ms |
| Fără indecși | 2 | 431 ms | 1861 ms | 2292 ms |
| + (session_id, discipline_id, value) | 2 | 422 ms | 2824 ms | 3246 ms |
| + (session_id, value) | 2 | 415 ms | 3071 ms | 3486 ms |
| + (session_id, exam_date): migrarea 009 completă | 2 | 418 ms | 3480 ms | 3898 ms |
| Fără indecși | 3 | 409 ms | 1832 ms | 2241 ms |
| + (session_id, discipline_id, value) | 3 | 422 ms | 2817 ms | 3239 ms |
| + (session_id, value) | 3 | 403 ms | 3088 ms | 3491 ms |
| + (session_id, exam_date): migrarea 009 completă | 3 | 410 ms | 3486 ms | 3896 ms |
