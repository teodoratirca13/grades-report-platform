# Testarea

Toate testele rulează cu Vitest, în trei proiecte: `shared`, `server` (API, servicii, bază de
date, worker) și `scripts` (seed, generatorul CSV, benchmark-ul DBP). Nu au nevoie de seed și nici
de servere pornite: fiecare test își creează datele de care are nevoie.

## Comenzi

| Comandă              | Ce face                                                                  |
| -------------------- | ------------------------------------------------------------------------ |
| `npm test`           | toate testele, o dată (≈ 35 s; aceeași comandă rulează în CI)            |
| `npm run test:watch` | testele în mod watch                                                     |
| `npm run coverage`   | testele cu raport de coverage și pragurile 70% statements / 60% branches |
| `npm run test:asy`   | doar scenariile workerului (pachetul ASY)                                |
| `npm run bench:dbp`  | benchmark-ul DBP (nu e test: măsoară și scrie în `docs/packages/dbp/`)   |
| `npm run lint`       | ESLint pe tot repozitoriul                                               |

Un singur fișier sau un singur test: `npx vitest run server/test/api/grades.test.js` sau
`npx vitest run -t "nu sare și nu repetă"`.

## Cum sunt construite testele

- **Bază nouă pentru fiecare test.** `server/test/helpers/test-db.js` creează un fișier SQLite
  temporar, aplică toate migrările (inclusiv indecșii din 009) și îl șterge la final. Constrângerile
  sunt testate pe SQLite real, cu aceleași `PRAGMA` ca în producție, nu pe o bază în memorie.
- **Factories, nu seed-ul mare.** `server/test/helpers/factories.js` creează câte un utilizator,
  student, disciplină, sesiune, import sau notă valid, cu valori unice. Un import poate fi creat
  direct în orice stare, cu câmpurile coerente pentru ea. Notele în masă (rapoarte, catalog) se
  inserează cu `server/test/helpers/grade-data.js`.
- **API-ul prin Supertest**, fără port: `server/test/helpers/test-app.js` construiește aplicația
  Express peste baza temporară. Login-ul trece prin ruta reală (`loginAs`), deci cookie-ul și
  `requireAuth` sunt cele din producție.
- **Fus orar România.** Testele rulează cu `TZ=Europe/Bucharest` (`vitest.config.js`). În CI,
  serverul e în UTC, iar greșelile de fus orar (C4, C11) n-ar apărea altfel.
- **Workerul real.** Scenariile ASY pornesc `runWorker` în proces sau ca proces copil (oprirea
  forțată cu SIGKILL), cu lease și poll scurtate prin variabile de mediu.

## Tipuri de teste

| Tip                | Ce acoperă                                                                                                                        | Unde                                                                                                                                            |
| ------------------ | --------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| Unitate            | Parsarea CSV comună, validatorul de rând, mașina de stări (toate tranzițiile), cursorul, CSV injection, statistica benchmark-ului | `shared/csv.test.js`, `server/test/worker/row-validator.test.js`, `server/test/services/`, `server/test/api/pagination.test.js`, `scripts/lib/` |
| Bază de date       | `CHECK`-uri, `UNIQUE`-uri, chei străine, indexul parțial (D6), migrarea de indecși și planurile garantate                         | `server/test/db/`                                                                                                                               |
| Integrare API + DB | Toate endpointurile: upload, istoric, erori, administrare, rapoarte, catalog, exporturi                                           | `server/test/api/`                                                                                                                              |
| Negative           | Intrări invalide (400), fără cookie (401), profesor pe rută de admin (403), obiectul altuia (404), conflicte (409), 413, 415, 429 | în fiecare fișier din `server/test/api/`, plus `admin-access.test.js`                                                                           |
| Pachete            | Cele 4 scenarii ASY (concurență, crash, eșec, cereri duplicate) și benchmark-ul DBP pe date mici                                  | `server/test/worker/asy.test.js`, `scripts/lib/bench/dbp-bench.test.js`                                                                         |

