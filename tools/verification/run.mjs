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
import { parseArgs } from 'node:util';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';

const here = path.dirname(fileURLToPath(import.meta.url));
const { values: args } = parseArgs({ options: {
  scenarios: { type: 'string' }, bodies: { type: 'string' }, only: { type: 'string' },
  out: { type: 'string' }, 'skip-special': { type: 'boolean' },
} });
const SCEN = { S: { projects: 3, docs: 100 }, M: { projects: 10, docs: 1000 }, L: { projects: 30, docs: 5000 } };
const wanted = (args.scenarios ?? 'S,M,L').split(',');
const only = args.only === undefined ? null : args.only.split(',');
const bodyArgs = (args.bodies ?? '2000,8000,24000').split(',');
if (wanted.some((name) => !Object.hasOwn(SCEN, name))) throw new Error('未知の規模');
if (only?.some((name) => !['sizes', 'special', 'crash'].includes(name))) throw new Error('未知の試験名');
if (bodyArgs.some((value) => !['2000', '8000', '24000'].includes(value))) throw new Error('未定義の本文サイズ');
const bodies = bodyArgs.map(Number);
const SKIP_LONG_L = 24000;
const out = { startedAt: new Date().toISOString(), node: process.version, args, scenarios: [], special: {} };
// 検証失敗の集約。1 件でもあれば終了コードを 1 にする（「測れなかった」ことを成功として報告しないため）。
const failures = [];
const unverified = [];
let executed = 0;
const fail = (msg) => { failures.push(msg); console.error('FAIL:', msg); };
out.reproduce = `node tools/verification/run.mjs ${process.argv.slice(2).join(' ')}（合成データ・一時プロファイルのみ。環境変数 PW_CHROMIUM_PATH / BENCH_PROFILE_DIR を参照）`;

