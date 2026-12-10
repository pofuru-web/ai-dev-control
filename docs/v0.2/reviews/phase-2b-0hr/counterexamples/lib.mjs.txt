import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path'; import { createRequire } from 'node:module';
const WC = process.env.ADC_ROOT ?? path.resolve(import.meta.dirname, '../../../../..'); // 対象リポジトリのルート（原票では隔離コピーの絶対パス）
const require = createRequire(path.join(WC, 'package.json')); const { chromium } = require('playwright');
const MIME = { '.html': 'text/html', '.mjs': 'text/javascript', '.js': 'text/javascript', '.json': 'application/json' };
export async function withPage(fn, port = 5501) {
  const s = http.createServer((q, r) => { const u = decodeURIComponent(new URL(q.url, 'http://x').pathname); const f = path.join(WC, u === '/' ? 'index.html' : u); if (!f.startsWith(WC) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { r.writeHead(404); r.end(); return; } r.writeHead(200, { 'content-type': MIME[path.extname(f)] ?? 'application/octet-stream', 'cache-control': 'no-store' }); fs.createReadStream(f).pipe(r); });
  await new Promise((r) => s.listen(port, '127.0.0.1', r));
  const b = await chromium.launch({ executablePath: process.env.PW_CHROMIUM_PATH ?? '/opt/pw-browsers/chromium', args: ['--no-sandbox'] });
  try { const c = await b.newContext(); const p = await c.newPage(); p.on('pageerror', (e) => console.log('PAGEERR', String(e))); await p.goto(`http://127.0.0.1:${port}/tools/prototype/phase-2b0/page/index.html`); await p.waitForFunction(() => window.proto?.ready); return await fn(p); } finally { await b.close(); s.close(); }
}
// common page helpers
export const HELP = `
window.__u = () => 'db_' + Math.random().toString(36).slice(2, 10);
window.__mk = async (name, seed = true) => { const { store } = window.proto; const db = await store.openDb(name); const repo = new store.Repo(db); await repo.load(); if (seed) { await repo.putEntity('projects', { id: 'p1', name: 'P1' }); await repo.putEntity('agents', { id: 'a1', name: 'A1' }); await repo.putEntity('tasks', { id: 't1', projectId: 'p1', title: 'T1' }); } return repo; };
window.__restore = async (repo, text) => { const { backup, h } = window.proto; await repo.load(); const conf = await h.conf(repo); const L = await backup.acquireRestoreLease(repo, 'own', { ttlMs: 60000 }); const r = await backup.applyRestore(repo, text, { token: L.value.token, confirmed: conf }); if (!r.ok) await backup.releaseRestoreLease(repo, L.value.token); return r; };
// forge a valid backup text from data (stores->rows), computing counts + digest
window.__forge = async (data, hdr = {}) => { const { backup, canon } = window.proto; const P = backup.PORTABLE; const counts = {}; const lines = []; for (const s of P) { const rows = (data[s] ?? []); counts[s] = rows.length; for (const v of rows) lines.push(JSON.stringify({ type: 'rec', store: s, value: v })); }
  const header = JSON.stringify({ type: 'header', format: 'adc-backup', formatVersion: 3, schemaVersion: 3, hashVersion: 1, stores: P, counts, changeSeq: hdr.changeSeq ?? 100, draftSeq: hdr.draftSeq ?? 100, ...(hdr.epoch ? { epoch: hdr.epoch } : {}) });
  const body = header + '\\n' + lines.map((l) => l + '\\n').join(''); const d = await canon.sha256Hex(body); return body + JSON.stringify({ type: 'footer', complete: true, counts, sha256: d }) + '\\n'; };
window.__err = async (f) => { try { return await f(); } catch (e) { return 'THROW:' + (e?.code ?? e?.name) + ':' + String(e?.message).slice(0,80); } };
0`;
