# Progresul pe etape · Teo Ț.

Stadiu la 25 noiembrie 2026, față de „Planul meu pe etape” (din `Documentatie/`). Etapele 0–5
sunt implementate, înaintea calendarului din plan (etapa 5 era programată pentru 2–4 decembrie).
Urmează pachetul DBP (etapa 6).

| Etapa                       | Ce s-a livrat                                                             | Unde                                                |
| --------------------------- | ------------------------------------------------------------------------- | --------------------------------------------------- |
| 0. Pregătire                | Repozitoriul, branch-urile, CI-ul `lint-and-test`                         | `main`                                              |
| 1. Fundația                 | Monorepo, `shared/`, configurația, baza de date, serviciul de stări       | `main` (`b59278c`)                                  |
| 1b. Seed și generator CSV   | Seed determinist, fișierele CSV de test, factories pentru teste           | `main` (`2931010`); corecția partițiilor pe `teo-t` |
| 2. Express și autentificare | App Express 5, formatul erorilor, validarea, login, roluri, 404 pe obiect | `main` (`babd1ba`, `4fc8822`)                       |
| 3. API-ul de importuri      | Upload cu idempotență, istoric, detalii, anulare, retry, erori pe rând    | `main` (`881684e`)                                  |
| 4. Administrare             | Utilizatori, studenți, discipline, sesiuni                                | `main` (`c25680b`)                                  |
| 5. Rapoarte și catalog      | R1–R3, catalogul R4 cu cursor, exporturi CSV în streaming                 | `teo-t`, încă necomis                               |
| 6. Pachetul DBP             | —                                                                         | neînceput                                           |
| 7. Teste și documentație    | —                                                                         | neînceput                                           |
| 8. Final comun              | —                                                                         | neînceput                                           |

Rutele, parametrii și formatele de răspuns sunt descrise în `README.md` (secțiunile „Upload de
importuri”, „Administrare”, „Rapoarte și catalog”). Documentul de față spune ce e făcut, ce s-a
verificat și ce decizii am luat acolo unde Contractele nu spun nimic.

## Etapele 0–2: fundația și autentificarea

- **Baza de date:** migrări Umzug, câte una pe tabel, cu toate `CHECK`-urile, `UNIQUE`-urile și
  indexul unic parțial pe `file_hash` (D6). Cele 4 `PRAGMA` se aplică la fiecare conexiune nouă
  (C1). Tranzacțiile de scriere sunt `IMMEDIATE` (C2) și rulează una câte una în același proces
  (`server/src/db/transaction.js`).
- **Serviciul de stări** (`server/src/services/import-state-service.js`): tranzițiile T1–T11,
  fiecare un singur `UPDATE … WHERE status = ?`. Notificarea se scrie în aceeași tranzacție cu
  starea finală.
- **Seed și generator CSV:** datele sunt deterministe (`mulberry32`, seed 42): 8.000 de studenți,
  60 de discipline, 200.000 de note. Generatorul scrie un `.expected.json` lângă fiecare fișier.
- **API:** un singur format de eroare, validare zod strictă (parametrii necunoscuți dau 400),
  login cu bcrypt cost 12 și limită de 10 încercări pe minut. Utilizatorul se reîncarcă din bază
  la fiecare cerere, deci dezactivarea are efect imediat.

## Etapa 3: importurile

Upload cu verificările în ordinea fixă din Contracte. Cursa dintre două uploaduri identice e
prinsă la inserare, pe indexul unic (invariantul I1). Mai sunt istoricul cu paginare offset și
`include: uploader`, detaliile, anularea și retry-ul prin serviciul de stări, erorile pe rând cu
cursor și exportul lor în streaming. Cursorul opac e scris o singură dată, în
`server/src/api/pagination.js`, și e refolosit de catalog.

## Etapa 4: administrarea

Rutele pentru utilizatori, studenți, discipline și sesiuni. Nu există nicio rută `DELETE`.

- Regulile de business, fiecare cu testul ei: `EMAIL_TAKEN`, `MATRICOL_TAKEN`,
  `DISCIPLINE_CODE_TAKEN`, `SESSION_CODE_TAKEN`, `CANNOT_MODIFY_SELF`, `USER_HAS_DISCIPLINES`,
  `SESSION_HAS_GRADES` și 400 dacă titularul unei discipline nu e un profesor activ.
- Verificările se fac în aceeași tranzacție `IMMEDIATE` cu scrierea. De exemplu, un profesor nu
  poate fi dezactivat între numărarea disciplinelor lui și alocarea uneia noi.
- Valorile unice le verifică indexul `UNIQUE` din bază (`server/src/db/unique.js`), nu o citire
  înainte de inserare. Trei cereri simultane cu același email dau un 201 și două 409.
- Criteriul F4: un profesor primește 403 pe fiecare rută de admin, chiar și cu o cerere invalidă,
  pentru că rolul se verifică înaintea validării. Testul general e în
  `server/test/api/admin-access.test.js`.

## Etapa 5: rapoartele și catalogul

- **R1–R3** (`server/src/services/report-service.js`) sunt scrise direct în SQL, ca planul de
  execuție să fie exact cel măsurat în DBP. Media și rata de promovare se rotunjesc tot în SQL
  (C10).
