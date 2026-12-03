import tsParser from '@typescript-eslint/parser';
import tsPlugin from '@typescript-eslint/eslint-plugin';

/**
 * gauge-core lint — mirrors the app's typescript-eslint settings, minus the
 * React rules (there is no React here by design), plus the import boundary
 * that keeps this package portable:
 *
 *   gauge-core must never import React, Tauri, or the app's stores. Data
 *   enters through injected interfaces (RealtimeAccess on PainterContext
 *   today; ChannelSource / DashboardStore once the host layer lands). The
 *   future standalone gauge app consumes this package verbatim — any app
 *   import that sneaks in becomes an extraction blocker.
 */
export default [
  {
    ignores: ['node_modules/**'],
  },
  {
    files: ['src/**/*.ts'],
    languageOptions: {
      parser: tsParser,
      parserOptions: {
        ecmaVersion: 'latest',
        sourceType: 'module',
      },
    },
    plugins: {
      '@typescript-eslint': tsPlugin,
    },
    rules: {
      ...tsPlugin.configs.recommended.rules,
      '@typescript-eslint/no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_', caughtErrors: 'none' },
      ],
      '@typescript-eslint/no-explicit-any': 'off',
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: ['react', 'react-dom', 'react-*', '@react-*'],
              message:
                'gauge-core is consumed by the future standalone gauge app — keep it React-free.',
            },
            {
              group: ['@tauri-apps/*', '@tauri-apps/api'],
              message:
                'gauge-core must not talk to Tauri — inject data through host interfaces instead.',
            },
            {
              group: ['zustand', '**/stores/**', '**/components/**'],
              message:
                'gauge-core must not reach into app code — inject data through host interfaces instead.',
            },
          ],
        },
      ],
    },
  },
];
