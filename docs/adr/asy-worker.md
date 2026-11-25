# ADR ASY · Coadă SQLite și worker separat

## Context

Uploadul unui CSV trebuie să răspundă după verificarea structurii și salvarea fișierului.
Validarea de catalog, aplicarea notelor și notificarea pot dura și trebuie să se poată relua după
oprirea procesului.

## Decizie

Păstrăm coada în tabelul `imports` și rulăm un worker separat. Revendicarea atomică acordă un
lease unei porniri identificate prin UUID. Fiecare lot verifică proprietarul în tranzacție
IMMEDIATE, iar progresul confirmat este salvat împreună cu datele. După întrerupere, workerul
recitește CSV-ul și reia de la ultima linie fizică confirmată. În validare, recitirea reconstruiește
și prima apariție a fiecărei chei.

Notificarea este înregistrată în outbox-ul SQLite odată cu starea finală și livrată prin HTTP.
Cheia de idempotență permite retrimiterea când răspunsul se pierde după acceptare.

## Alternative evaluate

| Opțiune                        | Compromis                                                                                 |
| ------------------------------ | ----------------------------------------------------------------------------------------- |
| Worker în procesul API         | Pornire simplă, cu procesarea și API-ul în același ciclu de viață                         |
| BullMQ și Redis                | Coadă dedicată, cu încă un serviciu de operat și coordonare între Redis și SQLite         |
| Coadă SQLite și proces separat | Tranzacții comune cu datele importului și recuperare după restart, cu scrieri serializate |

## Limite și verificare

Soluția presupune că procesele împart aceeași bază și aceleași fișiere. Scrierile concurente se
serializează, iar citirea după un crash reparcurge prefixul CSV. Dacă dimensiunea catalogului
crește suficient de mult, căutările de referințe pot fi mutate pe loturi. Scenariile pentru
concurență, întrerupere, eșec și cereri duplicate se rulează cu `npm run test:asy`.
