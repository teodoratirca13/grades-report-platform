# Catalog de note (Tema 4)

Monorepo cu npm workspaces: `shared/` (constante și parsarea CSV comune), `server/` (API, bază de
date, worker), `client/` (React + Vite), `mock-notifications/` (simulatorul serviciului extern).
Contractele tehnice ale echipei sunt sursa de adevăr pentru schemă, API și formatul CSV.

## Pornire

Cerințe: Node 26 (versiunea e fixată în `.nvmrc`; `npm` refuză alte versiuni).

```bash
nvm use                 # Node din .nvmrc
cp .env.example .env    # configurația locală (nu intră în Git)
npm ci                  # instalează workspace-urile din lockfile
npm run migrate         # creează baza de date în data/catalog.sqlite
npm test                # testele (shared, server, scripts)
npm run seed            # opțional: date de dezvoltare (recreează baza de la zero)
npm run dev             # API pe http://localhost:3000/api (repornește la modificări)
```

Verificare: `curl localhost:3000/api/health` → `{"status":"ok","db":"ok"}`. Serverul refuză
să pornească dacă lipsesc migrări sau dacă `.env` e invalid (ex. `JWT_SECRET` sub 32 de caractere).

### Procesarea importurilor

Cu API-ul pornit, rulează în două terminale separate `npm run mock:notifications` și
`npm run worker`. Încarcă un CSV de mai jos și urmărește starea până la `COMPLETED` sau `FAILED`.
Importurile așteaptă în `QUEUED` cât timp workerul este oprit.

Rulează `npm run test:asy` pentru scenariile workerului. Demonstrația și rezultatele sunt în
[pachetul ASY](docs/packages/asy/README.md), iar componentele sunt descrise în
[arhitectură](docs/architecture.md).

### Rulare în producție

Verificată pe o copie curată a proiectului (doar fișierele din Git), cu pașii de mai jos și
`npm run smoke`.

```bash
cp .env.example .env
# în .env: NODE_ENV=production și un JWT_SECRET nou, de exemplu cu
#   node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))"
npm ci
npm run migrate
npm run build                     # client/dist; serverul refuză să pornească în producție fără el
npm start                         # API + clientul, pe http://localhost:3000
npm run worker                    # în alt terminal
npm run mock:notifications        # în alt terminal
```

- În producție, serverul servește și clientul: `http://localhost:3000/` deschide aplicația, iar
  rutele React Router (`/login`, `/imports/17`) primesc `index.html`. Sub `/api`, o rută
  necunoscută rămâne 404 JSON.
- `COOKIE_SECURE=true` doar în spatele HTTPS. Pe `http://localhost`, browserul nu păstrează un
  cookie `Secure`: login-ul întoarce 200, dar orice cerere următoare dă 401. Pentru demonstrația
  locală, `COOKIE_SECURE=false`.
- Seed-ul refuză să ruleze cu `NODE_ENV=production`, pentru că șterge baza. Pentru datele
  demonstrației, suprascrierea e explicită: `NODE_ENV=development npm run seed`, apoi
  `npm run csv -- --samples`.
- `npm run smoke` verifică aplicația pornită, cap-coadă, prin HTTP: fluxurile F1–F4, invarianții
  I1, I2, I6, I7 și notificările. Are nevoie de o bază pe care setul standard de fișiere CSV nu a
  fost încă importat, deci după smoke test se reface seed-ul (fișierele CSV rămân aceleași).
- Pe macOS, testele de încărcare și orice măsurătoare lungă se rulează cu `caffeinate -i …`: un
  Idle Sleep al laptopului oprește toate procesele și arată ca o aplicație blocată (detalii în
  `docs/testing.md`). `npm run bench:dbp` ține singur sistemul treaz.
- `LOG_LEVEL=debug` scrie durata fiecărei cereri API. Cererile peste 1 s apar mereu, ca `warn`
  („Cerere lentă”).

## Date de dezvoltare (seed)

```bash
npm run seed -- --seed 42 --grades 200000   # valorile implicite; --students 8000 e opțional
```

Seed-ul **șterge** baza din `DATABASE_PATH` și o recreează (migrări + date); refuză să ruleze cu
`NODE_ENV=production`. Datele sunt deterministe: aceeași sămânță dă aceleași note (PRNG
`mulberry32`, nu `Math.random()`). Ce creează:

