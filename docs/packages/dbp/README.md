# Pachetul DBP · Interogări și volum de date

Rapoartele și catalogul lucrează direct pe tabelul `grades` (200.000 de note), cu calculele în SQL,
cursor pentru colecțiile mari, `include` pentru datele legate și indecși aleși după planurile de
execuție. Toate cifrele de mai jos vin din [results.md](results.md), generat de `npm run bench:dbp`.
Planurile `EXPLAIN QUERY PLAN` sunt în [plans/](plans/). Decizia și alternativele sunt în
[ADR-ul DBP](../../adr/dbp-queries.md).

## Cum se rulează

```bash
npm run bench:dbp                       # ≈ 1,5 minute; rescrie results.md, results.json și plans/
npm run bench:dbp -- --runs 20 --grades 200000 --seed 42 --import-runs 3 --keep
```

Scriptul nu atinge baza de dezvoltare. Își creează o bază nouă într-un director temporar, cu
seed-ul determinist (seed 42, 200.000 de note, aceleași date la fiecare rulare), și adaugă acolo
datele pentru E2 și E3: 300 de importuri cu 20–200 de erori fiecare și un import cu 60.000 de
erori. Fiecare măsurătoare are o rulare de încălzire și 20 de rulări cronometrate. Raportăm mediana
și p95 (nearest-rank).

Variantele „înainte” (fără index, OFFSET, bucla N+1) există doar în
`scripts/lib/bench/dbp-bench.js`. Variantele „după” sunt exact codul aplicației: SQL-ul din
`report-service.js`, opțiunile din `grade-query-service.js` și `importQueryService.list`. Scriptul
verifică la fiecare rulare că offset și cursor întorc aceleași note, iar bucla naivă și `include`
aceleași importuri și contoare.

**Calculatorul:** Apple M5 (10 nuclee), 16 GB, macOS (Darwin 25.6), SSD intern, Node.js 26.13.1,
SQLite 3.52.0. Valorile absolute diferă pe alt calculator; raporturile și forma curbelor sunt cele
care contează.

## Ce s-a ales: migrarea 009

Indecșii sunt într-o migrare separată de cele de bază
(`server/src/db/migrations/009-add-query-indexes.js`). Fără ea, baza e starea „înainte”, iar
benchmark-ul o anulează și o reaplică.

| Index                                                                    | Pentru ce                                                                    |
| ------------------------------------------------------------------------ | ---------------------------------------------------------------------------- |
| `grades_session_discipline_value_idx` (session_id, discipline_id, value) | R1 și R2 acoperite integral; R3; catalogul pe o disciplină, sortat după notă |
| `grades_session_value_idx` (session_id, value)                           | Catalogul pe o sesiune, sortat după notă, fără TEMP B-TREE                   |
| `grades_session_exam_date_idx` (session_id, exam_date)                   | Catalogul pe o sesiune, sortat după dată, fără TEMP B-TREE                   |

Coloana `id` nu apare în indecși, deși cursorul o cere ca departajare (C18). `grades` e un tabel cu
rowid, iar SQLite adaugă rowid-ul (adică `id`) la finalul fiecărui index. Ordinea `(value, id)` e
deci chiar ordinea indexului: planurile cu cursor nu au `TEMP B-TREE`.

## E1 · Agregare (R1–R3)

Sesiunea măsurată are 80.000 de note. R2 și R3 folosesc disciplina cu cele mai multe note (2.667).

| Interogare    | Fără index | Simplu `(session_id)` | Compus `(session_id, discipline_id)` | Acoperitor (009) |
| ------------- | ---------- | --------------------- | ------------------------------------ | ---------------- |
| R1 (admin)    | 63,89 ms   | 27,55 ms              | 37,72 ms                             | **4,18 ms**      |
| R1 (profesor) | 14,69 ms   | 13,71 ms              | 8,49 ms                              | **2,47 ms**      |
| R2            | 5,27 ms    | 7,38 ms               | 1,27 ms                              | **0,10 ms**      |
| R3            | 5,86 ms    | 7,96 ms               | **1,80 ms**                          | 2,14 ms          |

