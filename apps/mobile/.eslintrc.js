/**
 * Bug 14: ESLint config.
 *
 * Deliberately minimal but real: correctness rules only (unused code, hook rules,
 * unsafe patterns). No stylistic rules, and no blanket disables to make the run
 * pass — any rule disabled here has a reason in a comment.
 */
module.exports = {
  root: true,
  env: { es2022: true, node: true },
  parser: '@typescript-eslint/parser',
  parserOptions: {
    ecmaVersion: 2022,
    sourceType: 'module',
    ecmaFeatures: { jsx: true },
  },
  plugins: ['@typescript-eslint', 'react-hooks'],
  extends: ['eslint:recommended', 'plugin:@typescript-eslint/recommended', 'plugin:react-hooks/recommended'],
  settings: {
    react: { version: 'detect' },
  },
  ignorePatterns: ['node_modules/', '.expo/', 'dist/', 'assets/', 'tools/*.mjs', 'expo-env.d.ts'],
  overrides: [
    {
      // Build-time config files are CommonJS by definition.
      files: ['*.config.js', 'babel.config.js', 'metro.config.js'],
      rules: { '@typescript-eslint/no-require-imports': 'off' },
    },
  ],
  rules: {
    // TypeScript already enforces this; the core rule double-reports on types.
    'no-undef': 'off',
    'no-unused-vars': 'off',
    '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }],
    // `any` is allowed in narrow adapter code (test doubles, PostgREST payloads)
    // but must be visible in review.
    '@typescript-eslint/no-explicit-any': 'warn',
    'react-hooks/rules-of-hooks': 'error',
    'react-hooks/exhaustive-deps': 'warn',
    eqeqeq: ['error', 'smart'],
    'no-console': ['warn', { allow: ['warn', 'error'] }],
  },
};