- 8.000 de studenți (matricol `IE10000`…), în grupe de 30, pe anii 1–3;
- 60 de discipline (3 ani × 2 semestre × 10), câte 10 pentru fiecare profesor;
- sesiunile 2025-2026 (încheiate) și 2026-2027 (viitoare);
- notele, toate în sesiunile 2025-2026 (IARNA, VARA, apoi RESTANTE), deținute de un import sintetic
  `COMPLETED` al adminului, cu rândurile 2 … N + 1.

Fișierele CSV de test trebuie să folosească sesiuni 2025-2026, altfel datele de examen ar fi în
viitor (`DATE_IN_FUTURE`).

### Fișiere CSV de test

Generatorul citește catalogul din baza de date, deci rulează după `npm run seed`. Fișierele ajung în
`data/csv/` (ignorat de Git), fiecare cu un `<nume>.expected.json` alături: câte rânduri sunt
invalide și ce cod de eroare trebuie să dea workerul pe fiecare.

```bash
npm run csv -- --samples          # setul standard (vezi mai jos)
npm run csv -- --rows 1000 --error-rate 0.03 --delimiter semicolon --partition 2/5 \
               [--professor profesor1@catalog.test] [--seed 42] [--bom] [--crlf] [--out f.csv]
```

- rândurile valide au chei (student + disciplină + sesiune) care **nu** există în catalog, doar în
  sesiuni încheiate;
- `--partition k/n`: aceeași sămânță dă partiții cu chei disjuncte (scenariul cu 5 importuri
  simultane);
- `--error-rate`: procentul exact de rânduri invalide, cu erorile din Contractul CSV;
- `--professor`: rândurile valide folosesc doar disciplinele acelui profesor (plus câteva
  `NOT_DISCIPLINE_OWNER` printre cele invalide).

Setul standard: `valid-virgula`, `valid-punct-virgula` (cu BOM și CRLF, ca din Excel), `erori-3`,
`erori-10`, `mare-100k`, `partitie-1-din-5` … `partitie-5-din-5`, `profesor`.

- Fiecare fișier își ia cheile din partiția lui (`k/12`), deci rândurile valide nu au chei comune
  între fișiere: setul se poate importa **integral pe aceeași bază, în orice ordine**, iar fiecare
  import dă exact erorile din `.expected.json` (fără `GRADE_CONFLICT` în plus).
- Excepția intenționată: `valid-virgula` și `valid-punct-virgula` au aceeași partiție, deci aceleași
  chei și note. Perechea e testul pentru D1: al doilea import iese `COMPLETED`, cu toate rândurile
  „deja prezent” (`skippedRows` = 1000, `appliedRows` = 0).
- `mare-100k` are nevoie de 100.000 de chei libere pe partiție. Cu seed-ul implicit (200.000 de
  note) sunt 103.333; cu mai multe note, generatorul poate refuza fișierul.

### Conturi de dezvoltare

Există doar în seed; parolele sunt doar pentru dezvoltare.

| Rol      | Email                                               | Parolă             | Discipline |
| -------- | --------------------------------------------------- | ------------------ | ---------- |
| Admin    | `admin@catalog.test`                                | `admin-dev-123`    | —          |
| Profesor | `profesor1@catalog.test` … `profesor6@catalog.test` | `profesor-dev-123` | 10 fiecare |

## Scripturi

| Comandă                     | Ce face                                             |
| --------------------------- | --------------------------------------------------- |
| `npm run dev` / `npm start` | pornește API-ul (cu / fără repornire la modificări) |
| `npm test`                  | rulează toate testele o dată                        |
| `npm run test:watch`        | testele în mod watch                                |
| `npm run coverage`          | testele cu raport de coverage (prag 70% / 60%)      |
| `npm run lint`              | ESLint pe tot repozitoriul                          |
| `npm run format`            | formatează codul cu Prettier                        |
| `npm run migrate`           | aplică migrările noi                                |
| `npm run migrate -- down`   | anulează ultima migrare                             |
| `npm run seed`              | recreează baza cu date de dezvoltare                |
| `npm run csv`               | generează fișiere CSV de test                       |
| `npm run bench:dbp`         | benchmark-ul DBP (E1–E3, costul indecșilor)         |
| `npm run smoke`             | verificarea cap-coadă a aplicației pornite (F1–F4)  |

Tipurile de teste, invarianții I1–I7 cu testele lor, raportul de coverage și excluderile justificate
sunt în `docs/testing.md`.

## Autentificare (pentru client)

- `POST /api/auth/login` cu `{ email, password }` setează cookie-ul `token` (httpOnly, SameSite=Lax,
  8 ore). Clientul nu citește și nu stochează tokenul: browserul îl trimite singur.