Planul R2, înainte și după (`plans/e1-r2-fara-index.txt`, `plans/e1-r2-acoperitor.txt`):

```text
Fără index:   SCAN g
              USE TEMP B-TREE FOR GROUP BY
Acoperitor:   SEARCH g USING COVERING INDEX grades_session_discipline_value_idx
                (session_id=? AND discipline_id=?)
```

Ce arată măsurătorile, dincolo de „cu index e mai repede”:

- **Un index simplu poate încetini.** Cu `(session_id)`, R2 și R3 ajung la 0,7× față de varianta
  fără index. SQLite folosește indexul pentru sesiune, apoi citește din tabel fiecare dintre cele
  80.000 de note ca să verifice disciplina. Scanarea completă a tabelului, deși are de 2,5 ori mai
  multe rânduri, e secvențială și câștigă.
- **Compus nu înseamnă automat mai bine.** Pentru R1, `(session_id, discipline_id)` (37,7 ms) e mai
  lent decât `(session_id)` (27,6 ms). Scapă de `TEMP B-TREE FOR GROUP BY`, dar parcurge tabelul în
  ordinea disciplinelor, adică în salturi, nu în ordinea rowid-ului.
- **Câștigul mare vine din acoperire.** Cu `value` în index, R1 și R2 nu mai citesc tabelul deloc
  (`USING COVERING INDEX`): de 15,3 ori la R1 și de 52,7 ori la R2.
- **R3 nu e acoperit.** Are nevoie de `student_id`, pentru grupă, deci citește tabelul pentru cele
  2.667 de note ale disciplinei. Varianta compusă și cea acoperitoare dau practic același timp
  (1,8 față de 2,1 ms). Un index pe 4 coloane `(…, value, student_id)` l-ar acoperi, dar R3 e deja
  la 2 ms, iar un index mai lat costă la fiecare import.

## E2 · Paginare: OFFSET vs. cursor

Catalogul unei sesiuni (80.000 de note), 50 de note pe pagină, cu indecșii din 009:

| Pagina (OFFSET) | Notă: offset | Notă: cursor | Dată ↓: offset | Dată ↓: cursor |
| --------------- | ------------ | ------------ | -------------- | -------------- |
| 1 (0)           | 0,60 ms      | 0,60 ms      | 0,60 ms        | 0,60 ms        |
| 100 (4.950)     | 4,13 ms      | 0,70 ms      | 3,80 ms        | 0,73 ms        |
| 500 (24.950)    | 13,10 ms     | 0,67 ms      | 16,30 ms       | 0,72 ms        |
| 1.000 (49.950)  | 22,24 ms     | 0,99 ms      | 32,25 ms       | 0,70 ms        |
| 1.600 (79.950)  | 33,05 ms     | 0,97 ms      | 50,92 ms       | 0,76 ms        |

OFFSET crește liniar cu adâncimea: baza de date parcurge și aruncă toate rândurile dinaintea paginii.
Cursorul rămâne constant (0,6–1,0 ms), pentru că sare direct în index:

```text
OFFSET (pagina 1.600):  SEARCH Grade USING INDEX grades_session_value_idx (session_id=?)
Cursor (pagina 1.600):  SEARCH Grade USING INDEX grades_session_value_idx (session_id=? AND value>?)
```

Keyset-ul din aplicație e scris ca `(value > ?) OR (value = ? AND id > ?)`, nu ca row value.
Planul arată că SQLite îl transformă oricum într-un interval pe index (`value>?`).

