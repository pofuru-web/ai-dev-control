/* global window, navigator */
// Orchestrator for the Phase 2A-2 storage verification (synthetic data only).
// Usage: node tools/verification/run.mjs [--scenarios S,M,L] [--bodies 2000,8000,24000] [--out results/x.json] [--skip-special]
// Env:   PW_CHROMIUM_PATH (optional chromium binary), BENCH_PROFILE_DIR (throw-away browser profile dir)
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import console from 'node:console';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';

const here = path.dirname(fileURLToPath(import.meta.url));
const args = Object.fromEntries(process.argv.slice(2).reduce((a, x, i, all) => (x.startsWith('--') ? [...a, [x.slice(2), all[i + 1] && !all[i + 1].startsWith('--') ? all[i + 1] : true]] : a), []));
const SCEN = { S: { projects: 3, docs: 100 }, M: { projects: 10, docs: 1000 }, L: { projects: 30, docs: 5000 } };
const wanted = String(args.scenarios || 'S,M,L').split(',');
const only = args.only ? String(args.only).split(',') : null; // e.g. --only sizes,crash
const bodies = String(args.bodies || '2000,8000,24000').split(',').map(Number);
const SKIP_LONG_L = 24000; // L x 24000 chars is ~360M chars of body text: not measured here (theoretical estimate only)
const out = { startedAt: new Date().toISOString(), node: process.version, args, scenarios: [], special: {} };

