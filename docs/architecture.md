# Arhitectura catalogului de note

```mermaid
flowchart LR
    Client[Client React] -->|HTTP| API[API Express]
    API -->|job și stare| DB[(SQLite WAL)]
    API -->|fișier CSV| Files[(Directorul de upload)]
    Worker[Procesul worker] -->|revendicare, loturi, outbox| DB
    Worker -->|citire în streaming| Files
    Worker -->|POST cu Idempotency-Key| Simulator[Simulator notificări]
```

API-ul validează structura CSV la upload și salvează jobul în `QUEUED`. Workerul și API-ul rulează
ca procese separate, cu acces la aceeași bază SQLite și la același director de upload. Clientul
interoghează API-ul pentru starea importului și erorile pe rând.

Workerul revendică atomic joburi și prelungește rezervarea periodic. Validează fișierul în
streaming, apoi îl parcurge din nou pentru a insera notele. Contoarele și checkpoint-ul fiecărui
lot sunt salvate împreună cu erorile sau notele acelui lot. Trecerea într-o stare finală
înregistrează notificarea în aceeași tranzacție. Workerul livrează notificările separat prin HTTP.

SQLite permite mai mulți cititori, cu un singur scriitor la un moment dat. Tranzacțiile IMMEDIATE
sunt serializate în fiecare proces. Hărțile de catalog, cheile întâlnite la validare și liniile
invalide din aplicare ocupă memorie proporțională cu catalogul sau fișierul, în timp ce rândurile
sunt citite câte un lot.