- **Pagina 2.000 din plan nu există.** Cu `sessionId` obligatoriu (D11), o sesiune are cel mult
  80.000 de note, deci 1.600 de pagini. Am măsurat ultima pagină reală. Extrapolând liniar, pagina
  2.000 (OFFSET 99.950) ar fi ≈ 41 ms cu OFFSET, iar cu cursor tot ≈ 1 ms.
- **Fără indecși, ambele sortează sesiunea:** ≈ 50 ms la orice pagină cu cursor, iar OFFSET urcă
  până la 153–156 ms la ultima pagină.
- **Erorile unui import** (60.000 de erori): OFFSET crește de la 0,33 la 11,17 ms, cursorul rămâne
  la 0,35 ms. Indexul unic existent `(import_id, row_number, column_name, code)` e suficient.
  `USE TEMP B-TREE FOR LAST TERM OF ORDER BY` sortează doar erorile de pe același rând.

Pe lângă viteză, cursorul e și corect la inserări: o notă nouă nu deplasează paginile. Asta e
verificat în `server/test/api/grades.test.js`, pe toate cele 6 sortări, cu valori repetate la
granița paginilor și cu inserări între cereri.

### Sortarea după nume (sortarea implicită a catalogului)

Ordinea vine din tabelul `students`, deci niciun index pe `grades` nu evită sortarea celor 80.000
de note ale sesiunii. Măsurătoarea a scos la iveală o regresie provocată chiar de migrarea 009:

- fără 009, SQLite parcurge indexul unic `(student_id, discipline_id, session_id)`: ≈ 9 ms;
- cu 009, SQLite alege `grades_session_value_idx` pentru filtrul pe sesiune și ajunge la ≈ 38 ms,
  de 4 ori mai lent.

Indexul unic conține deja `student_id` și `session_id`, deci filtrul și JOIN-ul cu `students` se
fac doar din index, iar citirea din tabel se amână până după ce sortarea alege cele 51 de rânduri.
`grades_session_value_idx` nu conține `student_id`, deci citește din tabel toate cele 80.000 de
note.

**Reparația:** pentru sortarea după nume fără disciplină, filtrul se scrie `+session_id = ?`.
Plusul unar face termenul neindexabil, iar SQLite revine la indexul unic. Cu disciplină aleasă,
indiciul nu se aplică: acolo `(session_id, discipline_id, value)` e mai bun (3,4 față de 6,3 ms,
măsurat manual). Am încercat și alternativele: `ANALYZE` nu schimbă planul, iar indecșii
`(session_id, student_id)` și `(session_id, value, student_id)` ajută doar paginile adânci și
strică sortarea după notă.

| Pagina | Fără 009, cursor | Cu 009 (cu indiciu), offset | Cu 009 (cu indiciu), cursor |
| ------ | ---------------- | --------------------------- | --------------------------- |
| 1      | 9,23 ms          | 9,13 ms                     | 9,11 ms                     |
| 500    | 9,86 ms          | 76,75 ms                    | 9,69 ms                     |
| 1.600  | 8,06 ms          | 119,82 ms                   | 8,01 ms                     |

Planul e fixat de un test (`server/test/db/query-indexes.test.js`), deci o schimbare de
planificator sau de indecși care ar readuce regresia pică în CI.

## E3 · N+1 în istoricul importurilor

| Varianta                                              | 20 pe pagină           | 50 pe pagină            |
| ----------------------------------------------------- | ---------------------- | ----------------------- |
| Buclă naivă (`getUploader()` + `COUNT(*)` per import) | 42 interogări, 4,70 ms | 102 interogări, 9,58 ms |
| `include: uploader` + contorul `error_count`          | 2 interogări, 0,97 ms  | 2 interogări, 1,81 ms   |

