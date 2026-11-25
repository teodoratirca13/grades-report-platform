# Pachetul ASY · Procesarea importurilor

## Demonstrație locală

Din rădăcina proiectului, cu Node 26, instalează dependențele cu `npm ci` și copiază
`.env.example` în `.env`. În PowerShell folosește `Copy-Item .env.example .env`. Pe o bază de
dezvoltare pe care o poți recrea, rulează `npm run seed` și `npm run csv -- --samples`.

Pornește API-ul cu `npm run dev`, workerul cu `npm run worker` și simulatorul cu
`npm run mock:notifications`, fiecare în propriul terminal. Cu contul admin din README,
încarcă întâi `erori-10.csv`, apoi `erori-3.csv`. Primul import trece în `FAILED` cu 100 de
rânduri invalide și zero note inserate. Al doilea ajunge în `COMPLETED` cu 30 de rânduri
invalide și 970 de note inserate. Ordinea contează deoarece fișierele conțin chei comune
și o notă inserată de primul import poate schimba validarea celui de-al doilea. În lista
de erori, compară numerele de linie distincte cu fișierele
`.expected.json`, deoarece o linie poate avea mai multe erori.

## Rezultate verificate

`npm run test:asy` folosește baze temporare și suita de mai jos poate fi rulată fără seed.
Suita completă a proiectului a trecut cu 346 de teste, dintre care 13 pentru worker și notificări.
Acoperirea globală a fost de 94,55% pentru instrucțiuni și 87,42% pentru ramuri.

| Scenariu                                                  | Rezultat verificat                                                                        |
| --------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| Cinci importuri simultane de câte 100.000 de rânduri      | Cinci importuri `COMPLETED`, fiecare cu 100.000 de note în SQLite                         |
| Import cu 10% erori și import cu eșec repetat în aplicare | Ambele `FAILED`, cu codurile corespunzătoare și zero note rămase                          |
| Oprire bruscă la linia fizică 40.000                      | Reluare de la checkpoint-ul 39.001 și exact 100.000 de note la final, fără duplicate      |
| Două uploaduri secvențiale și cinci concurente            | Un singur job și o singură notă                                                           |
| Notificări cu HTTP 500, timeout și retrimitere            | Trimitere reușită după recuperare sau `FAILED` după trei eșecuri, cu importul `COMPLETED` |
| Setul complet de 11 CSV-uri generate                      | Liniile fizice invalide coincid cu `.expected.json` pe copii ale bazei seed               |

Linia fizică include antetul. La oprirea de la linia 40.000, lotul în curs este abandonat,
iar cele 39.000 de rânduri de date din loturile confirmate rămân în bază.

SQLite permite o singură tranzacție de scriere la un moment dat. Testele acoperă concurența la
procesarea loturilor. Timpul total de executare depinde de disc și de încărcarea mașinii.
