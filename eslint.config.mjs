// ESLint flat config (eslint 10 + typescript-eslint). Lints the TypeScript sources.
// Boundary rule: production code must never import test support from src/testing/ (technical-architecture 7.2).
import { defineConfig } from 'eslint/config';
import tseslint from 'typescript-eslint';

const TESTING_IMPORT_MESSAGE =
  'src/testing/ is test support only (technical-architecture 7.2); production code must not import it.';

export default defineConfig(
  { ignores: ['dist/**', 'coverage/**', 'node_modules/**', 'planning/**', 'proto/**', '.worktrees/**', '**/*.js', '**/*.mjs'] },
  {
    files: ['**/*.ts'],
    extends: [tseslint.configs.recommended],
    rules: {
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }],
    },
  },
  {
    files: ['src/**/*.ts'],
    ignores: ['src/**/*.test.ts', 'src/**/__tests__/**', 'src/testing/**'],
    rules: {
      'no-restricted-imports': [
        'error',
        { patterns: [{ group: ['**/testing', '**/testing/**'], message: TESTING_IMPORT_MESSAGE }] },
      ],
    },
  },
);