const server = http.createServer((req, res) => {
  const f = req.url === '/' ? 'bench.html' : req.url.slice(1).split('?')[0];
  const p = path.join(here, f);
  if (!p.startsWith(here) || !fs.existsSync(p)) { res.writeHead(404); res.end(); return; }
  res.writeHead(200, { 'content-type': f.endsWith('.mjs') ? 'text/javascript' : 'text/html; charset=utf-8' });
  res.end(fs.readFileSync(p));
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const origin = `http://127.0.0.1:${server.address().port}`;
const profile = process.env.BENCH_PROFILE_DIR || fs.mkdtempSync(path.join(os.tmpdir(), 'adc-bench-'));
const launch = { headless: true, args: ['--no-sandbox'], executablePath: process.env.PW_CHROMIUM_PATH || undefined };

async function newPage(ctx) { const p = await ctx.newPage(); await p.goto(origin + '/'); await p.waitForFunction('window.__benchReady === true'); return p; }
const round = (o) => JSON.parse(JSON.stringify(o, (k, v) => (typeof v === 'number' && !Number.isInteger(v) ? Math.round(v * 100) / 100 : v)));

async function scenario(ctx, key, bodyChars) {
  const params = { ...SCEN[key], bodyChars, seed: 1 };
  const name = `${key}-${bodyChars}`;
  const page = await newPage(ctx);
  const r = { scenario: key, ...SCEN[key], bodyChars };
  try {
    r.idb = await page.evaluate(async ([name, params]) => {
      const b = window.bench; await b.deleteDb(name); const db = await b.openDb(name);
      const load = await b.loadIdb(db, params);
      delete load.sample;
      const ops = await b.opsIdb(db);
      return { load, ops };
    }, [name, params]);
    r.backup = await page.evaluate(async (name) => { const b = window.bench; const db = await b.openDb(name); const x = await b.backup(db); db.close(); return x; }, name);
    r.restoreSingleTxn = await page.evaluate(async (name) => { const b = window.bench; const db = await b.openDb(name); const x = await b.restore(db, 'single'); db.close(); return x; }, name);
    r.restoreChunked = await page.evaluate(async (name) => { const b = window.bench; const db = await b.openDb(name); const x = await b.restore(db, 'chunked'); db.close(); window.__backup = null; return x; }, name);
    r.sha256 = await page.evaluate(async (name) => { const b = window.bench; const db = await b.openDb(name); const x = await b.shaBench(db); db.close(); return x; }, name);
    if (key !== 'L') {
      r.embeddedLayout = await page.evaluate(async ([name, params]) => {
        const b = window.bench; const n2 = name + '-emb'; await b.deleteDb(n2); const db = await b.openDb(n2);
        const load = await b.loadIdb(db, params, { embedded: true }); delete load.sample; const ops = await b.opsEmbedded(db); db.close(); await b.deleteDb(n2); return { writeMs: load.writeMs, ...ops };
      }, [name, params]);
    }
    r.localStorage = await page.evaluate((params) => { const b = window.bench; const load = b.lsLoad(params); const ops = load.failed ? null : b.lsOps(); b.lsClear(); return { load, ops }; }, params);
    await page.evaluate(async (name) => { await window.bench.deleteDb(name); }, name);
  } catch (e) { r.error = String(e.message || e).slice(0, 300); }
  await page.close();
  return round(r);
}

const ctx = await chromium.launchPersistentContext(profile, launch);
try {
  { const p = await newPage(ctx); out.env = await p.evaluate(() => window.bench.env()); out.browser = ctx.browser()?.version?.() ?? null; await p.close(); }
  if (!only) for (const key of wanted) for (const bc of bodies) {
    if (key === 'L' && bc >= SKIP_LONG_L) { out.scenarios.push({ scenario: key, ...SCEN[key], bodyChars: bc, skipped: 'not measured (memory/time); theoretical estimate only' }); continue; }
    const t0 = Date.now(); const r = await scenario(ctx, key, bc); r.wallSeconds = Math.round((Date.now() - t0) / 100) / 10; out.scenarios.push(r);
    console.log(`done ${key} x ${bc}: ${r.wallSeconds}s ${r.error ? 'ERROR ' + r.error : ''}`);
  }
  if (!only && !args['skip-special']) {
    const sp = out.special;
    const p1 = await newPage(ctx);
    sp.probe = await p1.evaluate(() => window.bench.lockProbe());
    sp.localStorageLimit = await p1.evaluate(() => window.bench.lsFillProbe());
    // IndexedDB quota exhaustion with a forced 40 MiB origin quota (CDP override; Chromium only)
    try {
      const cdp = await ctx.newCDPSession(p1);
      await cdp.send('Storage.overrideQuotaForOrigin', { origin, quotaSize: 40 * 1024 * 1024 });
      sp.idbQuotaExceeded = await p1.evaluate(() => window.bench.idbQuotaFill('quota-test'));
      await cdp.send('Storage.overrideQuotaForOrigin', { origin });
      await p1.evaluate(() => window.bench.deleteDb('quota-test'));
    } catch (e) { sp.idbQuotaExceeded = { measurable: false, reason: String(e.message).slice(0, 200) }; }
    // concurrency: two tabs, same origin
    const pa = await newPage(ctx); const pb = await newPage(ctx); const N = 300;
    await pa.evaluate(() => window.bench.deleteDb('counter')); await pa.evaluate(() => window.bench.lsClear());
    await Promise.all([pa.evaluate((n) => window.bench.idbCounterWorker('counter', n), N), pb.evaluate((n) => window.bench.idbCounterWorker('counter', n), N)]);
    const idbTotal = await pa.evaluate(() => window.bench.idbCounterRead('counter'));
    await Promise.all([pa.evaluate((n) => window.bench.lsCounterWorker(n), N), pb.evaluate((n) => window.bench.lsCounterWorker(n), N)]);
    const lsTotal = await pa.evaluate(() => window.bench.lsCounterRead());
    sp.twoTabCounter = { incrementsPerTab: N, expected: 2 * N, indexedDbTransactionResult: idbTotal, localStorageReadModifyWriteResult: lsTotal, lostUpdatesIndexedDb: 2 * N - idbTotal, lostUpdatesLocalStorage: 2 * N - lsTotal };
    // Web Locks and BroadcastChannel across tabs
    try {
      const hold = pa.evaluate(() => window.bench.lockHold('adc-test', 400));
      await sleep(80);
      const waited = await pb.evaluate(() => window.bench.lockHold('adc-test', 10));
      await hold; sp.webLocks = { secondTabWaitedMs: waited.waitedMs, note: 'second tab waits until the first releases (about 400 ms hold)' };
    } catch (e) { sp.webLocks = { measurable: false, reason: String(e.message).slice(0, 200) }; }
    try {
      await pb.evaluate(() => window.bench.bcListen('adc-bc'));
      const sentAt = await pa.evaluate(() => window.bench.bcSend('adc-bc', 20));
      await sleep(300);
      const got = await pb.evaluate(() => window.bench.bcRead());
      const lat = got.map((g, i) => g.at - sentAt[i]).sort((a, b) => a - b);
      sp.broadcastChannel = { sent: 20, received: got.length, latencyMsMedian: Math.round(lat[Math.floor(lat.length / 2)] * 100) / 100, latencyMsMax: Math.round(lat[lat.length - 1] * 100) / 100 };
    } catch (e) { sp.broadcastChannel = { measurable: false, reason: String(e.message).slice(0, 200) }; }
    await pa.close(); await pb.close(); await p1.close();
  }
  if (only?.includes('crash') || (!only && !args['skip-special'])) {
    // crash during one large transaction: the tab is closed at several delays AFTER the JS thread has handed the
    // transaction to the browser (window.__bigWriteStarted), i.e. while the commit is in flight. State must be all-or-nothing.
    const trials = []; const COUNT = 1200;
    const delays = [0, 2, 5, 10, 20, 35, 55, 80, 120, 180, 260, 400, 700, 1100];
    for (let i = 0; i < delays.length; i++) {
      const dbn = 'crash-' + i; const pc = await newPage(ctx);
      const started = pc.evaluate(([n, c]) => window.bench.idbBigWrite(n, c), [dbn, COUNT]).catch(() => 'closed');
      await pc.waitForFunction('window.__bigWriteStarted === true', undefined, { polling: 2, timeout: 120000 }).catch(() => {});
      await sleep(delays[i]);
      await pc.close({ runBeforeUnload: false }).catch(() => {});
      await started;
      const pv = await newPage(ctx);
      const st = await pv.evaluate((n) => window.bench.idbCountState(n), dbn);
      trials.push({ closedMsAfterCommitStarted: delays[i], docs: st.docs, revs: st.revs, state: st.docs === 0 && st.revs === 0 ? 'nothing committed' : st.docs === COUNT ? 'fully committed' : 'PARTIAL' });
      await pv.evaluate((n) => window.bench.deleteDb(n), dbn); await pv.close();
    }
    out.special.crashDuringTransaction = { documentsPerTransaction: COUNT, trials, partialStates: trials.filter((x) => x.state === 'PARTIAL').length, fullyCommitted: trials.filter((x) => x.state === 'fully committed').length, nothingCommitted: trials.filter((x) => x.state === 'nothing committed').length };
  }
} finally {
  await ctx.close(); server.close();
}

// ---- on-disk size of IndexedDB, one fresh browser profile per scenario (replaces the unreliable estimate() delta)
function dirSize(p) { let n = 0; for (const e of fs.readdirSync(p, { withFileTypes: true })) { const f = path.join(p, e.name); n += e.isDirectory() ? dirSize(f) : fs.statSync(f).size; } return n; }
if (only?.includes('sizes')) {
  out.sizes = [];
  for (const key of wanted) for (const bc of bodies) {
    if (key === 'L' && bc >= SKIP_LONG_L) continue;
    const dir = path.join(profile, `size-${key}-${bc}`); fs.rmSync(dir, { recursive: true, force: true });
    const c2 = await chromium.launchPersistentContext(dir, launch);
    const srv = http.createServer((req, res) => { const f = req.url === '/' ? 'bench.html' : req.url.slice(1).split('?')[0]; const p = path.join(here, f); if (!p.startsWith(here) || !fs.existsSync(p)) { res.writeHead(404); res.end(); return; } res.writeHead(200, { 'content-type': f.endsWith('.mjs') ? 'text/javascript' : 'text/html; charset=utf-8' }); res.end(fs.readFileSync(p)); });
    await new Promise((r) => srv.listen(0, '127.0.0.1', r)); const o2 = `http://127.0.0.1:${srv.address().port}`;
    const pg = await c2.newPage(); await pg.goto(o2 + '/'); await pg.waitForFunction('window.__benchReady === true');
    const est0 = await pg.evaluate(() => navigator.storage.estimate());
    const load = await pg.evaluate(async (params) => { const b = window.bench; const db = await b.openDb('size'); const l = await b.loadIdb(db, params); db.close(); delete l.sample; return l; }, { ...SCEN[key], bodyChars: bc, seed: 1 });
    await sleep(2500);
    const est1 = await pg.evaluate(() => navigator.storage.estimate());
    await c2.close(); srv.close(); await sleep(500);
    let disk = 0; const idbRoot = path.join(dir, 'Default', 'IndexedDB'); if (fs.existsSync(idbRoot)) disk = dirSize(idbRoot);
    const row = { scenario: key, ...SCEN[key], bodyChars: bc, docs: load.docs, revisions: load.revs, bodyCharsTotal: load.bodyChars, estimateUsageBytes: est1.usage - est0.usage, onDiskIndexedDbBytes: disk };
    out.sizes.push(row); console.log('size', JSON.stringify(row));
    fs.rmSync(dir, { recursive: true, force: true });
  }
}
out.finishedAt = new Date().toISOString();
const file = path.resolve(here, String(args.out || `results/run-${out.startedAt.slice(0, 10)}.json`));
fs.mkdirSync(path.dirname(file), { recursive: true });
fs.writeFileSync(file, JSON.stringify(out, null, 2));
console.log('wrote', file);