Testul end-to-end (F1 din browser) și testul de încărcare k6 sunt ale lui Teo Z. și nu fac parte
din `npm test`.

## Invarianții I1–I7

Fiecare invariant din descrierea proiectului are cel puțin un test automat:

| Invariant                                               | Test                                                                                                                                                                                                                                                                                                                                                                                                                     |
| ------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **I1** Același import nu se aplică de două ori          | `imports-upload.test.js`: „aceeași cerere de 5 ori în paralel → un singur import”, „același fișier de 5 ori în paralel, cu chei diferite”, „permite reimportul după anulare (D6)”; `asy.test.js`: „un singur job pentru două uploaduri secvențiale și cinci concurente”; `schema.test.js`: indexul unic parțial (D6) și „respinge același row_number de două ori în același import” (reluarea unui lot nu dublează note) |
| **I2** Politica de 5% pentru datele parțial invalide    | `asy.test.js`: „respinge 10% rânduri invalide…”, „acceptă exact 5% erori și aplică o singură dată o notă deja prezentă”, „clasifică un conflict apărut după validare fără să recalculeze pragul”                                                                                                                                                                                                                         |
| **I3** Un job eșuat nu apare ca finalizat               | `asy.test.js`: „…șterge notele după trei eșecuri în aplicare”; `import-state-service.test.js`: „șterge notele importului și trece în FAILED”, „la eșecul tranziției, lotul se anulează”; `schema.test.js`: „are failure_code dacă și numai dacă e FAILED”                                                                                                                                                                |
| **I4** Cel mult o notă per student, disciplină, sesiune | `schema.test.js`: „respinge a doua notă pentru același student, disciplină și sesiune (I4)”; `asy.test.js`: „clasifică un conflict apărut după validare” (două importuri cu aceeași cheie → o notă + `GRADE_CONFLICT`)                                                                                                                                                                                                   |
| **I5** Nota e între 1 și 10                             | `schema.test.js`: „respinge nota %i prin CHECK (I5)” (inserare directă în SQL); `row-validator.test.js`: `OUT_OF_RANGE`                                                                                                                                                                                                                                                                                                  |
| **I6** Profesorul scrie note doar la disciplinele lui   | `row-validator.test.js`: „verifică apartenența disciplinei…” (`NOT_DISCIPLINE_OWNER`); `asy.test.js`: același cod pe un import real                                                                                                                                                                                                                                                                                      |
| **I7** Importul altuia → 404, nu 403                    | `imports-read.test.js`: „profesorul B primește 404 pe importul profesorului A (nu 403)”, plus anulare, retry și erori; `authorization.test.js`; aceeași regulă pentru discipline, rapoarte și catalog (`disciplines.test.js`, `reports.test.js`, `grades.test.js`)                                                                                                                                                       |

Alte criterii de acceptare cu test propriu: F3 (rapoartele coincid cu un calcul SQL de control,
`reports.test.js`), F4 (profesorul primește 403 pe fiecare rută de admin, `admin-access.test.js`),
paginarea corectă (toate paginile, fără duplicate sau lipsuri, cu inserări între cereri,
`grades.test.js`) și exportul în streaming (`chunked`, loturi fără `OFFSET`).

## Raportul de coverage

`npm run coverage`, rulat pe 25 noiembrie 2026: 36 de fișiere de test, 483 de teste, ≈ 35 s.

| Zona                                          | Statements | Branches   |
| --------------------------------------------- | ---------- | ---------- |
| **Total**                                     | **97,16%** | **89,74%** |
| `server/src/api` (+ middleware, rute, scheme) | 97–100%    | 82–96%     |
| `server/src/services`                         | 98,98%     | 94,96%     |
| `server/src/db` (+ modele)                    | 100%       | 62,5–91,7% |
| `server/src/config`                           | 97,61%     | 90,90%     |
| `server/src/worker`                           | 89,90%     | 82,91%     |
| `shared`                                      | 98,02%     | 93,33%     |

Pragurile cerute sunt 70% statements și 60% branches; `npm run coverage` pică dacă scad sub ele.
Raportul detaliat, pe linii, e în `coverage/index.html` (generat local, nu intră în Git).