Interogările sunt numărate, nu doar afișate: scriptul înregistrează fiecare instrucțiune prin
opțiunea `logging` a Sequelize. Bucla naivă face 2 + 2n interogări (pagina și totalul, apoi
uploaderul și numărul de erori pentru fiecare import). `include` face 2 (totalul și pagina, cu
JOIN), oricât de mare ar fi pagina. Câștigul de timp (de 4,8 ori la 20, de 5,3 ori la 50) e
măsurat pe o singură conexiune, fără latență de rețea. Sub încărcare, 102 drumuri la baza de date
pe cerere se adună: fiecare ocupă un fir din thread pool-ul driverului.

## Costul indecșilor la import

Un import de 100.000 de rânduri noi, prin workerul real (`runWorker`), pe o copie a bazei seed.
Mediile pe 3 rulări; indecșii se adaugă cumulativ:

| Indecși pe `grades`                      | Validare | Aplicare | Total    | Total față de fără |
| ---------------------------------------- | -------- | -------- | -------- | ------------------ |
| Fără indecși                             | 436 ms   | 1.856 ms | 2.292 ms | —                  |
| + (session_id, discipline_id, value)     | 423 ms   | 2.823 ms | 3.247 ms | +41,6%             |
| + (session_id, value)                    | 417 ms   | 3.066 ms | 3.484 ms | +52,0%             |
| + (session_id, exam_date) = migrarea 009 | 413 ms   | 3.489 ms | 3.902 ms | +70,2%             |

Costul apare doar în faza de aplicare, unde fiecare notă inserată actualizează și indecșii. Validarea
nu scrie note. Cele 3 rulări ale fiecărei variante diferă cu cel mult ≈ 100 ms.

De ce îi păstrăm pe toți trei, deși importul devine cu 70% mai lent (+1,6 s la 100.000 de rânduri):

- importul e asincron: utilizatorul nu așteaptă cererea HTTP, vede progresul;
- un import de 100.000 de rânduri e rar (o dată pe sesiune, la secretariat), iar rapoartele și
  listele sunt majoritatea traficului (60% și 25% în testul k6);
- fiecare index se amortizează repede. `(session_id, exam_date)` costă +418 ms pe import și scade o
  pagină de catalog sortată după dată de la ≈ 51 ms la 0,6 ms, deci se recuperează după ≈ 9 pagini.
  Indexul acoperitor costă +955 ms și scade R1 cu ≈ 60 ms, deci se recuperează după ≈ 16 rapoarte.

Dacă importurile devin dominante, `(session_id, exam_date)` e primul candidat de scos (+418 ms,
pentru o singură sortare). Fără el, sortarea după dată rămâne ≈ 50 ms pe pagină, sub obiectivul de
500 ms stabilit de echipă (D19).

## Cheile străine (C6)

SQLite nu indexează automat cheile străine. Le-am verificat pe toate, una câte una:

| Cheie străină              | Index care o acoperă                                      | Folosită pentru căutări în tabelul copil?               |
| -------------------------- | --------------------------------------------------------- | ------------------------------------------------------- |
| `grades.student_id`        | UNIQUE (student_id, discipline_id, session_id), prefix    | da: worker, sortarea după nume                          |
| `grades.session_id`        | cei 3 indecși din 009, prefix                             | da: toate rapoartele și catalogul                       |
| `grades.import_id`         | UNIQUE (import_id, row_number), prefix                    | da: ștergerea notelor la eșecul importului              |
| `grades.discipline_id`     | doar după `session_id` (009)                              | nu singură: orice citire filtrează întâi sesiunea (D11) |
| `imports.uploader_id`      | UNIQUE (uploader_id, idempotency_key), prefix             | da: istoricul profesorului                              |
| `row_errors.import_id`     | UNIQUE (import_id, row_number, column_name, code), prefix | da: erorile unui import                                 |
| `notifications.import_id`  | UNIQUE (import_id, run_number), prefix                    | da: outbox-ul                                           |
| `disciplines.professor_id` | niciunul                                                  | da, dar pe 60 de rânduri: planul scanează tabelul       |

