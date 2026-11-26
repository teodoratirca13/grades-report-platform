# Demonstrația · ghid pentru repetiție

Ghidul pentru susținere: pregătirea, ordinea demonstrației și răspunsurile la întrebările probabile,
inclusiv despre părțile colegilor (specificația cere ca fiecare să poată explica toate fluxurile
principale). Toți pașii au fost rulați pe 25 noiembrie 2026, în mod producție, pe o copie curată a
proiectului.

## Pregătire (≈ 10 minute înainte)

```bash
cp .env.example .env        # NODE_ENV=production, JWT_SECRET nou, COOKIE_SECURE=false (HTTP local)
npm ci
npm run migrate
NODE_ENV=development npm run seed     # 200.000 de note, conturile din README
npm run csv -- --samples              # fișierele din data/csv/
npm run build
npm start                             # terminal 1: API + client, http://localhost:3000
npm run worker                        # terminal 2
npm run mock:notifications            # terminal 3
```

Repetiția generală e `npm run smoke`: 35 de verificări, ≈ 10 s. Smoke test-ul importă fișierele
de demonstrație, așa că după el se reface seed-ul (`NODE_ENV=development npm run seed`) și se
repornesc API-ul și workerul. Altfel, la demonstrație, `mare-100k.csv` ar fi recunoscut ca duplicat.

Pe un laptop macOS, ține sistemul treaz pe toată durata: alimentare la priză sau `caffeinate -di`
într-un terminal. Un Idle Sleep oprește API-ul și workerul (vezi `docs/testing.md`).

Conturi: `admin@catalog.test` / `admin-dev-123`, `profesor1@catalog.test` / `profesor-dev-123`.

## Scenariul (≈ 15 minute)

Paginile de import, rapoarte și administrare din client sunt ale lui Teo Z. Unde nu sunt gata,
același pas se arată prin API: în browser, după login, rutele GET se deschid direct.

| #   | Ce arăți                                                               | Ce trebuie să se vadă                                                                                                       |
| --- | ---------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| 1   | Login ca admin                                                         | Cookie `httpOnly`; `GET /api/auth/me` → utilizatorul                                                                        |
| 2   | **F1** · upload `mare-100k.csv` (100.000 de rânduri)                   | 202 în ≈ 150 ms; progresul crește în VALIDATING, apoi în APPLYING; COMPLETED cu 99.000 de note și 1.000 de rânduri respinse |
| 3   | Același fișier încă o dată                                             | 200 cu același import, `duplicate: true` (I1)                                                                               |
| 4   | **F4** · anulare cât importul e în APPLYING                            | 409 `INVALID_TRANSITION`                                                                                                    |
| 5   | **F2** · upload `erori-10.csv`                                         | FAILED cu `VALIDATION_THRESHOLD_EXCEEDED`, zero note (I2); erorile pe rând și exportul lor CSV                              |
| 6   | **F2** · upload `erori-3.csv`                                          | COMPLETED cu 970 de note și 30 de rânduri respinse                                                                          |
| 7   | Login ca profesor, upload `profesor.csv`                               | Rândurile pe disciplinele altuia → `NOT_DISCIPLINE_OWNER` (I6); importul adminului → 404, nu 403 (I7)                       |
| 8   | **F3** · R1, R2, R3 pe sesiunea `2025-2026-IARNA`; catalogul; exportul | Profesorul vede doar disciplinele lui; disciplina altuia → 404; exportul vine în streaming                                  |
| 9   | **F4** · disciplină cu cod duplicat; profesorul pe `/api/users`        | 409 `DISCIPLINE_CODE_TAKEN`; 403                                                                                            |
| 10  | **ASY** · recuperare după crash (vezi mai jos)                         | Importul continuă de la checkpoint, fără note pierdute sau dublate                                                          |
| 11  | **DBP** · `docs/packages/dbp/results.md` și două planuri               | R1 de la 64 la 4 ms; OFFSET vs. cursor la pagina 1.600; N+1: 102 interogări → 2                                             |

### Recuperarea după crash (pasul 10)

1. Generează un fișier de 100.000 de rânduri cu chei încă nefolosite, apoi încarcă-l:
   `npm run csv -- --rows 100000 --partition 11/12 --out data/csv/crash.csv`. Faza de aplicare
   durează câteva secunde, deci e timp pentru pasul următor (fișierele mici trec prea repede).
2. Când importul e în APPLYING, oprește workerul brusc: `kill -9 <pid>`, nu Ctrl+C (Ctrl+C e
   oprirea controlată, care eliberează jobul imediat).