### Ce nu intră în coverage și de ce

Coverage-ul măsoară codul backend scris de noi: `shared/` și `server/src/`, inclusiv workerul.

| Exclus                                              | De ce                                                                                                                                                                                                                                    |
| --------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `server/src/db/migrations/**`                       | Doar SQL DDL. Ce garantează (CHECK, UNIQUE, chei străine, indecși) e testat direct în `server/test/db/`, pe baza migrată.                                                                                                                |
| `server/src/db/migrate.js`                          | CLI-ul Umzug (`npm run migrate`). `createMigrator` și `migrateUp` sunt folosite de fiecare test.                                                                                                                                         |
| `server/src/index.js`, `server/src/worker/index.js` | Punctele de intrare: citesc `.env`, pornesc serverul sau bucla workerului și tratează semnalele. Logica lor e în `createApp` și `runWorker`, testate direct. Workerul pornit ca proces copil (scenariul SIGKILL) nu e văzut de coverage. |
| `mock-notifications/`                               | Simulatorul serviciului extern, nu cod de producție. E folosit în scenariile de notificări.                                                                                                                                              |
| `scripts/` (seed, generator CSV, benchmark)         | Unelte de dezvoltare, nu backend. Au totuși teste proprii (`scripts/**/*.test.js`), rulate de `npm test`.                                                                                                                                |
| `client/`                                           | Frontendul; îl acoperă testul end-to-end.                                                                                                                                                                                                |

Descrierea proiectului propunea și excluderea configurației. Am păstrat-o în coverage, pentru că
`server/src/config/` conține regula C20 (serverul refuză să pornească fără `JWT_SECRET` valid) și
are teste proprii, inclusiv pentru oprirea procesului (`load-config-or-exit.test.js`).

### Ramurile rămase neacoperite

- **Întreruperea exporturilor de către client** (`routes/reports.js`, `routes/grades.js`): ramura
  „clientul a închis conexiunea, nu mai citim din bază”. Se poate provoca doar închizând socketul
  la mijlocul răspunsului. Mecanismul (`aborted()` în `csv-export.js`) e același pentru toate
  exporturile.
- **Hook-urile modelelor** (`db/models`, 62,5% branches): ramura „valoarea nu e text”, de exemplu
  `email` undefined. Validarea zod din rute o oprește înainte, iar baza o respinge prin `NOT NULL`.
- **Workerul** (`process-import.js`, `run-worker.js`): căi de eroare rare (lease pierdut în
  mijlocul unui lot, eșecuri de heartbeat). Scenariile ASY acoperă comportamentul vizibil; detaliile
  sunt în `docs/packages/asy/README.md`.

## Teste lungi pe un laptop: sleep-ul sistemului

Pe macOS, un laptop pe baterie intră în „Idle Sleep” după câteva minute fără activitate de la
tastatură sau trackpad, iar toate procesele se opresc. Pentru o măsurătoare lăsată
nesupravegheată (benchmark, test de încărcare, `npm run coverage`), pauza arată ca o problemă a
aplicației: cereri care durează minute întregi și se termină toate deodată, la trezire.

Asta s-a întâmplat la verificarea de încărcare din 25 noiembrie (50 de utilizatori virtuali, 5
importuri de câte 100.000 de rânduri în paralel). Patru „blocaje” au durat 21 s, 125 s, 169 s și
937 s. Fiecare coincide la secundă cu un sleep din jurnalul de energie (`pmset -g log`):

| Blocaj observat (ora locală) | Jurnalul macOS                                                           |
| ---------------------------- | ------------------------------------------------------------------------ |
| ≈ 19:01:29 → 19:03:36        | `Entering Sleep … 'Maintenance Sleep' … 127 secs`, trezire 19:03:36      |
| ≈ 19:06:00 → 19:21:37        | `Entering Sleep … 'Idle Sleep' … 939 secs`, trezire 19:21:37             |
| 20:12:38 → 20:12:59          | `20:12:36 Entering Sleep … 'Idle Sleep'`, `20:12:59 Wake … UserActivity` |
| 20:32:27 → 20:35:16          | `20:32:25 Entering Sleep … 'Idle Sleep'`, `20:35:16 Wake … HID Activity` |

