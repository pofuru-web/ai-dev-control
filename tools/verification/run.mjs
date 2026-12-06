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
// 検証失敗の集約。1 件でもあれば終了コードを 1 にする（「測れなかった」ことを成功として報告しないため）。
const failures = [];
const fail = (msg) => { failures.push(msg); console.error('FAIL:', msg); };
out.reproduce = `node tools/verification/run.mjs ${process.argv.slice(2).join(' ')}（合成データ・一時プロファイルのみ。環境変数 PW_CHROMIUM_PATH / BENCH_PROFILE_DIR を参照）`;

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
  if ((!only || only.includes('special')) && !args['skip-special']) {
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
      await cdp.send('Storage.overrideQuotaForOrigin', { origin, quotaSize: QUOTA });
      const quotaSeen = (await p1.evaluate(() => navigator.storage.estimate())).quota;
      const limitApplied = Math.abs(quotaSeen - QUOTA) < QUOTA * 0.1;
      const q = await p1.evaluate(() => window.bench.idbQuotaFill('quota-test'));
      await cdp.send('Storage.overrideQuotaForOrigin', { origin });
      await p1.evaluate(() => window.bench.deleteDb('quota-test'));
      sp.idbQuotaExceeded = { requestedQuotaBytes: QUOTA, quotaReportedAfterOverride: quotaSeen, limitApplied, ...q,
        verdict: !q.error ? 'quota not reached (no error)' : limitApplied ? (q.integrity ? 'atomicity OK under verified limit' : 'INTEGRITY BROKEN') : (q.integrity ? 'limit NOT verified; integrity held in this one case' : 'INTEGRITY BROKEN (limit not verified)') };
      if (q.error && !q.integrity) fail('quota: integrity broken after QuotaExceededError');
      if (!limitApplied) console.warn('WARN: quota override not reflected in estimate().quota; treat the quota result as unverified');
    } catch (e) { sp.idbQuotaExceeded = { measurable: false, reason: String(e.message).slice(0, 200) }; fail('quota test could not run: ' + String(e.message).slice(0, 100)); }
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
      const writing = pc.evaluate(([n, c]) => window.bench.idbBigWrite(n, c, 'crash'), [dbn, COUNT]).catch(() => 'closed');
      let signalOk = true;
      await pc.waitForFunction('window.__bigWriteStarted === true', undefined, { polling: 2, timeout: 120000 }).catch(() => { signalOk = false; });
      if (signalOk) await sleep(delays[i]);
      await pc.close({ runBeforeUnload: false }).catch(() => {});
      const finished = await writing;
      const pv = await newPage(ctx);
      const st = await pv.evaluate(([n, c]) => window.bench.idbBigState(n, c), [dbn, COUNT]);
      await pv.evaluate((n) => window.bench.deleteDb(n), dbn); await pv.close();
      const row = { closedMsAfterCommitStarted: delays[i], startSignalSeen: signalOk, tabFinishedBeforeClose: typeof finished === 'object', counts: st.counts, refsOk: st.refsOk, state: st.state };
      trials.push(row);
      if (!signalOk) fail(`crash trial ${i}: start signal not seen (trial invalid)`);
      if (st.state === 'PARTIAL') fail(`crash trial ${i}: PARTIAL state ${JSON.stringify(st.counts)}`);
    }
    const valid = trials.filter((x) => x.startSignalSeen);
    out.special.crashDuringTransaction = { documentsPerTransaction: COUNT, stores: 4, controls, trials, validTrials: valid.length, invalidTrials: trials.length - valid.length,
      partialStates: trials.filter((x) => x.state === 'PARTIAL').length, fullyCommitted: valid.filter((x) => x.state === 'full').length, nothingCommitted: valid.filter((x) => x.state === 'nothing').length,
      scope: 'タブ（レンダラー）を閉じる試験のみ。プロセスの強制終了・電源断・OS クラッシュへの耐性は証明しない。' };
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
out.failures = failures;
fs.writeFileSync(file, JSON.stringify(out, null, 2));
console.log('wrote', file);
if (failures.length) { console.error(`${failures.length} verification failure(s)`); process.exitCode = 1; }
