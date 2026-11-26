# ADR DBP · Indecși acoperitori, cursor și agregare la cerere

## Context

Tabelul `grades` are 200.000 de note (seed 42), iar o sesiune are până la 80.000. Rapoartele R1–R3
agregă notele unei sesiuni, catalogul (R4) le listează pe pagini, istoricul importurilor afișează
uploaderul și numărul de erori. Obiectivele stabilite de echipă (D19): p95 sub 500 ms pentru
rapoarte și liste la 20 de utilizatori virtuali, rata erorilor sub 1% și un import de 100.000 de
rânduri în sub 2 minute. Migrările de bază conțin doar indecșii unici. Importurile de 100.000 de
rânduri scriu în același tabel, deci fiecare index are un cost.

## Decizie

- **Agregare la cerere, în SQL**, pe `grades`, cu rotunjirea în SQL (C10).
- **Trei indecși pe `grades`**, într-o migrare separată (009), aleși după planuri:
  `(session_id, discipline_id, value)` acoperă R1 și R2; `(session_id, value)` și
  `(session_id, exam_date)` dau ordinea catalogului fără sortare. `id` nu se scrie: e rowid-ul,
  adăugat de SQLite la finalul fiecărui index.
- **Cursor (keyset)** pentru catalog și erorile pe rând, cu `id` ca ultimă cheie (C18).
  **Offset** pentru colecțiile mici (istoricul importurilor, listele de administrare), unde
  utilizatorul vrea să sară la o pagină anume.
- **`include` + contorul `error_count`** pentru istoricul importurilor, nu interogări per import.
- **Un indiciu pentru planificator** (`+session_id`) doar pentru sortarea după nume fără
  disciplină. Fără el, indexul `(session_id, value)` încetinea de 4 ori sortarea implicită a
  catalogului.

## Alternative evaluate

| Opțiune                                                   | Rezultat măsurat (docs/packages/dbp/)                                                                                                                      |
| --------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Fără indecși suplimentari                                 | R1 63,9 ms, catalogul ≈ 50 ms pe pagină; importul cel mai rapid (2,3 s / 100.000 de rânduri)                                                               |
| Index simplu `(session_id)`                               | R1 27,6 ms, dar R2 și R3 mai lente decât fără index (0,7×): citiri împrăștiate din tabel                                                                   |
| Index compus `(session_id, discipline_id)`                | R2 1,3 ms, R3 1,8 ms; R1 37,7 ms, mai lent decât indexul simplu (parcurge tabelul în ordinea disciplinelor)                                                |
| **Index acoperitor `(session_id, discipline_id, value)`** | **R1 4,2 ms (15,3×), R2 0,10 ms (52,7×)**; +955 ms la un import de 100.000                                                                                 |
| Index pe 4 coloane `(…, value, student_id)`               | Ar acoperi și R3, care e deja la 2 ms; index mai lat la fiecare inserare; neadoptat                                                                        |
| OFFSET pentru catalog                                     | Liniar cu adâncimea: 0,6 ms la pagina 1, 33–51 ms la pagina 1.600; rânduri sărite la inserări                                                              |
| **Cursor (keyset) pentru catalog**                        | **0,6–1,0 ms la orice adâncime**; nu poate sări la „pagina 537”, doar la următoarea                                                                        |
| Buclă N+1 în istoric                                      | 2 + 2n interogări: 102 la 50 de importuri, 9,6 ms                                                                                                          |
| **`include` + `error_count`**                             | **2 interogări, 1,8 ms**                                                                                                                                   |
| Agregate precalculate (tabel actualizat de worker)        | Respinse la acest volum: R1 are deja 4 ms, iar tabelul ar trebui actualizat în aceeași tranzacție cu fiecare lot și la ștergerea notelor unui import eșuat |

## Consecințe

- Importul de 100.000 de rânduri durează 3,9 s în loc de 2,3 s (+70%, doar în faza de aplicare).
  E acceptabil: importul e asincron și rar, iar fiecare index se amortizează după câteva cereri
  (≈ 9 pagini de catalog pentru indexul pe dată, ≈ 16 rapoarte R1 pentru indexul acoperitor).
- Sortarea după nume rămâne o sortare a sesiunii (≈ 9 ms la 80.000 de note), pentru că ordinea vine
  din alt tabel.
- Un index nou poate schimba planul altor interogări. De aceea benchmark-ul măsoară toate sortările,
  iar `server/test/db/query-indexes.test.js` fixează planurile importante.

## Limite și verificare

Măsurătorile sunt pe un singur calculator, secvențiale, cu cache cald; concurența o verifică testul
k6 și scenariile ASY. Planificatorul lucrează fără `ANALYZE`, iar indiciul `+session_id` depinde de
comportamentul lui. Ambele sunt păzite de teste. Dacă volumul crește cu un ordin de mărime, pașii
următori sunt agregatele precalculate pentru R1 și numele studentului denormalizat în `grades`
pentru sortarea după nume. `npm run bench:dbp` reproduce toate cifrele: seed-ul e determinist, iar
rezultatele și planurile se rescriu în `docs/packages/dbp/`.