const server = http.createServer((req, res) => {
  const f = req.url === '/' ? 'bench.html' : req.url.slice(1).split('?')[0];
  if (!['bench.html', 'page-lib.mjs'].includes(f)) { res.writeHead(404); res.end(); return; }
  const p = path.join(here, f);
  res.writeHead(200, { 'content-type': f.endsWith('.mjs') ? 'text/javascript' : 'text/html; charset=utf-8' });
  res.end(fs.readFileSync(p));
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const origin = `http://127.0.0.1:${server.address().port}`;
// 指定先は親ディレクトリとして使い、既存プロファイルを開かない。
const profileParent = process.env.BENCH_PROFILE_DIR || os.tmpdir();
fs.mkdirSync(profileParent, { recursive: true });
const profile = fs.mkdtempSync(path.join(profileParent, 'adc-bench-'));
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

let ctx;
try {
  ctx = await chromium.launchPersistentContext(profile, launch);
  { const p = await newPage(ctx); out.env = await p.evaluate(() => window.bench.env()); out.browser = ctx.browser()?.version?.() ?? null; await p.close(); }
  if (!only) for (const key of wanted) for (const bc of bodies) {
    if (key === 'L' && bc >= SKIP_LONG_L) { out.scenarios.push({ scenario: key, ...SCEN[key], bodyChars: bc, status: 'unverified', skipped: 'not measured (memory/time); theoretical estimate only' }); unverified.push(key + ' / ' + bc); continue; }
    const t0 = Date.now(); const r = await scenario(ctx, key, bc); r.wallSeconds = Math.round((Date.now() - t0) / 100) / 10; out.scenarios.push(r);
    executed++;
    const restored = [r.restoreSingleTxn, r.restoreChunked].every((x) => x?.refsOk && x?.valuesOk &&
      x.counts.docs === x.expected.docs && x.counts.revs === x.expected.revs);
    r.status = r.error || !restored || r.idb?.ops.docCount !== SCEN[key].docs ? 'failed' : 'passed';
    if (r.status === 'failed') fail(`scenario ${key}-${bc}: ${r.error ?? 'restored data mismatch'}`);
    console.log(`done ${key} x ${bc}: ${r.wallSeconds}s ${r.error ? 'ERROR ' + r.error : ''}`);
  }
  if ((!only || only.includes('special')) && !args['skip-special']) {
    executed++;
    const sp = out.special;
    const p1 = await newPage(ctx);
    sp.probe = await p1.evaluate(() => window.bench.lockProbe());
    sp.localStorageLimit = await p1.evaluate(() => window.bench.lsFillProbe());
    // IndexedDB の容量不足。「上限が実際に効いたか」と「原子性」を分けて判定する。
    // 根拠: CDP の overrideQuotaForOrigin は estimate().quota に反映されない場合があり（2A-2 の実測）、
    // その状態で QuotaExceededError が出ても原因（上限か実ディスクか）を断定できない。
    try {
      const cdp = await ctx.newCDPSession(p1);
      const QUOTA = 40 * 1024 * 1024;
      const quotaBefore = (await p1.evaluate(() => navigator.storage.estimate())).quota;
      await cdp.send('Storage.overrideQuotaForOrigin', { origin, quotaSize: QUOTA });
      const quotaSeen = (await p1.evaluate(() => navigator.storage.estimate())).quota;
      const limitApplied = Number.isFinite(quotaBefore) && Math.abs(quotaBefore - QUOTA) >= QUOTA * 0.1 && Math.abs(quotaSeen - QUOTA) < QUOTA * 0.1;
      const q = await p1.evaluate(() => window.bench.idbQuotaFill('quota-test'));
      await cdp.send('Storage.overrideQuotaForOrigin', { origin });
      await p1.evaluate(() => window.bench.deleteDb('quota-test'));
      const status = !q.integrity ? 'failed' :
        limitApplied && q.error?.name === 'QuotaExceededError' ? 'passed' : 'unverified';
      sp.idbQuotaExceeded = { requestedQuotaBytes: QUOTA, quotaBefore, quotaReportedAfterOverride: quotaSeen, limitApplied, ...q, status };
      if (status === 'failed') fail('quota: committed data did not match the expected state');
      if (status === 'unverified') unverified.push('quota: limit or QuotaExceededError not confirmed');
    } catch (e) {
      sp.idbQuotaExceeded = { status: 'failed', reason: String(e.message).slice(0, 200) };
      fail('quota test could not run: ' + String(e.message).slice(0, 100));
    }
    // concurrency: two tabs, same origin
    const pa = await newPage(ctx); const pb = await newPage(ctx); const N = 300;
    await pa.evaluate(() => window.bench.deleteDb('counter')); await pa.evaluate(() => window.bench.lsClear());
    await Promise.all([pa.evaluate((n) => window.bench.idbCounterWorker('counter', n), N), pb.evaluate((n) => window.bench.idbCounterWorker('counter', n), N)]);
    const idbTotal = await pa.evaluate(() => window.bench.idbCounterRead('counter'));
    await Promise.all([pa.evaluate((n) => window.bench.lsCounterWorker(n), N), pb.evaluate((n) => window.bench.lsCounterWorker(n), N)]);
    const lsTotal = await pa.evaluate(() => window.bench.lsCounterRead());
    sp.twoTabCounter = { incrementsPerTab: N, expected: 2 * N, indexedDbTransactionResult: idbTotal, localStorageReadModifyWriteResult: lsTotal, lostUpdatesIndexedDb: 2 * N - idbTotal, lostUpdatesLocalStorage: 2 * N - lsTotal };
    if (idbTotal !== 2 * N) fail('IndexedDB counter: updates lost');
    // Web Locks and BroadcastChannel across tabs
    try {
      const hold = pa.evaluate(() => window.bench.lockHold('adc-test', 400)).then(
        (result) => ({ result }), (error) => ({ error }),
      );
      await pa.waitForFunction('window.__lockAcquired === true');
      const waited = await pb.evaluate(() => window.bench.lockHold('adc-test', 10));
      const first = await hold;
      if (first.error) throw first.error;
      const ordered = waited.requestedAt < first.result.releasedAt && waited.acquiredAt >= first.result.releasedAt;
      sp.webLocks = { secondTabWaitedMs: waited.waitedMs, status: ordered ? 'passed' : 'failed' };
      if (!ordered) fail('Web Locks: overlapping requests did not demonstrate ordered acquisition');
    } catch (e) { fail('Web Locks: ' + String(e.message)); }
    try {
      await pb.evaluate(() => window.bench.bcListen('adc-bc'));
      const sentAt = await pa.evaluate(() => window.bench.bcSend('adc-bc', 20));
      await sleep(300);
      const got = await pb.evaluate(() => window.bench.bcRead());
      if (got.length !== 20 || got.some((row, index) => row.m.i !== index)) fail('BroadcastChannel: missing or unordered messages');
      const lat = got.map((g, i) => g.at - sentAt[i]).sort((a, b) => a - b);
      sp.broadcastChannel = { sent: 20, received: got.length, latencyMsMedian: Math.round(lat[Math.floor(lat.length / 2)] * 100) / 100, latencyMsMax: Math.round(lat[lat.length - 1] * 100) / 100 };
    } catch (e) { fail('BroadcastChannel: ' + String(e.message)); }
    await pa.close(); await pb.close(); await p1.close();
  }
  if (only?.includes('crash') || (!only && !args['skip-special'])) {
    executed++;
    // 4 ストアを 1 トランザクションで書き、コミット中にタブを閉じる。開始シグナル（__bigWriteStarted）を待てなかった
    // 試行は「無効」とし、成功としては数えない（2A-2 の初版は待機失敗を握りつぶしていた）。
    // 併せて、完走（commit）と明示 abort の対照を取り、判定器が「full」「nothing」を区別できることを確認する。
    const COUNT = 1200; const trials = []; const controls = {};
    const runControl = async (mode, dbn) => {
      const pc = await newPage(ctx);
      const r = await pc.evaluate(([n, c, m]) => window.bench.idbBigWrite(n, c, m), [dbn, COUNT, mode]);
      const st = await pc.evaluate(([n, c]) => window.bench.idbBigState(n, c), [dbn, COUNT]);
      await pc.evaluate((n) => window.bench.deleteDb(n), dbn); await pc.close();
      return { txOutcome: r.outcome, state: st.state, counts: st.counts };
    };
    controls.commit = await runControl('commit', 'ctl-commit');
    controls.abort = await runControl('abort', 'ctl-abort');
    if (controls.commit.txOutcome !== 'complete' || controls.commit.state !== 'full') fail('crash control(commit) did not produce full state');
    if (controls.abort.txOutcome !== 'abort' || controls.abort.state !== 'nothing') fail('crash control(abort) did not produce empty state');
    const delays = [0, 2, 5, 10, 20, 35, 55, 80, 120, 180, 260, 400, 700, 1100];
    for (let i = 0; i < delays.length; i++) {
      const dbn = 'crash-' + i; const pc = await newPage(ctx);
      const writing = pc.evaluate(([n, c]) => window.bench.idbBigWrite(n, c, 'crash'), [dbn, COUNT]).catch((e) => ({ error: String(e.message) }));
      let signalOk = true;
      await pc.waitForFunction('window.__bigWriteStarted === true', undefined, { polling: 2, timeout: 120000 }).catch(() => { signalOk = false; });
      if (signalOk) await sleep(delays[i]);
      const closeStarted = Date.now();
      let closeError = null;
      try { await pc.close({ runBeforeUnload: false }); } catch (e) { closeError = String(e.message); }
      const closed = !closeError && pc.isClosed();
      if (!closed) throw new Error(`crash trial ${i}: close did not complete: ${closeError ?? 'page still open'}`);
      const closeDurationMs = Date.now() - closeStarted;
      const finished = await writing;
      const pv = await newPage(ctx);
      const st = await pv.evaluate(([n, c]) => window.bench.idbBigState(n, c), [dbn, COUNT]);
      await pv.evaluate((n) => window.bench.deleteDb(n), dbn); await pv.close();
      const row = { closedMsAfterCommitStarted: delays[i], startSignalSeen: signalOk, closed, closeDurationMs, tabOutcome: finished.outcome ?? 'closed', counts: st.counts, refsOk: st.refsOk, valuesOk: st.valuesOk, state: st.state };
      trials.push(row);
      if (finished.error && !/Target page, context or browser has been closed/.test(finished.error)) fail(`crash trial ${i}: write threw`);
      if (!signalOk) fail(`crash trial ${i}: start signal not seen (trial invalid)`);
      if (st.state === 'PARTIAL') fail(`crash trial ${i}: PARTIAL state ${JSON.stringify(st.counts)}`);
    }
    const valid = trials.filter((x) => x.startSignalSeen);
    out.special.crashDuringTransaction = { documentsPerTransaction: COUNT, stores: 4, controls, trials, validTrials: valid.length, invalidTrials: trials.length - valid.length,
      partialStates: trials.filter((x) => x.state === 'PARTIAL').length, fullyCommitted: valid.filter((x) => x.state === 'full').length, nothingCommitted: valid.filter((x) => x.state === 'nothing').length,
      scope: 'タブ（レンダラー）を閉じる試験のみ。プロセスの強制終了・電源断・OS クラッシュへの耐性は証明しない。' };
  }
} catch (e) {
  fail(String(e.message));
} finally {
  try { await ctx?.close(); } catch (e) { fail(String(e.message)); }
}

// ---- on-disk size of IndexedDB, one fresh browser profile per scenario (replaces the unreliable estimate() delta)
function dirSize(p) { let n = 0; for (const e of fs.readdirSync(p, { withFileTypes: true })) { const f = path.join(p, e.name); n += e.isDirectory() ? dirSize(f) : fs.statSync(f).size; } return n; }
try {
  if (only?.includes('sizes')) {
    out.sizes = [];
    for (const key of wanted) for (const bc of bodies) {
      if (key === 'L' && bc >= SKIP_LONG_L) {
        unverified.push('sizes: ' + key + ' / ' + bc);
        continue;
      }
      executed++;
      const dir = fs.mkdtempSync(path.join(profile, 'size-'));
      const browser = await chromium.launchPersistentContext(dir, launch);
      let load;
      let estimateUsageBytes;
      try {
        const pg = await newPage(browser);
        const est0 = await pg.evaluate(() => navigator.storage.estimate());
        load = await pg.evaluate(async (params) => {
          const bench = window.bench;
          const db = await bench.openDb('size');
          try { return await bench.loadIdb(db, params); } finally { db.close(); }
        }, { ...SCEN[key], bodyChars: bc, seed: 1 });
        const est1 = await pg.evaluate(() => navigator.storage.estimate());
        estimateUsageBytes = est1.usage - est0.usage;
      } finally {
        await browser.close();
      }
      const idbRoot = path.join(dir, 'Default', 'IndexedDB');
      const disk = fs.existsSync(idbRoot) ? dirSize(idbRoot) : 0;
      const status = disk > 0 && load.docs === SCEN[key].docs ? 'passed' : 'failed';
      if (status === 'failed') fail(`sizes ${key}-${bc}: incomplete data or missing disk accounting`);
      out.sizes.push({ scenario: key, ...SCEN[key], bodyChars: bc, docs: load.docs, revisions: load.revs,
        bodyCharsTotal: load.bodyChars, estimateUsageBytes, onDiskIndexedDbBytes: disk, status });
    }
  }
} catch (e) {
  fail(String(e.message));
} finally {
  server.close();
  fs.rmSync(profile, { recursive: true, force: true });
}
if (!executed) fail('no tests executed');
out.status = failures.length ? 'failed' : unverified.length ? 'unverified' : 'passed';
out.executed = executed;
out.unverified = unverified;
out.finishedAt = new Date().toISOString();
const file = path.resolve(here, String(args.out || `results/run-${out.startedAt.slice(0, 10)}.json`));
fs.mkdirSync(path.dirname(file), { recursive: true });
out.failures = failures;
fs.writeFileSync(file, JSON.stringify(out, null, 2));
console.log('wrote', file);
if (failures.length) { console.error(`${failures.length} verification failure(s)`); process.exitCode = 1; }
else if (unverified.length) process.exitCode = 2;
