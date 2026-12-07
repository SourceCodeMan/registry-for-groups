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
if (!cases.length || new Set(cases.map(test => test.id)).size !== cases.length) {
  throw new Error('Browser report is empty or contains duplicate case IDs.');
}
const { GITHUB_SHA, GITHUB_RUN_ID, GITHUB_RUN_ATTEMPT } = process.env;
writeFileSync('qa-results/summary.json', JSON.stringify({
  schema: 1, commit: GITHUB_SHA ?? null, runId: GITHUB_RUN_ID ?? null, attempt: GITHUB_RUN_ATTEMPT ?? null,
  checkedAt: new Date().toISOString(), cases,
}, null, 2) + '\n');
if (report.errors?.length || cases.some(test => test.outcome !== 'expected')) process.exitCode = 1;
