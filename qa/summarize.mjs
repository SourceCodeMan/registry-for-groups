import { readFileSync, writeFileSync } from 'node:fs';

const report = JSON.parse(readFileSync('qa-results/playwright.json', 'utf8'));
const cases = [];
function collect(suite) {
  for (const spec of suite.specs ?? []) {
    const id = /^RG-[A-Z]+-\d{3}(?=\s)/.exec(spec.title)?.[0];
    if (!id || spec.tests.length !== 1) throw new Error('Every browser case must have one unique RG identifier and project.');
    cases.push({ id, title: spec.title, outcome: spec.tests[0].status });
  }
  for (const next of suite.suites ?? []) collect(next);
}
for (const suite of report.suites) collect(suite);
// Keep this manifest in sync with the main-run archive gate.
const requiredIds = ["RG-ACCOUNT-001","RG-GIFT-001","RG-INVITE-001","RG-GROUP-001"];
const seen = new Set(cases.map(test => test.id));
const missingIds = requiredIds.filter(id => !seen.has(id));
const unexpectedIds = [...seen].filter(id => !requiredIds.includes(id));
const hasDuplicates = seen.size !== cases.length;
const verified = !missingIds.length && !unexpectedIds.length && !hasDuplicates &&
  !report.errors?.length && cases.every(test => test.outcome === 'expected');
const { GITHUB_SHA, GITHUB_RUN_ID, GITHUB_RUN_ATTEMPT } = process.env;
writeFileSync('qa-results/summary.json', JSON.stringify({
  schema: 1, commit: GITHUB_SHA ?? null, runId: GITHUB_RUN_ID ?? null, attempt: GITHUB_RUN_ATTEMPT ?? null,
  checkedAt: new Date().toISOString(), cases, missingIds, unexpectedIds, verified,
}, null, 2) + '\n');
if (!verified) {
  console.error('Incomplete or failed browser evidence', { missingIds, unexpectedIds, hasDuplicates });
  process.exitCode = 1;
}