- În dezvoltare, clientul apelează API-ul prin proxy-ul Vite (aceeași origine), deci cookie-ul
  merge fără CORS. Cu `fetch`, cererile au nevoie de `credentials: 'include'` doar dacă API-ul e pe
  altă origine.
- `GET /api/auth/me` → `{ user }` sau 401; `POST /api/auth/logout` → 204. Orice 401
  (`UNAUTHENTICATED`) înseamnă: înapoi la pagina de login (capcana C17).
- Login: maximum 10 încercări pe minut per IP, apoi 429 `RATE_LIMITED`.

## Note pentru rutele API

- Fiecare rută declară `validate({ params, query, body })` (`server/src/api/middleware/validate.js`);
  valorile validate sunt în `req.validated`. Parametrii necunoscuți dau 400.
- Rută autentificată: `requireAuth` (din `deps`), apoi `requireRole(ROLE.ADMIN)` pentru admin (403).
- Un obiect al altcuiva se citește cu `findOwnedOr404(...)` (`server/src/api/authorization.js`): 404,
  nu 403 (I7).
- Erorile se aruncă ca `AppError` (`server/src/errors.js`); handler-ul comun produce formatul din
  Contracte.

## Indecși și benchmark (DBP)

Indecșii pentru rapoarte și catalog sunt în migrarea separată
`server/src/db/migrations/009-add-query-indexes.js`. `npm run bench:dbp` își creează o bază
proprie, într-un director temporar (seed 42, 200.000 de note), măsoară cu și fără ei, apoi rescrie
`docs/packages/dbp/results.md`, `results.json` și `plans/`. Rularea durează ≈ 1,5 minute, iar
baza de dezvoltare nu e atinsă. Interpretarea e în `docs/packages/dbp/README.md`, decizia în
`docs/adr/dbp-queries.md`.

O interogare nouă pe `grades` trebuie verificată cu `EXPLAIN QUERY PLAN`. Un index nou poate
schimba planul altor interogări: sortarea după nume a încetinit de 4 ori până la măsurare.
Planurile importante sunt fixate în `server/test/db/query-indexes.test.js`.

## Note pentru cod care scrie în baza de date

- Tranzacțiile de scriere sunt **IMMEDIATE** (`withImmediateTransaction` / `inWriteTransaction`
  din `server/src/db/transaction.js`).
- În SQL brut, momentele se trimit prin `toSqlDate(date)` (`server/src/db/sql-date.js`), niciodată
  ca `Date` direct în `replacements` și nici cu `datetime('now')`.
- Starea unui import se schimbă doar prin `server/src/services/import-state-service.js`.

## Upload de importuri (pentru client și worker)

- `POST /api/imports`: `multipart/form-data` cu un singur câmp, `file`, și header-ul
  `Idempotency-Key` (UUID, generat când utilizatorul alege fișierul și păstrat la retrimiteri, C16).
  Răspunsul e obiectul import: `202` + `Location` pentru un import nou, `200` cu `duplicate: true`
  pentru o cerere repetată sau același fișier deja încărcat (neanulat).
- Ordinea erorilor e fixă: 400 `MISSING_IDEMPOTENCY_KEY` / `VALIDATION_ERROR` → 409
  `IDEMPOTENCY_KEY_REUSED` → 415 / 413 → 400 `INVALID_CSV_HEADER` / `MALFORMED_CSV` / `EMPTY_FILE`.
- Obiectul import se construiește doar cu `serializeImport()` (`server/src/api/serializers/import.js`).
- `GET /api/imports`: `page`, `pageSize`, `status=QUEUED,FAILED`, `from` / `to`, `uploaderId` (doar
  admin), `sort=createdAt|-createdAt|invalidRows|-invalidRows` (implicit `-createdAt`). `from` / `to`
  primesc o zi `YYYY-MM-DD` (zi din România, ambele capete inclusiv) sau un moment ISO 8601.
  Profesorul primește mereu doar importurile lui.
- `GET /api/imports/:id`, `POST /:id/cancel`, `POST /:id/retry` → obiectul import; importul altui
  profesor dă 404.
- `GET /api/imports/:id/errors?code=…&column=…&limit=50&cursor=…` → `{ items, nextCursor }`;
  `column` e `null` pentru erorile pe tot rândul. `/errors/export` (aceleași filtre) și
  `/api/imports/template` descarcă CSV cu BOM.