Primele două sunt pornite din log-ul clientului de încărcare (pornirea rulării + latența
maximă), deci la câteva secunde precizie. Ultimele două sunt din log-ul de cereri al API-ului,
la milisecundă.

Ce a dus la diagnostic:

- log-ul de cereri lente (`server/src/api/middleware/request-log.js`) a arătat că toate cererile
  aflate în lucru se opresc în aceeași milisecundă și se termină împreună;
- un watchdog care interoga `/api/health` în fiecare secundă nu a observat nicio întârziere. A
  fost înghețat și el, deci problema nu era în API, ci în tot sistemul.

Aceeași verificare, rulată cu sistemul ținut treaz (`caffeinate -i`), nesupravegheată 8,6 minute:
8 din 8 rulări fără niciun blocaj, p95 333–348 ms la rapoarte, zero cereri peste 1 s și niciun
sleep în jurnal. Fără protecție, 4 din 19 rulări ale aceleiași verificări fuseseră afectate.

**Regula:** orice măsurătoare lungă pe macOS se rulează cu sistemul treaz:

```bash
caffeinate -i npm run coverage
caffeinate -i k6 run …            # testul de încărcare
```

`npm run bench:dbp` ține singur sistemul treaz cât rulează (`scripts/lib/keep-awake.js`).
Rezultatele publicate în `docs/packages/dbp/` sunt dintr-o rulare fără niciun sleep (verificat în
jurnal).

## Probleme cunoscute

- **Testul de 5 × 100.000 de rânduri sub coverage.** Pe 25 noiembrie, o rulare `npm run coverage`
  a depășit limita lui de 180 s (213 s). Rulările ulterioare au trecut în ≈ 35 s în total. Cauza
  probabilă e aceeași ca mai sus, un sleep al sistemului în timpul rulării, dar momentul exact nu
  mai poate fi verificat. Dacă reapare cu sistemul treaz, soluția e o limită mai mare doar pentru
  acest scenariu, stabilită cu Miky.

## Verificări Teo Z. din 10 decembrie 2026

Pe Windows cu Node 26.8.2, build-ul, lint-ul și cele trei teste Playwright în Chrome au trecut. Fluxurile verificate cu date sintetice includ login, retransmiterea cu aceeași cheie de idempotență, upload, polling, rezultatul și exportul erorilor, permisiunile profesorului, editarea unei discipline, rapoartele și paginarea catalogului.

Suita Vitest completă a avut 510 teste trecute din 511. Scenariul ASY pentru cinci importuri a câte 100.000 de rânduri a depășit limita de 180 de secunde, cu importuri încă în APPLYING. O rulare de diagnostic cu acest caz exclus și cu raportare la eșec a măsurat 97,62% statements și 91,12% branches. Rularea de diagnostic a mai întâlnit un timeout la testul de creare concurentă de utilizatori și o preluare suplimentară la testul SIGKILL. Ambele teste au trecut la reluare individuală. Raportul de coverage depășește pragurile, dar rezultatele suitei se raportează separat.

Pe o bază izolată din testul de încărcare, workerul repornit a finalizat toate cele cinci importuri întrerupte, cu 100.000 de rânduri distincte fiecare. Rezultatele k6 și această verificare sunt în [raportul de capacitate](capacity.md).

Scenariul oficial de volum a fost reluat separat, fără testul k6 și fără alte teste în paralel.
A trecut în aproximativ 152 de secunde, incluzând inițializarea și verificarea că fiecare import a
aplicat exact 100.000 de note fără rânduri respinse sau sărite. Astfel, toate cele 511 teste au
trecut cumulat între rularea completă și reluarea izolată. Pragul de latență D19 pentru sarcina
combinată rămâne neîndeplinit pe laptopul măsurat.
