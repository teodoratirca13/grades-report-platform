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

## Teo Ț. · API-ul, rapoartele și pachetul DBP

### Cum am lucrat cu agentul

Am lucrat cu Claude Code, în VS Code, etapă cu etapă după „Planul meu pe etape”. Pentru fiecare
etapă, agentul citea întâi planul și Contractele tehnice (PDF-urile din `Documentatie/`), apoi
codul existent, și abia după aceea scria. Am cerut ca fiecare decizie pe care Contractele nu o
acoperă să fie listată separat, ca s-o pot confirma cu echipa. Nu i-am lăsat agentului
commit-urile: mă uitam întâi la diff și comiteam eu.

### Caz tehnic · Un index nou care a încetinit de 4 ori sortarea implicită a catalogului

În etapa 6 (DBP), agentul a propus migrarea 009 cu trei indecși pe `grades`, aleși după
`EXPLAIN QUERY PLAN`: `(session_id, discipline_id, value)` pentru R1 și R2, `(session_id, value)`
și `(session_id, exam_date)` pentru sortarea catalogului. Primele măsurători arătau exact ce
așteptam: R1 de la 64 la 4 ms, iar cursorul la 0,6–1 ms pe orice pagină.

Benchmark-ul măsura însă doar sortările după notă și după dată. Sortarea implicită a catalogului,
după numele studentului, lipsea. Când agentul a adăugat-o în E2, a ieșit o regresie provocată chiar
de indecșii lui: fără migrarea 009 prima pagină dura ≈ 9 ms, cu ea ≈ 38 ms. Planul arăta de ce:
SQLite alegea `grades_session_value_idx` pentru filtrul pe sesiune.

Agentul a forțat fiecare index cu `INDEXED BY` și a măsurat. Indexul unic
`(student_id, discipline_id, session_id)` conține deja `student_id`, deci filtrul și JOIN-ul cu
`students` se fac doar din index, iar citirea din tabel se amână până după sortare.
`grades_session_value_idx` nu are `student_id`, deci citea din tabel toate cele 80.000 de note ale
sesiunii. A încercat și alternativele, toate măsurate:

- `ANALYZE` nu schimbă planul;
- `(session_id, student_id)` și `(session_id, value, student_id)` ajută doar paginile adânci și
  încetinesc sortarea după notă.

Soluția a fost un indiciu pentru planificator: filtrul scris `+session_id = ?` (plusul unar face
termenul neindexabil), doar pentru sortarea după nume fără disciplină. Cu disciplină aleasă,
indiciul ar strica planul (3,4 → 6,3 ms), deci nu se aplică. Codul e în
[grade-query-service.js](../server/src/services/grade-query-service.js), cu explicația în
comentariu.

### Ce am verificat

- Rezultatele finale din [results.md](packages/dbp/results.md): sortarea după nume la 9,1 ms pe
  prima pagină și 8–10 ms cu cursor la orice adâncime, cât era înainte de indecși.
- Testul de planuri din `server/test/db/query-indexes.test.js` chiar păzește reparația: cu indiciul
  scos temporar, testul pentru sortarea după nume pică; cu el, trece.
- Costul la import l-am cerut măsurat pentru fiecare index, nu doar pentru toată migrarea, după ce
  prima măsurătoare a arătat +69% pe un import de 100.000 de rânduri. Tabelul a intrat în
  [README-ul DBP](packages/dbp/README.md), împreună cu motivul pentru care păstrăm toți trei
  indecșii.
- Corecția fișierelor CSV de test a pornit de la o problemă pe care am găsit-o eu: fișierele din
  setul standard aveau chei comune, deci importate pe aceeași bază dădeau `GRADE_CONFLICT` în plus
  față de `.expected.json`. I-am descris agentului exact reparația (o partiție proprie pentru
  fiecare fișier). Am cerut trei verificări: că o partiție din 12 încape pentru 100.000 de rânduri
  (are 103.333 de chei), că fișierele fără profesor rămân identice octet cu octet și că testul nou
  pică pe generatorul vechi (găsește 28 de chei comune).

Lecția: un benchmark care măsoară doar interogările vizate de un index nu vede ce strică indexul în
rest. De aceea E2 măsoară acum toate cele trei sortări ale catalogului.

## Teo Z. · Frontend și teste integrate

Codex a verificat cerințele, contractul și răspunsurile implementate în API înainte să extindă clientul. Un exemplu concret a fost afișarea erorilor pe rând. În modelul de date câmpul este column_name, dar răspunsul JSON îl numește column și folosește null pentru o eroare pe întregul rând. Inspecția serializerului a dus la corectarea coloanei din React și la afișarea explicită a erorilor pe întregul rând. Filtrul query este tot column.

Fluxul de import a fost verificat cu Playwright pe un API și un worker real, pornite pe o bază sintetică izolată. Browserul a observat jobul în așteptare și cererile ulterioare de polling, apoi 97 de note aplicate, 3 rânduri invalide și exportul erorilor. Alt test a verificat că profesorul își păstrează sesiunea după reîncărcare și că API-ul blochează operațiile de administrator.
