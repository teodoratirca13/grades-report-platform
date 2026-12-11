# Catalog de note

Aplicația importă note din CSV, arată erorile pe rând și prezintă rapoarte agregate și catalogul filtrabil. Datele de lucru și demonstrație sunt sintetice.

## Actori și acces

- Profesorul importă și consultă notele disciplinelor proprii. Poate consulta, anula sau relua propriile importuri în stările permise de server.
- Administratorul gestionează conturile, studenții, disciplinele, titularii și sesiunile. Poate vedea și gestiona importurile tuturor.
- Workerul citește coada din baza de date, validează și aplică notele în loturi. Simulatorul primește notificările din outbox.

Serverul decide accesul pe rol și proprietate. Interfața protejează rutele și folosește canCancel și canRetry din răspuns. API-ul întoarce 403 pentru operații interzise rolului și 404 pentru resursele care nu sunt vizibile. Cookie-ul de autentificare este httpOnly.

## Fluxuri și criterii de acceptare

| Flux | Acțiune                        | Criteriu observabil                                                                                                                                                               |
| ---- | ------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| F1   | Login și upload CSV            | Cererea de upload întoarce 202 pentru un job nou. UI-ul actualizează starea și progresul la două secunde în tabul vizibil, încetinește în fundal și se oprește în stări finale.   |
| F2   | Istoric și corectarea erorilor | Istoricul are filtre, sortare și paginare. Erorile se filtrează după cod și coloană, pot fi parcurse cu cursor și pot fi exportate.                                               |
| F3   | Rapoarte și catalog            | R1 arată situația disciplinelor, R2 distribuția notelor și R3 situația grupelor. Catalogul cere sesiune, acceptă filtre și folosește cursor. Exportul păstrează filtrul aplicat.  |
| F4   | Administrare                   | Administratorul creează și editează resursele permise și monitorizează toate importurile. Profesorul nu poate accesa această zonă sau operațiile API rezervate administratorului. |

La retransmiterea aceluiași fișier interfața păstrează cheia de idempotență. Pentru un import existent afișează același job. Dacă în validare sunt peste 5% rânduri invalide, importul eșuează înainte de aplicare. Exact 5% trece. O notă deja prezentă și identică se contabilizează separat. Nota existentă nu se suprascrie. Stările Eșuat și Anulat sunt distincte de Finalizat. Progresul vine din API, separat pentru validare și aplicare.

## Verificări

- Playwright parcurge F1 prin browser, API și worker real, pe date izolate. Verifică și blocarea administrării pentru profesor.
- Testele backend acoperă permisiunile, intrările invalide, unicitatea, pragul de 5%, stările și recuperarea.
- Testul de capacitate folosește 5, 20 și 50 utilizatori virtuali, 200.000 de note inițiale și cinci importuri concurente de câte 100.000 de rânduri.
- Dovezile ASY și DBP și explicațiile alternative sunt în [ghidul ASY](packages/asy/README.md), [rezultatele DBP](packages/dbp/README.md) și [ADR-uri](adr/).

Pentru pornire și demonstrație, consultă [README](../README.md) și [ghidul demo](demo.md).
