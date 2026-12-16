#!/usr/bin/env node
// Phase 2B-0 試作の検証ランナー（Playwright / Chromium）。合成データ・一時プロファイルのみ。
// 各試験の結果は pass / fail / unverified / not_run のいずれか。予期しない例外は fail（unverified に隠さない）。
// unverified は「その試験が必要とする条件（例: 容量制限の適用）を再現できなかった」場合に限り、試験自身が明示して返す。
// 終了コード: fail が 1 件でもあれば 1、unverified/not_run のみなら 0 だが結果 JSON に必ず残る。
import { evaluateGate, formatGate, formatHGate, formatIGate, formatJGate, H_GATE, I_GATE, J_GATE, missingRequired } from './gate.mjs';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import os from 'node:os';
import { createRequire } from 'node:module';
import crypto from 'node:crypto';
import { execSync } from 'node:child_process';
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');

const ROOT = path.resolve(fileURLToPath(new URL('../../../', import.meta.url)));
const OUT = path.join(ROOT, 'tools/prototype/phase-2b0/results');
const MIME = { '.html': 'text/html', '.mjs': 'text/javascript', '.js': 'text/javascript', '.json': 'application/json', '.css': 'text/css' };
const only = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const PB = Number(process.env.ADC_PORT_BASE ?? 4801); // 子プロセスの自己試験は別のポートを使う
const outName = (process.argv.find((a) => a.startsWith('--out=')) ?? '--out=chromium-2b0e.json').slice(6); // 前工程の chromium.json は保持し、今回の結果は別ファイルに書く

