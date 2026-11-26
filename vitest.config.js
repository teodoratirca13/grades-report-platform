import { defineConfig } from 'vitest/config';

// Valori de test pentru configurație (C20): serverul refuză să pornească fără JWT_SECRET.
// TZ ne-UTC: CI-ul rulează în UTC, unde greșelile de fus orar (C4, C11) n-ar apărea.
const testEnv = {
  NODE_ENV: 'test',
  TZ: 'Europe/Bucharest',
  JWT_SECRET: 'test-secret-test-secret-test-secret-0123',
};

export default defineConfig({
  test: {
    projects: [
      {
        test: {
          name: 'shared',
          include: ['shared/**/*.test.js'],
          environment: 'node',
        },
      },
      {
        test: {
          name: 'server',
          include: ['server/test/**/*.test.js'],
          environment: 'node',
          env: testEnv,
        },
      },
      {
        test: {
          name: 'scripts',
          include: ['scripts/**/*.test.js'],
          environment: 'node',
          env: testEnv,
        },
      },
    ],
    coverage: {
      provider: 'v8',
      include: ['shared/**/*.js', 'server/src/**/*.js'],
      // Excluderile și motivele lor sunt în docs/testing.md → „Ce nu intră în coverage”.
      exclude: [
        '**/*.test.js',
        'server/src/db/migrations/**', // SQL DDL; constrângerile sunt testate în server/test/db
        'server/src/db/migrate.js', // CLI-ul Umzug; createMigrator e folosit de teste
        'server/src/index.js', // punctul de intrare al API-ului (pornește serverul)
        'server/src/worker/index.js', // punctul de intrare al workerului, rulat ca proces copil
      ],
      reporter: ['text', 'html'],
      thresholds: { statements: 70, branches: 60 },
    },
  },
});