## Administrare (pentru client)

Toate rutele de mai jos sunt doar pentru Admin, cu excepția celor marcate „ambele”. Un profesor
primește 403 pe orice rută de admin (înaintea validării), fără cookie 401. Nu există `DELETE`: un
cont se dezactivează (`isActive: false`). Listele cu offset întorc `{ items, page, pageSize, total }`.

- **POST** (D14): 201, obiectul creat direct în corp (fără înveliș) și `Location: /api/<resursa>/<id>`.
  Corpul are exact forma de la `GET /:id` și de la PATCH. Excepții: `POST /api/auth/login` întoarce
  `{ user }`, iar `POST /api/imports` 202 sau 200 cu `duplicate: true`.
- **GET `/:id`** există pentru toate cele patru resurse: users și students doar pentru admin,
  disciplines și sessions pentru ambele roluri. Un id inexistent dă 404.
- **PATCH** (D15): 200 cu obiectul modificat, inclusiv când valorile trimise sunt cele existente.
  Corp gol → 400 `VALIDATION_ERROR`, „Trimite cel puțin un câmp de modificat.” (`details`:
  `body: EMPTY_BODY`).
- **Id-uri inexistente** (D17): în URL sau în query (`professorId`, `uploaderId`, `sessionId`,
  `disciplineId`) → 404; în corp (`professorId` la discipline) → 400 `VALIDATION_ERROR`.

| Rută                                                  | Parametri / corp                                                                            | Reguli                                                                            |
| ----------------------------------------------------- | ------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| `GET /api/users`                                      | `role`, `isActive`, `search` (nume sau email), `sort=name\|email\|createdAt`                | —                                                                                 |
| `POST /api/users`                                     | `{ email, name, role, password }` (parolă ≥ 8)                                              | 409 `EMAIL_TAKEN`                                                                 |
| `PATCH /api/users/:id`                                | `{ name?, role?, isActive?, password? }`                                                    | 409 `CANNOT_MODIFY_SELF` (propriul rol / dezactivare), 409 `USER_HAS_DISCIPLINES` |
| `GET /api/students`                                   | `search` (prefix de matricol sau nume), `groupCode`, `studyYear`, `sort=lastName\|matricol` | —                                                                                 |
| `POST /api/students`, `PATCH /api/students/:id`       | `{ matricol, lastName, firstName, groupCode, studyYear }`                                   | 409 `MATRICOL_TAKEN`; matricol `IE10234` (normalizat cu majuscule)                |
| `GET /api/disciplines` (ambele)                       | `studyYear`, `semester`, `professorId` (admin), `search`, `sort=code\|name`                 | profesorul primește doar disciplinele lui                                         |
| `GET /api/disciplines/:id` (ambele)                   | —                                                                                           | 404 pentru disciplina altui profesor                                              |
| `POST /api/disciplines`, `PATCH /api/disciplines/:id` | `{ code, name, studyYear, semester, credits, professorId }`                                 | 409 `DISCIPLINE_CODE_TAKEN`; 400 cu `details` `professorId: INVALID_PROFESSOR`    |
| `GET /api/sessions` (ambele)                          | —                                                                                           | `{ items }`, cele mai recente primele, fără paginare                              |
| `POST /api/sessions`                                  | `{ academicYear, type, startDate, endDate }`                                                | codul (`2026-2027-IARNA`) îl calculează serverul; 409 `SESSION_CODE_TAKEN`        |
| `PATCH /api/sessions/:id`                             | `{ startDate?, endDate? }`                                                                  | 409 `SESSION_HAS_GRADES`; 400 `INVALID_RANGE` dacă `endDate < startDate`          |

Obiectele: user `{ id, email, name, role, isActive }`; student `{ id, matricol, lastName, firstName,
groupCode, studyYear }`; disciplină `{ id, code, name, studyYear, semester, credits, professor: { id,
name } }`; sesiune `{ id, code, academicYear, type, startDate, endDate }`.

- Dezactivarea unui cont sau schimbarea rolului are efect la următoarea cerere a acelui utilizator.
- Un profesor titular nu poate fi dezactivat și nici făcut admin: disciplinele lui se realocă întâi
  (`PATCH /api/disciplines/:id` cu alt `professorId`). Importurile lui vechi rămân ale lui.
- Valorile unice le verifică indexul UNIQUE din baza de date (`server/src/db/unique.js`), nu un
  SELECT înainte de INSERT, deci și două cereri simultane primesc corect 201 + 409.

