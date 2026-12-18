import js from '@eslint/js';
import globals from 'globals';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  {
    ignores: ['node_modules/', 'dist/', 'coverage/', '**/*.config.js', '**/*.config.mjs'],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    languageOptions: {
      ecmaVersion: 2020,
      sourceType: 'module',
      globals: {
        ...globals.node,
        ...globals.es2015,
      },
    },
    rules: {
      '@typescript-eslint/no-explicit-any': 'warn',
      '@typescript-eslint/explicit-function-return-type': 'off',
      // Destructuring a field away to omit it from the rest, or naming a value _ to discard it, is intended
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_', ignoreRestSiblings: true }],
      'no-console': 'warn',
    },
  },
  {
    // Command-line scripts, the seed and the tests report to the terminal; the server logs through utils/logger
    files: ['scripts/**', 'prisma/**', 'src/__tests__/**'],
    rules: {
      'no-console': 'off',
    },
  },
);
