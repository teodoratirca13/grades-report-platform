# Capacitatea aplicației

## Reproducere

Rulează din rădăcina repozitoriului cu Node 26 și [k6](https://github.com/grafana/k6/releases/tag/v1.4.0) instalat. Dacă executabilul nu este în PATH, setează K6_BIN la calea lui. Comanda npm run test:load pregătește o bază nouă pentru fiecare nivel în data/capacity, pornește API-ul, workerul și simulatorul local, apoi salvează rezultatele JSON. Comanda npm run test:load -- --smoke folosește un volum redus pentru verificarea infrastructurii.

Rularea completă măsoară întâi un import izolat de 100.000 de rânduri. Pentru fiecare dintre 5, 20 și 50 utilizatori virtuali, pornește din nou de la 200.000 de note sintetice și lansează cinci importuri de câte 100.000 de rânduri, cu chei disjuncte. Nivelul de citire durează trei minute și alocă 60% cererilor de raport, 25% listelor paginate și 15% interogărilor de stare. Lansarea workerului coincide cu inițializarea k6. Cererile de status suplimentare, la o secundă, sunt folosite exclusiv pentru a măsura finalizarea importurilor. k6 își măsoară doar cererile proprii.

## Obiective

Decizia [D19](decisions.md#d19--obiectivele-de-performanță) fixează p95 sub 500 ms la 20 utilizatori pentru rapoarte și liste, rata erorilor sub 1% și importul izolat sub două minute. Prin capacitate estimată înțelegem cel mai mare nivel măsurat care rămâne sub 500 ms și 1%, cu cele cinci importuri finalizate corect. Citirea și scrierea partajează același sistem local. Valorile nu se extrapolează la alte sisteme.

CPU-ul este procent dintr-un singur nucleu logic, nu din toată mașina. Memoria este maximul RSS observat pentru procesul care găzduiește API-ul și pentru worker. Procesul API găzduiește și orchestrarea și simulatorul, iar k6 rulează pe aceeași mașină. Eșantionarea la două secunde poate rata vârfuri între probe.

## Rezultate măsurate la 10 decembrie 2026

Mediu: Windows 11 (win32 10.0.26300), AMD Ryzen 5 3500U, 8 procesoare logice, 6 GiB RAM disponibili sistemului, Node v26.8.2, k6 1.4.0, SQLite local. Măsurătorile indică performanța pe acest laptop. Au existat și procese de dezvoltare/verificare pe aceeași mașină.

Importul izolat a înregistrat 100.000 note. Timpul până la 202 a fost de 2,19 s, iar de la 202 până la final 83,44 s (aproximativ 85,63 s total). Ținta de două minute a fost atinsă. Ținta separată de două secunde pentru răspunsul uploadului, din descrierea F1, a fost depășită.

|  VU | Cereri/s | p50 ms | p95 ms | Erori k6 | CPU API % | RSS API MiB | CPU worker % | RSS worker MiB | Joburi finalizate | Note aplicate per job la oprire |
| --: | -------: | -----: | -----: | -------: | --------: | ----------: | -----------: | -------------: | ----------------: | ------------------------------: |
|   5 |     4,36 |    105 |    441 |    0,00% |        23 |         259 |           75 |            254 |               0/5 |                   71.000–73.000 |
|  20 |    13,06 |    320 |  1.651 |    0,00% |        54 |         329 |           80 |            274 |               0/5 |                   78.000–80.000 |
|  50 |    13,55 |  2.586 |  4.671 |    0,00% |        56 |         315 |           80 |            281 |               0/5 |                   79.000–82.000 |

p50 și p95 se referă la rapoarte și liste. La fiecare nivel, k6 rulează trei minute și verificarea importurilor așteaptă până la cinci minute. Numărul de note din ultima coloană provine din SQLite, după oprirea workerului din proba respectivă. Un timeout de observare se raportează separat de o stare FAILED a aplicației.

La 5 VU a fost respectat pragul pentru citiri, iar la 20 VU p95 a depășit obiectivul de 500 ms. Zero erori HTTP arată că cererile s-au încheiat cu succes, chiar când latența a crescut. Cele cinci importuri au rămas în lucru după intervalul de observare, deci capacitatea combinată cu toate importurile finalizate nu a fost validată la niciun nivel măsurat.

Scrierile SQLite serializate, citirile concurente și consumul CPU al workerului sunt candidați pentru blocaj. Măsurătoarea comună nu izolează contribuția fiecăruia. Rezultatele verificabile sunt în [sumar](capacity/results.json) și în fișierele k6 pentru [5 VU](capacity/k6-5.json), [20 VU](capacity/k6-20.json) și [50 VU](capacity/k6-50.json).

## Verificare separată a reluării

După oprirea workerului din proba la 5 VU, am repornit procesul pe aceeași bază de test și pe aceleași fișiere încărcate, fără k6. La repornire, cele cinci importuri erau în APPLYING, cu checkpoint-uri între 71.001 și 73.001. Toate au devenit COMPLETED la încercarea a doua. Interogarea din SQLite a găsit exact 100.000 de note și 100.000 de numere de rând distincte pentru fiecare import. Această probă verifică reluarea fără duplicate. Timpii din această probă nu intră în rezultatele sub sarcină.

Detaliile înainte și după repornire sunt în [dovada reluării](capacity/recovery.json). Pentru reproducere, păstrează directorul indicat de k6Raw din data/capacity/results.json pentru proba de 5 VU. Pornește workerul cu DATABASE_PATH, UPLOAD_DIR și UPLOAD_TMP_DIR din acel director (catalog.sqlite, uploads și tmp) și un URL pentru simulatorul de test. Compară starea, apply_checkpoint și applied_rows din imports și numărul notelor grupate după import_id din grades înainte și după repornire.
