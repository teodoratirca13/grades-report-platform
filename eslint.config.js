// ESLint flat config, o singură configurație pentru tot monorepo-ul.
// Clientul (React) își va adăuga aici blocul lui când apare codul.
import js from '@eslint/js';
import globals from 'globals';
import prettier from 'eslint-config-prettier';

// Fișiere importate și de client (browser): fără API-uri Node (decizia D10).
const BROWSER_SAFE_FILES = ['shared/constants.js'];

export default [
  {
    ignores: ['**/node_modules/', '**/coverage/', 'client/dist/', 'data/', 'Documentatie/'],
  },
  js.configs.recommended,
  {
    files: ['**/*.js'],
    languageOptions: {
      ecmaVersion: 'latest',
      sourceType: 'module',
    },
    rules: {
      'no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }],
      eqeqeq: ['error', 'always'],
      'no-var': 'error',
      'prefer-const': 'error',
    },
  },
  {
    // Globalele Node DOAR în afara fișierelor pentru browser. În config-ul flat, `globals` din
    // blocuri diferite se combină, deci nu pot fi „scoase” ulterior cu `globals: {}`.
    files: ['**/*.js'],
    ignores: [...BROWSER_SAFE_FILES, 'client/api.js', 'load/catalog.js'],
    languageOptions: { globals: { ...globals.node } },
  },
  {
    files: BROWSER_SAFE_FILES,
    languageOptions: { globals: { ...globals.browser } },
    rules: {
      // `process`, `Buffer`, `require`, `__dirname`… nu sunt definite aici, deci no-undef le prinde.
      'no-undef': 'error',
      // Fișierele pentru browser sunt de sine stătătoare: niciun import, static sau dinamic.
      // Așa nu poate intra nici un modul Node, nici un pachet npm care merge doar în Node.
      'no-restricted-syntax': [
        'error',
        {
          selector: 'ImportDeclaration',
          message: 'Fișierul e importat și de client: fără importuri (decizia D10).',
        },
        {
          selector: 'ImportExpression',
          message: 'Fișierul e importat și de client: fără importuri dinamice.',
        },
      ],
      'no-restricted-properties': [
        'error',
        ...['process', 'Buffer', 'require', 'module'].map((property) => ({
          object: 'globalThis',
          property,
          message: 'API Node: fișierul e importat și de client.',
        })),
      ],
    },
  },
  {
    files: ['client/**/*.jsx', 'client/api.js'],
    languageOptions: {
      globals: { ...globals.browser },
      parserOptions: { ecmaFeatures: { jsx: true } },
    },
  },
  { files: ['load/catalog.js'], languageOptions: { globals: { __ENV: 'readonly' } } },
  prettier,
];
