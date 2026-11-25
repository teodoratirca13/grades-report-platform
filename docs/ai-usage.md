# Utilizarea AI în proiect

## Miky · Workerul pentru importuri CSV (ASY)

### Cum am lucrat cu agentul

Am plecat de la codul colegilor din `main`. Mă interesa să construiesc workerul peste API-ul de
import deja scris, așa că i-am indicat agentului Codex ce să refolosească: serviciul de stări,
parserul CSV comun și funcțiile pentru tranzacții. I-am atras atenția că `stored_path` este
relativ și că tranziția de stare trebuie să primească tranzacția lotului. Pentru lease,
heartbeat și eliberarea jobului, am precizat că actualizările trebuie să verifice atât ID-ul
importului, cât și ID-ul workerului care îl deține.

Am stabilit și cum să comparăm rezultatele cu fișierele `.expected.json`: verificăm liniile
invalide distincte, pentru că o singură linie poate avea mai multe coduri de eroare. Pe baza
acestor indicații, agentul a scris implementarea workerului, simulatorul și testele ASY.

### Caz tehnic · Inserarea notelor cu SQLite și Sequelize

Workerul are nevoie de `INSERT … ON CONFLICT DO NOTHING RETURNING row_number` pentru a identifica
rândurile inserate în fiecare lot. Pentru rândurile rămase, compară nota și data cu cele din
catalog, astfel încât să distingă o notă deja prezentă de un conflict.

Prima implementare a agentului a eșuat la verificarea cu CSV-urile generate. Dialectul SQLite
din Sequelize detecta instrucțiunea care începea cu `INSERT INTO` și apela metoda `run()` a
driverului. Metoda permite executarea inserării, dar nu oferă lista de rânduri din `RETURNING`.
Agentul a verificat implementarea dialectului și a mutat datele lotului într-un CTE
(`WITH batch AS (VALUES …)`). Astfel, interogarea folosește metoda `all()`, iar workerul
primește numerele de linie inserate. Inserarea și checkpoint-ul sunt salvate în aceeași
tranzacție.

Implementarea se află în [batch-storage.js](../server/src/worker/batch-storage.js), iar suita
ASY verifică atât notele deja prezente, cât și conflictele apărute după validare.

### Ce am cerut să verificăm

Am cerut o rulare locală prin API, cu procese separate pentru API, worker și simulator.
În prima rulare, cazul cu 3% erori a inserat note cu chei comune cu fișierul de 10%. Asta a
schimbat rezultatul următoarei validări. Am reluat demonstrația pe o copie curată a bazei,
începând cu fișierul de 10%, care e respins înainte să scrie note. Ordinea verificată este
acum și în ghidul ASY.

- Suita completă a trecut cu 346 de teste. Testele ASY includ cinci importuri a câte 100.000 de
  rânduri și reluarea după oprirea forțată la linia fizică 40.000.
- Pentru toate cele 11 CSV-uri generate, numerele de linie invalide au coincis cu fișierele
  `.expected.json` când fiecare probă a pornit de la catalogul inițial.
- În verificarea locală prin API, `erori-10.csv` a fost respins cu 100 de rânduri invalide și
  zero note inserate, iar `erori-3.csv` a finalizat cu 970 de note inserate și 30 de rânduri
  invalide. Ambele notificări au ajuns în starea `SENT`.

Pașii de reproducere sunt în [ghidul ASY](packages/asy/README.md).
