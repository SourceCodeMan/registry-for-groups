import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { cpSync, existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import postgres from 'postgres';

const app = 'http://127.0.0.1:4317';
const mail = 'http://127.0.0.1:4318';
const database = 'postgres://registry_qa:fixture_only@127.0.0.1:55432/registry_qa';
const copy = mkdtempSync(join(tmpdir(), 'registry-browser-'));
const childEnv = {
  PATH: process.env.PATH, HOME: copy, TMPDIR: copy, NODE_ENV: 'development',
  NEXT_TELEMETRY_DISABLED: '1', DATABASE_URL: database,
  BETTER_AUTH_URL: app, BETTER_AUTH_SECRET: 'registry-browser-fixture-only-not-a-real-key',
  NEXT_PUBLIC_APP_URL: app, RESEND_API_KEY: 'registry-qa-only',
};
const outbox = [];
const capture = createServer(async (req, res) => {
  res.setHeader('Content-Type', 'application/json');
  if (req.method === 'GET' && req.url === '/outbox') {
    res.end(JSON.stringify(outbox));
    return;
  }
  if (req.method !== 'POST' || req.url !== '/send' || req.headers.authorization !== 'Bearer registry-qa-only') {
    res.writeHead(404).end('{}');
    return;
  }
  try {
    let body = '';
    for await (const chunk of req) {
      body += chunk;
      if (body.length > 100_000) throw new Error('Oversize local test mail');
    }
    const parsed = JSON.parse(body);
    if (!/^[a-z0-9-]+@example\.test$/.test(parsed.to)) throw new Error('Registry fixture address required');
    const failed = parsed.subject === 'A gift you bought was removed from a wishlist' && parsed.text.includes('QA Delivery Failure');
    outbox.push({ ...parsed, key: req.headers['idempotency-key'] ?? null, accepted: !failed });
    res.writeHead(failed ? 503 : 200).end(JSON.stringify({ id: 'fixture-message' }));
  } catch {
    res.writeHead(400).end('{}');
  }
});
const db = postgres(database, { max: 1, connect_timeout: 4 });
let next;
function replaceExactly(path, old, value) {
  const file = join(copy, path);
  const raw = readFileSync(file, 'utf8');
  if (raw.split(old).length !== 2) throw new Error('Update the disposable adapter for ' + path);
  writeFileSync(file, raw.replace(old, value));
}
try {
  // A checked-in list + an isolated copy means active local dotenv files never load.
  for (const path of ['src', 'public', 'package.json', 'tsconfig.json', 'postcss.config.mjs', 'next.config.ts']) {
    if (existsSync(path)) cpSync(path, join(copy, path), { recursive: true });
  }
  symlinkSync(resolve('node_modules'), join(copy, 'node_modules'), 'junction');
  replaceExactly('src/app/layout.tsx', 'import { Geist, Geist_Mono, Fraunces } from "next/font/google";',
    'const localFont = ({ variable }: { variable: string }) => ({ variable });\nconst Geist = localFont, Geist_Mono = localFont, Fraunces = localFont;');
  // The JSX is unchanged; only font and mail provider transports differ.
  replaceExactly('src/lib/email.ts', 'https://api.resend.com/emails', mail + '/send');
  const [{ empty }] = await db`select not exists (
    select 1 from information_schema.tables
    where table_schema not in ('pg_catalog', 'information_schema')
  ) as empty`;
  if (!empty) throw new Error('Use a fresh disposable Registry QA database; refusing to touch existing data.');
  for (const name of readdirSync('drizzle').filter(name => /^\d+_.+\.sql$/.test(name)).sort()) {
    await db.unsafe(readFileSync(join('drizzle', name), 'utf8'));
  }
  await db.unsafe(readFileSync('drizzle/ops/gift_history.sql', 'utf8'));
  await db.end();
  await new Promise((ok, fail) => capture.once('error', fail).listen(4318, '127.0.0.1', ok));
  next = spawn(process.execPath, [resolve('node_modules/next/dist/bin/next'), 'dev', '--webpack', '-H', '127.0.0.1', '-p', '4317'],
    { cwd: copy, env: childEnv, stdio: 'inherit', detached: process.platform !== 'win32' });
  let ready = false;
  for (let retry = 0; retry < 60 && next.exitCode === null; retry++) {
    try {
      if ((await fetch(app + '/login', { signal: AbortSignal.timeout(3000) })).ok) { ready = true; break; }
    } catch {}
    await new Promise(resolve => setTimeout(resolve, 1000));
  }
  if (!ready) throw new Error('Disposable Registry app did not start');
  // Keep the loopback mail receiver responsive while Playwright uses the app.
  const tests = spawn(process.execPath, [resolve('node_modules/@playwright/test/cli.js'), 'test', '-c', 'qa/playwright.config.mjs'],
    { stdio: 'inherit', env: { ...process.env, REGISTRY_QA_LOCAL: '1' } });
  const exit = await new Promise((ok, fail) => {
    tests.once('error', fail);
    tests.once('exit', code => ok(code ?? 1));
  });
  if (exit !== 0) process.exitCode = exit;
} catch (error) {
  console.error(error);
  process.exitCode = 1;
} finally {
  await db.end({ timeout: 1 }).catch(() => {});
  if (next?.pid && next.exitCode === null) {
    try { process.kill(process.platform === 'win32' ? next.pid : -next.pid, 'SIGTERM'); } catch {}
    await Promise.race([
      new Promise(done => next.once('exit', done)),
      new Promise(done => setTimeout(done, 2000)),
    ]);
  }
  capture.closeAllConnections();
  capture.close();
  rmSync(copy, { recursive: true, force: true });
}