Nu există ștergeri de utilizatori, discipline sau sesiuni (fără rute `DELETE`), deci verificările
`ON DELETE RESTRICT` din părinte nu rulează niciodată. `JOIN`-urile din rapoarte merg din `grades`
spre părinte, pe cheia primară (`SEARCH … USING INTEGER PRIMARY KEY`).

## Testele care susțin rezultatele

| Ce                                                                                                                     | Unde                                   |
| ---------------------------------------------------------------------------------------------------------------------- | -------------------------------------- |
| Planurile garantate (R1/R2 acoperite, catalogul fără TEMP B-TREE, indiciul pentru nume, căutarea workerului)           | `server/test/db/query-indexes.test.js` |
| Migrarea 009 creează și anulează indecșii                                                                              | `server/test/db/query-indexes.test.js` |
| Paginarea corectă: toate paginile, fără duplicate sau lipsuri, cu valori repetate și inserări între cereri             | `server/test/api/grades.test.js`       |
| Valorile R1–R3 coincid cu un calcul SQL de control (F3)                                                                | `server/test/api/reports.test.js`      |
| Exportul citește în loturi fără OFFSET                                                                                 | `server/test/api/grades.test.js`       |
| Benchmark-ul rulează cap-coadă (pe date mici) și păstrează faptele care nu depind de volum: planuri, 2 + 2n interogări | `scripts/lib/bench/dbp-bench.test.js`  |

## Concluzii

1. Un index ajută doar când acoperă interogarea sau o scutește de citiri împrăștiate din tabel. Un
   index „pe coloana din WHERE” (varianta simplă) a încetinit R2 și R3.
2. Cu indecșii pe coloanele de sortare, cursorul face ca adâncimea să nu mai conteze (≈ 1 ms la
   orice pagină). OFFSET rămâne liniar, deci catalogul și erorile folosesc cursor.
3. Un index nou poate schimba planul altor interogări. Sortarea după nume a încetinit de 4 ori
   până la măsurare. Fără benchmark-ul pe toate sortările, regresia ar fi ajuns în producție.
4. `include` și contorul `error_count` reduc istoricul de la 2 + 2n interogări la 2.
5. Prețul e plătit la import: +70% în faza de aplicare, acceptabil pentru un import asincron și
   rar.

## Limite

- **Un singur calculator și o singură conexiune.** Măsurătorile sunt secvențiale, pe cache cald.
  Efectele concurenței (5 importuri simultane cu cititori, `SQLITE_BUSY`) le măsoară testul k6
  (Teo Z.) și scenariile ASY (Miky), nu acest benchmark.
- **Sortarea după nume rămâne o sortare a întregii sesiuni** (≈ 9–10 ms la 80.000 de note) și
  crește liniar cu sesiunea. Indiciul `+session_id` depinde de planificatorul SQLite. Îl păzește un
  test, dar o versiune nouă de SQLite poate cere altă soluție. Pasul următor la volum mare: numele
  studentului denormalizat în `grades`, cu index `(session_id, last_name, first_name)`.
- **Fără `ANALYZE`:** planurile vin din euristicile planificatorului, nu din statistici. Pentru
  sortarea după nume am verificat că `ANALYZE` nu schimbă planul. Pentru restul interogărilor nu am
  verificat; testul de planuri ar semnala o schimbare dacă `ANALYZE` ar fi adăugat vreodată.
- **R3 nu e acoperit** (≈ 2 ms). Varianta pe 4 coloane nu a fost adoptată.
- **Costul la import** e măsurat cu setările implicite (`cache_size` de 2 MB). Un cache mai mare ar
  putea reduce costul indecșilor, dar nu e măsurat.
- **Agregatele precalculate** (un tabel cu media pe sesiune și disciplină, actualizat de worker) nu
  sunt implementate. La 200.000 de note, R1 răspunde în ≈ 4 ms. Devin pasul următor dacă volumul
  crește cu un ordin sau două de mărime (vezi ADR-ul).
