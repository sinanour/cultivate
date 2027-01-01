import js from '@eslint/js'
import globals from 'globals'
import reactHooks from 'eslint-plugin-react-hooks'
import reactRefresh from 'eslint-plugin-react-refresh'
import tseslint from 'typescript-eslint'
import { defineConfig, globalIgnores } from 'eslint/config'

export default defineConfig([
  globalIgnores(['dist', 'coverage']),
  {
    files: ['**/*.{ts,tsx}'],
    ignores: ['**/contexts/**/*.{ts,tsx}', '**/components/common/RateLimitNotification.tsx'],
    extends: [
      js.configs.recommended,
      tseslint.configs.recommended,
      reactHooks.configs.flat.recommended,
      reactRefresh.configs.vite,
    ],
    languageOptions: {
      ecmaVersion: 2020,
      globals: globals.browser,
    },
    rules: {
      '@typescript-eslint/no-explicit-any': 'off',
      // Since eslint-plugin-react-hooks 7.1 these recognize much more code that was there before. Forms loading the
      // record they edit and maps and dashboards restoring their state work this way; restructure it with care.
      'react-hooks/set-state-in-effect': 'warn',
      'react-hooks/refs': 'warn',
    },
  },
  {
    // The router lists lazily loaded pages, and has no state for fast refresh to keep
    files: ['src/routes/index.tsx'],
    rules: {
      'react-refresh/only-export-components': 'off',
    },
  },
  {
    files: ['**/contexts/**/*.{ts,tsx}', '**/components/common/RateLimitNotification.tsx'],
    extends: [
      js.configs.recommended,
      tseslint.configs.recommended,
    ],
    languageOptions: {
      ecmaVersion: 2020,
      globals: globals.browser,
    },
    rules: {
      '@typescript-eslint/no-explicit-any': 'off',
    },
  },
  {
    // Badges must never wrap: use components/common/Badge, which keeps them on one line.
    files: ['**/*.{ts,tsx}'],
    ignores: ['src/components/common/Badge.tsx'],
    rules: {
      'no-restricted-imports': ['error', {
        paths: [
          {
            name: '@cloudscape-design/components/badge',
            message: 'Use Badge from components/common/Badge, which never wraps.',
          },
          {
            name: '@cloudscape-design/components',
            importNames: ['Badge'],
            message: 'Use Badge from components/common/Badge, which never wraps.',
          },
        ],
      }],
    },
  },
  {
    // Helper text goes below the control, so that controls side by side line up: FormField shows a description above it.
    files: ['**/*.tsx'],
    rules: {
      'no-restricted-syntax': ['error', {
        selector: 'JSXOpeningElement[name.name="FormField"] > JSXAttribute[name.name="description"]',
        message: 'Use constraintText, which is shown below the control and keeps controls side by side aligned.',
      }, {
        // Since React 19, Cloudscape lays a fragment out as one item, without space between its children
        selector: 'JSXElement[openingElement.name.name=/^(SpaceBetween|ColumnLayout|Grid|ControlGroup)$/] > JSXExpressionContainer > :matches(LogicalExpression, ConditionalExpression) > :matches(JSXFragment, JSXElement[openingElement.name.property.name="Fragment"])',
        message: 'Use an array of elements with keys, as the fragment would be laid out as one item.',
      }],
    },
  },
  {
    files: ['**/__tests__/**/*.{ts,tsx}', '**/*.test.{ts,tsx}'],
    rules: {
      '@typescript-eslint/no-explicit-any': 'off',
      '@typescript-eslint/no-unused-vars': 'off',
    },
  },
])
