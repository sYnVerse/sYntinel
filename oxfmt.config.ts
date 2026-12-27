import { defineConfig } from 'oxfmt';

export default defineConfig({
  useTabs: false,
  tabWidth: 2,
  printWidth: 100,
  semi: true,
  singleQuote: true,
  trailingComma: 'all',
  endOfLine: 'lf',
  ignorePatterns: [
    'dist/**',
    'build/**',
    '.angular/**',
    '.wrangler/**',
    '.react-router/**',
    'coverage/**',
    'playwright-report/**',
    'test-results/**',
    '**/worker-configuration.d.ts',
    'migrations/**',
    'graphify-out/**',
    'package-lock.json',
  ],
});