## Rapoarte și catalog (pentru client și k6)

Ambele roluri. Toate rutele cer `sessionId` (D11). O sesiune inexistentă dă 404, iar o disciplină a
altui profesor (sau inexistentă) dă tot 404. Fără `disciplineId`, profesorul primește doar
disciplinele lui. Agregările se fac în SQL: `average` are 2 zecimale, `passRate` e o fracțiune între
0 și 1 cu 4 zecimale (procentul îl formatează UI-ul), iar promovat înseamnă notă ≥ 5.

| Rută                                 | Parametri                                                                                                                                              | Răspuns                                                                                                                                                 |
| ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /api/reports/disciplines` (R1)  | `sessionId`, `studyYear`, `semester`                                                                                                                   | `{ items: [{ discipline: { id, code, name }, gradeCount, average, min, max, passRate }] }`, sortat după cod, doar discipline cu note                    |
| `GET /api/reports/distribution` (R2) | `sessionId`, `disciplineId` (obligatorii)                                                                                                              | `{ items: [{ value, count }] }`, mereu 10 elemente (1…10)                                                                                               |
| `GET /api/reports/groups` (R3)       | `sessionId`, `disciplineId` (obligatorii)                                                                                                              | `{ items: [{ groupCode, gradeCount, average, passRate }] }`, sortat după grupă                                                                          |
| `GET /api/reports/:type/export`      | ca la raportul `disciplines` / `distribution` / `groups`                                                                                               | `text/csv`                                                                                                                                              |
| `GET /api/grades` (R4)               | `sessionId`, `disciplineId`, `groupCode`, `minValue`, `maxValue`, `matricol` (prefix), `sort=studentName\|value\|examDate` (cu `-`), `limit`, `cursor` | `{ items: [{ id, value, examDate, student: { id, matricol, lastName, firstName, groupCode }, discipline: { id, code, name }, importId }], nextCursor }` |
| `GET /api/grades/export`             | aceleași filtre, fără `limit` / `cursor`                                                                                                               | `text/csv` în streaming                                                                                                                                 |

- Sortarea implicită a catalogului, și a exportului lui, e `studentName` (D16): nume, prenume, apoi
  id; cu `-studentName`, toate trei descrescător. Comparația e binară (BINARY), deci numele care
  încep cu Ș, Ț, Ă, Â sau Î ajung după Z.
- `nextCursor` se trimite neschimbat, cu aceleași filtre și aceeași sortare; altfel 400
  `INVALID_CURSOR`. `limit` se poate schimba între pagini.
- `matricol` e doar prefix (`IE10` găsește `IE10234`), litere și cifre. `minValue > maxValue` dă 400
  `INVALID_RANGE`.
- Exportul catalogului citește câte 1.000 de note cu cursorul și le scrie direct în răspuns
  (`Transfer-Encoding: chunked`), deci memoria nu crește cu mărimea exportului.

## Note pentru paginare și exporturi

- Cursorul se face doar cu `server/src/api/pagination.js` (`decodeCursor`, `keysetWhere`,
  `cursorPage`); ordinea se termină mereu cu `id`, iar filtrele intră în hash-ul cursorului.
- Exporturile CSV folosesc `server/src/services/csv-export.js` (BOM, virgulă, protecție la formule,
  scriere în streaming cu `drain`).
- Fișierul acceptat e în `UPLOAD_DIR/<id>.csv`; `imports.stored_path` e calea **relativă** la
  `UPLOAD_DIR` (ex. `17.csv`). Workerul o transformă în cale absolută cu
  `resolveStoredPath(config, storedPath)` din `server/src/uploads.js`.
- Tranzacțiile din `withImmediateTransaction` rulează una câte una în același proces (altfel, peste 4
  scrieri simultane blochează thread pool-ul libuv). Nu deschide o tranzacție nouă în interiorul
  alteia: transmite `transaction` mai departe.

## Verificări în browser și capacitate

Pentru Playwright, instalează browserul cu `npx playwright install chromium`, apoi rulează
`npm run test:e2e`. Testul construiește clientul și își pornește propriul API, worker și simulator
pe date sintetice. Pe un sistem cu Chrome deja instalat poți seta variabila
`PLAYWRIGHT_CHROME_CHANNEL=chrome` înainte de a rula testul.

Pentru testul de încărcare, rulează `npm run test:load` după instalarea k6. Vezi
[profilul de încărcare și rezultatele](docs/capacity.md) și [cerințele](docs/requirements.md).
