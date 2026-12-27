import { fileURLToPath } from 'node:url';
import { defineConfig } from '@playwright/test';

if (process.env.REGISTRY_QA_LOCAL !== '1') throw new Error('Start the disposable app with node qa/run.mjs');
export default defineConfig({
  testDir: '.', testMatch: '*.spec.mjs',
  workers: 1, retries: 0, timeout: 120_000,
  expect: { timeout: 15_000 },
  outputDir: '../qa-results/test-output',
  reporter: [['list'], ['json', { outputFile: fileURLToPath(new URL('../qa-results/playwright.json', import.meta.url)) }]],
  use: { browserName: 'chromium', actionTimeout: 18_000, navigationTimeout: 30_000, trace: 'retain-on-failure', screenshot: 'only-on-failure' },
});