3. Arată în bază: starea rămâne APPLYING, `apply_checkpoint` e ultima linie confirmată, iar
   notele importului sunt exact cele din loturile confirmate.
4. Repornește workerul (`npm run worker`). După expirarea lease-ului (≈ 30 s), importul e
   revendicat din nou (`attempts` = 2) și continuă de la checkpoint.

Verificat: oprit la 36.000 de rânduri (checkpoint la linia 36.001), încheiat COMPLETED la 33 s
după repornire, cu 99.000 de note, fiecare `row_number` o singură dată.

## Cum funcționează părțile colegilor (răspunsuri pregătite)

### Workerul (Miky)

- **Revendicarea atomică** (`claimNext` din `server/src/services/import-state-service.js`): un
  singur `UPDATE imports SET status = …, worker_id = ?, lease_until = ?, attempts = attempts + 1
WHERE id = (SELECT id … ORDER BY created_at, id LIMIT 1) RETURNING id`. SQLite execută
  instrucțiunea sub lock-ul de scriere, deci doi workeri nu pot primi același import. Sunt
  revendicate importurile `QUEUED` și cele active al căror lease a expirat (worker oprit).
- **Lease și heartbeat** (`server/src/worker/run-worker.js`): la revendicare, `lease_until` =
  acum + 30 s. Un heartbeat îl prelungește la fiecare 10 s. Dacă workerul moare, lease-ul expiră
  și alt worker (sau același, repornit) preia importul.
- **Checkpoint-ul în aceeași tranzacție cu lotul** (`writeBatch` din
  `server/src/worker/process-import.js`): fiecare lot de 1.000 de rânduri e o tranzacție IMMEDIATE
  care verifică întâi că workerul încă deține importul (`WHERE id = ? AND worker_id = ? AND
status = ?`), apoi scrie notele sau erorile, contoarele și checkpoint-ul. Un crash pierde cel
  mult lotul neconfirmat. La reluare, fișierul se recitește, iar rândurile până la checkpoint
  sunt sărite. Un worker care a pierdut lease-ul primește 0 rânduri modificate și se oprește
  (`LeaseLostError`), fără să mai scrie.
- **Eșecuri:** o eroare tranzitorie eliberează importul cu backoff (1 s, 4 s, 16 s). După 3
  încercări, importul devine FAILED cu `MAX_ATTEMPTS_EXCEEDED`, iar notele lui se șterg în aceeași
  tranzacție (I3). Doar acest cod permite „Reîncearcă” (T11, `run_number` + 1).
- **Notificările** (outbox): rândul din `notifications` se scrie în aceeași tranzacție cu starea
  finală. Workerul îl trimite separat, cu `Idempotency-Key: import-<id>-run-<n>`. Un eșec al
  serviciului extern nu schimbă niciodată starea importului.

### Clientul (Teo Z.)

- Paginile de import interoghează `GET /api/imports/:id` la 2 s și afișează `progress`
  (`{ phase, done, total }`; `done` nu depășește `total`). Pe server, progresul e `null` în
  QUEUED și în stările finale.
- Orice răspuns 401 duce la pagina de login (C17). Cookie-ul e `httpOnly`, deci clientul nu îl
  citește niciodată.
- `Idempotency-Key` se generează când utilizatorul alege fișierul și se păstrează la retrimiteri
  (C16): un dublu-click dă același import.

La data acestui ghid, clientul are doar ecranul de login (schiță). Paginile de mai sus trebuie
repetate cu Teo Z. când sunt gata.

## Dacă ceva nu merge în timpul demonstrației

| Simptom                                                    | Verifică                                                                                           |
| ---------------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| Serverul nu pornește                                       | Mesajul din terminal: migrări lipsă (`npm run migrate`), `.env` invalid, lipsește `npm run build`  |
| Login 200, dar apoi 401                                    | `COOKIE_SECURE=true` pe HTTP: pune `false` pentru localhost                                        |
| Importul stă în QUEUED                                     | Workerul nu e pornit                                                                               |
| `mare-100k.csv` dă „duplicat” la primul upload             | Setul a fost deja importat (de exemplu de smoke test): refă seed-ul                                |
| Cereri lente                                               | Log-ul API-ului: „Cerere lentă” (peste 1 s); cu `LOG_LEVEL=debug`, durata fiecărei cereri          |
| Login 429                                                  | 10 încercări pe minut per IP: așteaptă un minut                                                    |
| Totul îngheață minute întregi, apoi își revine dintr-odată | Laptopul a adormit (Idle Sleep pe baterie): la priză, sau `caffeinate -di` pe durata demonstrației |
