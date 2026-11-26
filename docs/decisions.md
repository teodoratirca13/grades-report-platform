# Decizii ale echipei, după Contractele tehnice

Continuarea listei D1–D13 din Contractele tehnice: decizii luate acolo unde contractele nu spun
nimic. Fiecare are un test care o verifică.

## D14 · POST întoarce direct obiectul creat

- Crearea unei resurse (users, students, disciplines, sessions) întoarce 201 Created, cu obiectul
  direct în corp (fără înveliș de tipul `{ user: … }`) și header-ul `Location: /api/<resursa>/<id>`.
- Corpul are exact aceeași formă ca la `GET /:id`: o singură funcție de serializare per resursă,
  pentru GET, POST și PATCH. La users, `password_hash` nu apare niciodată.
- Excepții intenționate: `POST /api/auth/login` întoarce `{ user }`; `POST /api/imports` rămâne
  202, sau 200 cu `"duplicate": true`, ca în contracte.

Implementare: rutele din `server/src/api/routes/`, serializerele din
`server/src/api/serializers/admin.js` și `serializeUser`. Test:
`server/test/api/created-location.test.js`.

## D15 · PATCH cu corp gol dă 400

- PATCH fără niciun câmp → 400 `VALIDATION_ERROR`, cu mesajul „Trimite cel puțin un câmp de
  modificat.” Regula e comună pentru toate rutele PATCH.
- PATCH cu exact valorile existente → 200.
- `PATCH /api/sessions/:id` dă 409 `SESSION_HAS_GRADES` doar dacă `startDate` sau `endDate` se
  schimbă efectiv.

Implementare: `atLeastOneField` în `server/src/api/schemas/common.js`. Teste: `users.test.js`,
`students.test.js`, `sessions.test.js`.

## D16 · Sortarea implicită a catalogului

- Pentru `GET /api/grades` și exportul lui, fără parametrul `sort`, sortarea implicită e
  `studentName`.
- `studentName` = `students.last_name`, apoi `students.first_name`, apoi `grades.id`. Cu
  `-studentName`, toate trei sunt descrescătoare.
- Cursorul conține `last_name`, `first_name` și id-ul ultimului rând.
- Comparația textului rămâne BINARY. Limită documentată: numele care încep cu Ș, Ț, Ă, Â, Î ajung
  după Z.

Implementare: `server/src/services/grade-query-service.js`. Test: `grades.test.js` („sortarea
după nume (D16)”).

## D17 · Id-uri inexistente: 404 vs. 400

- Un id din URL sau din query care nu există → 404 `NOT_FOUND`. Un id din corp care nu există →
  400 `VALIDATION_ERROR`.
- `sessionId` în `/api/reports/*` și `/api/grades`: lipsește sau nu e întreg pozitiv → 400
  `VALIDATION_ERROR`; corect scris, dar inexistent → 404 `NOT_FOUND`.

Implementare: `report-scope.js`, filtrele `professorId` (discipline) și `uploaderId` (importuri).
Teste: `reports.test.js`, `grades.test.js`, `disciplines.test.js`, `imports-read.test.js`.

## D18 · Coloanele CSV-urilor exportate

Separator virgulă, BOM UTF-8, streaming, protecție la CSV injection, ca în contracte. Numele
coloanelor stau o singură dată, în `shared/constants.js` (`EXPORT_COLUMNS`).

| Export                | Coloane                                                                                   |
| --------------------- | ----------------------------------------------------------------------------------------- |
| Erorile unui import   | `rand, coloana, cod_eroare, mesaj, valoare, faza`                                         |
| Catalog (R4)          | `matricol, nume, prenume, grupa, cod_disciplina, disciplina, sesiune, nota, data_examen`  |
| R1                    | `cod_disciplina, disciplina, numar_note, media, nota_minima, nota_maxima, rata_promovare` |
| R2 (mereu 10 rânduri) | `nota, numar_note`                                                                        |
| R3                    | `grupa, numar_note, media, rata_promovare`                                                |

Numerele sunt cele din JSON: media cu 2 zecimale, rata de promovare între 0 și 1 cu 4 zecimale,
punct ca separator zecimal. Teste: `reports.test.js`, `grades.test.js`, `imports-read.test.js`.

## D19 · Obiectivele de performanță

- Obiectivele, stabilite de echipă și care nu mai trebuie confirmate cu profesorul: p95 sub 500 ms
  la 20 de utilizatori virtuali, rata erorilor sub 1% și un import de 100.000 de rânduri în sub 2
  minute.
- Testul k6 și raportul de capacitate rămân în plan, fără alte schimbări.