- **Catalogul R4** (`server/src/services/grade-query-service.js`): studentul și disciplina vin în
  aceeași interogare (JOIN). Ordinea se termină mereu cu `grades.id` (C18). Hash-ul cursorului
  include filtrele, sortarea și cine îl cere: un cursor obținut de admin dă 400 pentru un profesor.
- **Exporturile** folosesc modulul comun `csv-export.js` (BOM, virgulă, protecție la CSV
  injection). Exportul catalogului citește câte 1.000 de note cu cursorul, fără `OFFSET`, și le
  scrie direct în răspuns.
- **Acces:** o sesiune inexistentă și o disciplină a altui profesor dau 404 înaintea oricărei
  interogări pe note (`server/src/services/report-scope.js`).

## Decizii luate acolo unde Contractele nu spun nimic

Sunt de confirmat cu echipa. Fiecare e acoperită de teste, deci o schimbare se vede imediat.

| Unde                | Decizia                                                                                          |
| ------------------- | ------------------------------------------------------------------------------------------------ |
| Administrare        | `POST` întoarce direct obiectul creat (ca la importuri), nu `{ user }`                           |
| Administrare        | Un `PATCH` cu corp gol dă 400 `EMPTY_BODY`                                                       |
| Sesiuni             | Un `PATCH` pe o sesiune cu note, cu aceleași date, dă 200: nu schimbă nimic                      |
| Discipline          | Un profesor care trimite `professorId`-ul altcuiva primește o listă goală (ca `uploaderId`)      |
| Rapoarte, catalog   | O sesiune inexistentă dă 404                                                                     |
| Catalog             | Sortarea implicită e după numele studentului (nume, prenume, id)                                 |
| Exporturi           | Coloanele CSV (de exemplu, exportul catalogului include și codul sesiunii)                       |
| Fișiere CSV de test | Fiecare fișier din setul standard are partiția lui din 12; perechea `valid-*` e testul pentru D1 |

## Rezultate verificate

- `npm test`: 31 de fișiere, 454 de teste, toate trec (inclusiv cele ale workerului). Etapa 4 a
  adăugat 75 de teste, iar etapa 5 32.
- Testul de control F3: R1–R3 coincid cu un calcul SQL scris separat, pe 600 de note aleatoare.
- Paginarea catalogului, pe pagini de câte 2 și pentru toate cele 6 sortări, nu sare și nu repetă
  nicio notă, nici cu valori repetate la granița paginilor. O notă inserată între două cereri
  apare o singură dată.
- Setul standard de fișiere CSV: singura suprapunere de chei valide e perechea
  `valid-virgula` × `valid-punct-virgula` (1.000 de chei, aceleași note și date).

Timpii de mai jos sunt o primă probă pe baza seed (200.000 de note), **fără** indecșii de raport,
deci starea „înainte” pentru DBP. Mediana a 5 cereri, cu aplicația în același proces (supertest),
pe calculatorul de dezvoltare. Nu sunt măsurătorile din DBP, care vor folosi `bench:dbp`.

| Cerere                                     | Mediana  |
| ------------------------------------------ | -------- |
| R1, o sesiune                              | 66 ms    |
| R2 și R3, o disciplină                     | 6–8 ms   |
| Catalog, prima pagină (după nume)          | 10 ms    |
| Catalog, prima pagină (după notă sau dată) | 49–52 ms |
| Exportul unei sesiuni (80.000 de note)     | ≈ 1,9 s  |

## Probleme găsite și reparate

- **Chei comune în fișierele CSV de test** (etapa 1b): fișierele din setul standard foloseau aceeași
  partiție, deci al doilea import primea sute de `GRADE_CONFLICT` în plus față de `.expected.json`.
  Acum fiecare fișier are partiția lui, iar setul se poate importa integral, în orice ordine.
- **Listeneri agățați la exporturi** (etapa 3, găsită în etapa 5): la fiecare pauză de scriere
  (`drain`) rămânea un listener pe răspuns, iar un export mare aduna sute
  (`MaxListenersExceededWarning`). Reparat în `csv-export.js`, cu test.

## Probleme deschise

- **Coverage:** în `npm run coverage`, testul cu 5 importuri de câte 100.000 de rânduri
  (`server/test/worker/asy.test.js`) depășește limita de 180 s. Separat trece în aproximativ 22 s,
  iar în `npm test` trece. De stabilit cu Miky: îl excludem din rularea cu coverage sau îi mărim
  limita.
- **Prettier:** `client/main.jsx` și `client/vite.config.js` nu au newline la final, deci
  `npx prettier --check .` raportează două fișiere.
- **Documentația ASY:** `docs/packages/asy/README.md` spune că fișierele de test au chei comune și
  că ordinea importurilor contează. După corecția partițiilor nu mai e adevărat, deci paragraful
  trebuie actualizat odată cu integrarea ei în `main`.
- **Integrare:** corecția partițiilor e pe `teo-t`, iar etapa 5 nu e încă comisă. Amândouă intră
  în `main` prin următorul PR.

## Ce urmează: etapa 6, pachetul DBP

`scripts/bench-dbp.js` (mediana și p95, cu `EXPLAIN QUERY PLAN` salvat în `docs/packages/dbp/`),
experimentele E1 (indexul acoperitor pentru R1 și R2), E2 (offset vs. cursor) și E3 (N+1),
migrarea separată cu indecșii finali, costul indecșilor la un import de 100.000 de rânduri
(împreună cu Miky) și ADR-ul DBP în `docs/adr/`.
