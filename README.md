# Catalog de note (Tema 4)

Monorepo cu npm workspaces: `shared/` (constante și parsarea CSV comune), `server/` (API, bază de
date, worker), `client/` (React + Vite), `mock-notifications/` (simulatorul serviciului extern).
Contractele tehnice ale echipei sunt sursa de adevăr pentru schemă, API și formatul CSV.

## Pornire

Cerințe: Node 26 (versiunea e fixată în `.nvmrc`; `npm` refuză alte versiuni).

```bash
nvm use                 # Node din .nvmrc
cp .env.example .env    # configurația locală (nu intră în Git)
npm install             # instalează toate workspace-urile
npm run migrate         # creează baza de date în data/catalog.sqlite
npm test                # testele (shared + server)
```

## Scripturi

| Comandă                   | Ce face                                        |
| ------------------------- | ---------------------------------------------- |
| `npm test`                | rulează toate testele o dată                   |
| `npm run test:watch`      | testele în mod watch                           |
| `npm run coverage`        | testele cu raport de coverage (prag 70% / 60%) |
| `npm run lint`            | ESLint pe tot repozitoriul                     |
| `npm run format`          | formatează codul cu Prettier                   |
| `npm run migrate`         | aplică migrările noi                           |
| `npm run migrate -- down` | anulează ultima migrare                        |

## Note pentru cod care scrie în baza de date

- Tranzacțiile de scriere sunt **IMMEDIATE** (`withImmediateTransaction` / `inWriteTransaction`
  din `server/src/db/transaction.js`).
- În SQL brut, momentele se trimit prin `toSqlDate(date)` (`server/src/db/sql-date.js`), niciodată
  ca `Date` direct în `replacements` și nici cu `datetime('now')`.
- Starea unui import se schimbă doar prin `server/src/services/import-state-service.js`.