export class Unverified extends Error {}
export const assert = (c, m) => { if (!c) throw new Error('assertion failed: ' + m); };
export const eq = (a, b, m) => { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${m}: expected ${JSON.stringify(b)} got ${JSON.stringify(a)}`); };

/** 旧版（v0.1）の実コードのパーサ（src/lib の backup/validate/migrations）を、読み取り専用で一時ディレクトリへ変換して検証用 oracle にする。
 *  製品 src は変更も複製コミットもしない（変換結果は OS の一時領域にのみ置く）。メモリ上の検証専用で、旧版の保存領域には何も書かない。 */
function buildLegacyOracle() {
  const ts = require('typescript'); const out = fs.mkdtempSync(path.join(os.tmpdir(), 'adc-legacy-'));
  for (const rel of ['types/index', 'lib/validate', 'lib/migrations', 'lib/backup']) {
    const src = fs.readFileSync(path.join(ROOT, 'src', rel + '.ts'), 'utf8');
    let js = ts.transpileModule(src, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
    js = js.replace(/from '(\.[^']*)'/g, (_m, p1) => `from '${p1 === '../types' ? '../types/index.js' : p1.endsWith('.js') ? p1 : p1 + '.js'}'`);
    fs.mkdirSync(path.dirname(path.join(out, rel)), { recursive: true }); fs.writeFileSync(path.join(out, rel + '.js'), js);
  }
  return out;
}
let legacyDir = null;
function serve(dir, port, headers = {}) {
  const s = http.createServer((q, r) => {
    const u = decodeURIComponent(new URL(q.url, 'http://x').pathname); const base = u.startsWith('/__legacy/') && legacyDir ? legacyDir : dir;
    const f = path.join(base, u.startsWith('/__legacy/') ? u.slice('/__legacy'.length) : u === '/' ? 'index.html' : u);
    if (!f.startsWith(base) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { r.writeHead(404); r.end('nf'); return; }
    r.writeHead(200, { 'content-type': MIME[path.extname(f)] ?? 'application/octet-stream', 'cache-control': 'no-store', ...headers }); fs.createReadStream(f).pipe(r);
  });
  return new Promise((res) => s.listen(port, '127.0.0.1', () => res(s)));
}

/** Phase 2B-0C で実行しない試験（理由つき）。結果は not_run として残し、成功に数えない。前工程の結果は chromium.json に保持。 */
const NA = (why) => ({ status: 'not_applicable', why });
const DEFERRED = {
  V1: NA('方式 C への限定により対象外（M2 は保留。M2 の印を旧版領域に置く試験は実施しない）'), V2: NA('M2 保留（方式 C 限定）'), V4: NA('M2 保留（方式 C 限定）'), F2: NA('M2 保留（方式 C 限定）'),
  C1: NA('tmpfs の mount は特権操作（禁止事項）のため不使用。GT3 系の CDP クォータ上書きで置換'),
  G2: NA('前工程 G2 は互換ファイルを旧版の保存領域へ実適用しており、R-b 実適用禁止の範囲外。GT2 系のメモリ上検証へ置換'),
};
const tests = [];
export const test = (id, items, title, fn) => tests.push({ id, items, title, fn });
let legacyErr = null;
const results = [];
const waits = [];

async function main() {
  for (const f of ['./tests-browser.mjs', './tests-gates.mjs', './tests-2b0d.mjs', './tests-2b0e.mjs', './tests-2b0f.mjs', './tests-2b0g.mjs', './tests-2b0h.mjs', './tests-2b0i.mjs', './tests-2b0j.mjs', './tests-2b0k.mjs', './tests-2b0l.mjs', './tests-2b0m.mjs', './tests-2b0n.mjs', './tests-pbt.mjs']) await import(f).then((m) => m.register({ test, assert, eq, Unverified }));
  // 不明な試験名・0 件実行は失敗（黙って成功にしない）
  const unknown = only.filter((o) => !tests.some((t) => t.id.startsWith(o)));
  if (unknown.length) { console.error('unknown test id/prefix:', unknown.join(',')); process.exit(3); }
  if (!tests.length) { console.error('no tests registered'); process.exit(3); }
  if (process.env.ADC_INJECT_DUP_ID) test(process.env.ADC_INJECT_DUP_ID, [], 'injected duplicate (runner self-test)', async () => {}); // 重複 ID 検出の自己試験用
  // 試験 ID の重複は拒否する（後勝ちで結果が隠れるのを防ぐ。DR2-L01）
  const ids = tests.map((t) => t.id); const dups = [...new Set(ids.filter((x, i) => ids.indexOf(x) !== i))];
  if (dups.length) { console.error('duplicate test id:', dups.join(',')); process.exit(3); }
  // 採用 Gate の必須条件が参照する試験 ID は、すべて登録されていなければならない
  const missingReq = [...missingRequired(ids), ...[...new Set([...H_GATE, ...I_GATE, ...J_GATE].flatMap((x) => x[2]))].filter((i) => !ids.includes(i))]; if (missingReq.length) { console.error('gate requires unregistered test id:', missingReq.join(',')); process.exit(3); }
  // 選択した試験がすべて保留（実行されない）なら、サーバ起動前に失敗させる
  if (only.length && tests.filter((t) => only.some((o) => t.id.startsWith(o))).every((t) => DEFERRED[t.id])) { console.error('0 tests executed (all selected tests are deferred)'); process.exit(3); }
  try { if (process.env.ADC_FORCE_NO_LEGACY) throw new Error('forced (test)'); legacyDir = buildLegacyOracle(); } catch (e) { legacyErr = e.message; console.error('legacy oracle unavailable:', e.message); }
  const servers = [await serve(ROOT, PB), await serve(ROOT, PB + 1)];
  const distDir = path.join(ROOT, 'dist');
  if (fs.existsSync(distDir)) servers.push(await serve(distDir, PB + 2));
  const A = `http://127.0.0.1:${PB}`, B = `http://localhost:${PB + 1}`, V1 = `http://127.0.0.1:${PB + 2}`;
  const exe = process.env.PW_CHROMIUM_PATH ?? '/opt/pw-browsers/chromium';
  const browser = await chromium.launch({ executablePath: fs.existsSync(exe) ? exe : undefined, args: ['--no-sandbox'] });
  const ctxs = [];
  const env = {
    A, B, V1, browser, chromium, exe: fs.existsSync(exe) ? exe : undefined, hasV1: fs.existsSync(distDir), pageUrl: (o) => o + '/tools/prototype/phase-2b0/page/index.html',
    async ctx() { const c = await browser.newContext(); ctxs.push(c); return c; }, // 毎回新しい一時コンテキスト（既存プロファイルは使わない）
    async page(c, origin = A) { const p = await c.newPage(); p.on('pageerror', (e) => (p.errs ??= []).push(String(e))); await p.goto(origin + '/tools/prototype/phase-2b0/page/index.html'); await p.waitForFunction(() => window.proto?.ready); return p; },
    get waits() { return waits; },
    /** 旧版パーサ（互換性試験の依存）が無い場合は、製品挙動の不合格ではなく『依存不足による未検証』として扱う（DR2-L01）。 */
    requireLegacy() { if (!legacyDir) throw new Unverified('依存不足（製品挙動の不合格ではない）: 旧版パーサを構築できない — ' + legacyErr); },
    uniq: () => 'db_' + Math.random().toString(36).slice(2, 10),
    /** 待機は予定（planned）と実測（measured）を区別して記録する。固定待機は「条件待ちの代用」であり、完了の根拠にしない。 */
    async wait(page, ms, why = '') { const t0 = Date.now(); await page.waitForTimeout(ms); waits.push({ why, plannedMs: ms, measuredMs: Date.now() - t0 }); },
  };
  globalThis.__adcWait = env.wait;
  for (const t of tests) {
    if (only.length && !only.some((o) => t.id.startsWith(o))) { results.push({ id: t.id, items: t.items, title: t.title, status: 'not_run', detail: 'filtered' }); continue; }
    if (DEFERRED[t.id]) { results.push({ id: t.id, items: t.items, title: t.title, status: DEFERRED[t.id].status, detail: DEFERRED[t.id].why }); console.log(`${DEFERRED[t.id].status.toUpperCase().padEnd(10)} ${t.id} (${DEFERRED[t.id].why})`); continue; }
    const t0 = Date.now(); let status = 'pass', detail;
    try { detail = (await t.fn(env)) ?? null; } catch (e) { status = e instanceof Unverified ? 'unverified' : 'fail'; detail = e.message + (status === 'fail' ? '\n' + (e.stack ?? '').split('\n').slice(1, 3).join('\n') : ''); }
    results.push({ id: t.id, items: t.items, title: t.title, status, detail, ms: Date.now() - t0 });
    console.log(`${status.toUpperCase().padEnd(10)} ${t.id} ${t.title}${status !== 'pass' ? '\n    ' + String(detail).slice(0, 400) : ''}`);
  }
  for (const c of ctxs) await c.close().catch(() => {}); await browser.close(); servers.forEach((s) => s.close()); if (legacyDir) fs.rmSync(legacyDir, { recursive: true, force: true });
  if (process.env.ADC_PBT_SEEDS && !only.length) { console.error('全件の測定では ADC_PBT_SEEDS を指定できない（Gate の追加シードが省かれる）。個別の再現は試験 ID を指定して実行すること'); process.exit(2); }
  const sum = Object.fromEntries(['pass', 'fail', 'unverified', 'not_run', 'not_applicable'].map((k) => [k, results.filter((r) => r.status === k).length]));
  fs.mkdirSync(OUT, { recursive: true });
  const file = path.join(OUT, only.length ? 'partial.json' : outName);
  if (!results.some((r) => r.status !== 'not_run' && r.status !== 'not_applicable')) { console.error('0 tests executed'); process.exit(3); }
  // 測定対象のソースの識別（結果ファイルの追加でコミット SHA が変わっても、測定したソースとの対応を確認できる）: results/ を除く試作ディレクトリの全ファイルのダイジェスト
  const srcFiles = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.name === 'results' ? [] : e.isDirectory() ? srcFiles(path.join(d, e.name)) : [path.join(d, e.name)])).sort();
  const hsh = crypto.createHash('sha256'); const protoDir = path.join(ROOT, 'tools/prototype/phase-2b0'); for (const f of srcFiles(protoDir)) { hsh.update(path.relative(protoDir, f)); hsh.update(fs.readFileSync(f)); }
  const git = (c) => { try { return execSync('git ' + c, { cwd: ROOT, encoding: 'utf8' }).trim(); } catch { return null; } };
  const source = { head: git('rev-parse HEAD'), prototypeSourceSha256: hsh.digest('hex'), uncommittedInPrototype: (git('status --porcelain -- tools/prototype/phase-2b0 ":!tools/prototype/phase-2b0/results"') ?? '').split('\n').filter(Boolean).length, node: process.version, pbtSeedsEnv: process.env.ADC_PBT_SEEDS ?? null, filter: only.length ? only : null };
  fs.writeFileSync(file, JSON.stringify({ phase: '2B-0', browser: 'chromium', version: browser.version?.(), generatedAt: new Date().toISOString(), source, summary: sum, adoptionGate: only.length ? null : evaluateGate(results), waits: { count: waits.length, plannedMs: waits.reduce((a, w) => a + w.plannedMs, 0), measuredMs: waits.reduce((a, w) => a + w.measuredMs, 0), entries: waits }, results }, null, 2) + '\n');
  console.log(sum, '->', path.relative(ROOT, file));
  // CR-L01: ランナーの成否（fail の有無）と採用 Gate の達成は別。ランナーが成功でも採用 Gate が未達なら明示する。
  if (!only.length) console.log('--- 採用 Gate（試験の実行成否とは別の集計）---\n' + formatGate(evaluateGate(results)) + '\n--- Phase 2B-0H 追加 Gate ---\n' + formatHGate(evaluateGate(results)) + '\n--- Phase 2B-0I 追加 Gate（管理上のもの） ---\n' + formatIGate(evaluateGate(results)) + '\n--- Phase 2B-0J 追加 Gate（管理上のもの） ---\n' + formatJGate(evaluateGate(results)));
  // B0R-09: 報告書の件数表記は測定 JSON と一致させる（不一致は終了コード 4）。全件実行時のみ検査する。
  if (!only.length) {
    const docPath = path.join(ROOT, 'docs/v0.2/phase-2b0k-results.md'); const m = fs.existsSync(docPath) ? fs.readFileSync(docPath, 'utf8').match(/<!--counts:pass=(\d+) fail=(\d+) unverified=(\d+) not_run=(\d+) not_applicable=(\d+) total=(\d+)-->/) : null;
    const got = [sum.pass, sum.fail, sum.unverified, sum.not_run, sum.not_applicable, results.length];
    if (m && JSON.stringify(m.slice(1).map(Number)) !== JSON.stringify(got)) { console.error('report counts differ from measurement JSON:', m.slice(1).join(','), 'vs', got.join(',')); process.exit(4); }
    if (!m) console.error('note: no counts marker in docs/v0.2/phase-2b0k-results.md');
  }
  process.exit(sum.fail ? 1 : 0);
}
main().catch((e) => { console.error(e); process.exit(2); });
