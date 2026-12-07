#!/usr/bin/env node
// Phase 2B-0 試作の検証ランナー（Playwright / Chromium）。合成データ・一時プロファイルのみ。
// 各試験の結果は pass / fail / unverified / not_run のいずれか。予期しない例外は fail（unverified に隠さない）。
// unverified は「その試験が必要とする条件（例: 容量制限の適用）を再現できなかった」場合に限り、試験自身が明示して返す。
// 終了コード: fail が 1 件でもあれば 1、unverified/not_run のみなら 0 だが結果 JSON に必ず残る。
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');

const ROOT = path.resolve(fileURLToPath(new URL('../../../', import.meta.url)));
const OUT = path.join(ROOT, 'tools/prototype/phase-2b0/results');
const MIME = { '.html': 'text/html', '.mjs': 'text/javascript', '.js': 'text/javascript', '.json': 'application/json', '.css': 'text/css' };
const only = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const outName = (process.argv.find((a) => a.startsWith('--out=')) ?? '--out=chromium-2b0c.json').slice(6); // 前工程の chromium.json は保持し、今回の結果は別ファイルに書く

export class Unverified extends Error {}
export const assert = (c, m) => { if (!c) throw new Error('assertion failed: ' + m); };
export const eq = (a, b, m) => { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${m}: expected ${JSON.stringify(b)} got ${JSON.stringify(a)}`); };

function serve(dir, port, headers = {}) {
  const s = http.createServer((q, r) => {
    const u = decodeURIComponent(new URL(q.url, 'http://x').pathname); const f = path.join(dir, u === '/' ? 'index.html' : u);
    if (!f.startsWith(dir) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { r.writeHead(404); r.end('nf'); return; }
    r.writeHead(200, { 'content-type': MIME[path.extname(f)] ?? 'application/octet-stream', 'cache-control': 'no-store', ...headers }); fs.createReadStream(f).pipe(r);
  });
  return new Promise((res) => s.listen(port, '127.0.0.1', () => res(s)));
}

const tests = [];
export const test = (id, items, title, fn) => tests.push({ id, items, title, fn });
const results = [];
const waits = [];

async function main() {
  const servers = [await serve(ROOT, 4801), await serve(ROOT, 4802)];
  const distDir = path.join(ROOT, 'dist');
  if (fs.existsSync(distDir)) servers.push(await serve(distDir, 4803));
  const A = 'http://127.0.0.1:4801', B = 'http://localhost:4802', V1 = 'http://127.0.0.1:4803';
  const exe = process.env.PW_CHROMIUM_PATH ?? '/opt/pw-browsers/chromium';
  const browser = await chromium.launch({ executablePath: fs.existsSync(exe) ? exe : undefined, args: ['--no-sandbox'] });
  const ctxs = [];
  const env = {
    A, B, V1, browser, chromium, exe: fs.existsSync(exe) ? exe : undefined, hasV1: fs.existsSync(distDir), pageUrl: (o) => o + '/tools/prototype/phase-2b0/page/index.html',
    async ctx() { const c = await browser.newContext(); ctxs.push(c); return c; }, // 毎回新しい一時コンテキスト（既存プロファイルは使わない）
    async page(c, origin = A) { const p = await c.newPage(); p.on('pageerror', (e) => (p.errs ??= []).push(String(e))); await p.goto(origin + '/tools/prototype/phase-2b0/page/index.html'); await p.waitForFunction(() => window.proto?.ready); return p; },
    uniq: () => 'db_' + Math.random().toString(36).slice(2, 10),
    /** 待機は予定（planned）と実測（measured）を区別して記録する。固定待機は「条件待ちの代用」であり、完了の根拠にしない。 */
    async wait(page, ms, why = '') { const t0 = Date.now(); await page.waitForTimeout(ms); waits.push({ why, plannedMs: ms, measuredMs: Date.now() - t0 }); },
  };
  globalThis.__adcWait = env.wait;
  for (const f of ['./tests-browser.mjs', './tests-gates.mjs']) await import(f).then((m) => m.register({ test, assert, eq, Unverified }));
  // 不明な試験名・0 件実行は失敗（黙って成功にしない）
  const unknown = only.filter((o) => !tests.some((t) => t.id.startsWith(o)));
  if (unknown.length) { console.error('unknown test id/prefix:', unknown.join(',')); process.exit(3); }
  if (!tests.length) { console.error('no tests registered'); process.exit(3); }
  for (const t of tests) {
    if (only.length && !only.some((o) => t.id.startsWith(o))) { results.push({ id: t.id, items: t.items, title: t.title, status: 'not_run', detail: 'filtered' }); continue; }
    const t0 = Date.now(); let status = 'pass', detail;
    try { detail = (await t.fn(env)) ?? null; } catch (e) { status = e instanceof Unverified ? 'unverified' : 'fail'; detail = e.message + (status === 'fail' ? '\n' + (e.stack ?? '').split('\n').slice(1, 3).join('\n') : ''); }
    results.push({ id: t.id, items: t.items, title: t.title, status, detail, ms: Date.now() - t0 });
    console.log(`${status.toUpperCase().padEnd(10)} ${t.id} ${t.title}${status !== 'pass' ? '\n    ' + String(detail).slice(0, 400) : ''}`);
  }
  for (const c of ctxs) await c.close().catch(() => {}); await browser.close(); servers.forEach((s) => s.close());
  const sum = Object.fromEntries(['pass', 'fail', 'unverified', 'not_run'].map((k) => [k, results.filter((r) => r.status === k).length]));
  fs.mkdirSync(OUT, { recursive: true });
  const file = path.join(OUT, only.length ? 'partial.json' : outName);
  if (!results.some((r) => r.status !== 'not_run')) { console.error('0 tests executed'); process.exit(3); }
  fs.writeFileSync(file, JSON.stringify({ phase: '2B-0', browser: 'chromium', version: browser.version?.(), generatedAt: new Date().toISOString(), summary: sum, waits: { count: waits.length, plannedMs: waits.reduce((a, w) => a + w.plannedMs, 0), measuredMs: waits.reduce((a, w) => a + w.measuredMs, 0), entries: waits }, results }, null, 2) + '\n');
  console.log(sum, '->', path.relative(ROOT, file));
  process.exit(sum.fail ? 1 : 0);
}
main().catch((e) => { console.error(e); process.exit(2); });
