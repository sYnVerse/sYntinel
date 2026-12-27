import { defineConfig } from 'oxlint';

export default defineConfig({
  plugins: ['eslint', 'typescript', 'oxc', 'unicorn', 'import', 'promise', 'vitest'],
  categories: {
    correctness: 'error',
    suspicious: 'warn',
  },
  options: {
    typeAware: true,
  },
  ignorePatterns: [
    'node_modules/**',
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
  ],
});
