// Phase 2B-0K 追加（L-02・L-06）: 旧試作 30fdf45 の正規 API で、操作 ID が長い（512 バイト超の操作結果・ev_・ap_ を生む）実在の旧形式バックアップを fixtures/legacy-30fdf45-2b0m/ へ保存する。
// 生成物は一切加工しない（ハッシュの再計算・ID の書換えをしない）。再生成する場合: node fixtures/gen-legacy-2b0k.mjs（git 履歴に 30fdf45 が必要。合成データのみ）。
// 試験（tests-2b0l.mjs）は生成済みの fixtures を読むだけで、git や旧ソースに依存しない。
import { execSync } from 'node:child_process'; import fs from 'node:fs'; import path from 'node:path'; import os from 'node:os'; import crypto from 'node:crypto'; import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
const here = path.dirname(fileURLToPath(import.meta.url)); const out = path.join(here, 'legacy-30fdf45-2b0m');
const SHA = '30fdf45ff2d92e3c298c0367bdb2ae6863a95c48';
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'legacy-')); execSync(`git archive ${SHA} tools/prototype/phase-2b0 | tar -x -C ${tmp}`, { cwd: path.join(here, '../../../..') });
const root = path.join(tmp, 'tools/prototype/phase-2b0');
const b = await chromium.launch({ executablePath: process.env.PW_CHROMIUM_PATH ?? '/opt/pw-browsers/chromium', args: ['--no-sandbox'] });
const p = await b.newPage();
await p.route('**/*', (r) => { const f = root + new URL(r.request().url()).pathname; return fs.existsSync(f) && fs.statSync(f).isFile() ? r.fulfill({ path: f, contentType: f.endsWith('mjs') ? 'text/javascript' : 'text/html' }) : r.abort(); });
await p.goto('http://localhost/page/index.html'); await p.waitForFunction(() => window.proto?.ready);
const files = await p.evaluate(async () => {
  const { h, backup: B } = window.proto; const res = [];
  const ip = async (r, text) => { const confirmed = await h.conf(r); const l = await B.acquireRestoreLease(r, 'gen'); const a = await B.applyRestore(r, text, { confirmed, token: l.value.token }); if (!a.ok) throw new Error('restore failed ' + a.code); await r.load(); return a; };
  const pad = (n, c) => c.repeat(Math.max(1, n));
  const base = async (name) => { await h.mk(name); const r = h.repo(name); const empty = (await B.exportBackup(r.db)).text; await ip(r, empty); return r; }; // 世代 2
  const fin = async (r, o) => { o.docIds = o.docIds ?? []; o.oldValidate = (await B.validateBackup((await B.exportBackup(r.db)).text)).code ?? 'ok'; o.text = (await B.exportBackup(r.db)).text; res.push(o); };
  const out = (x) => (x?.ok === false ? x.code : 'ok');
  for (const L of [513, 514, 520, 600, 1000, 2000]) {
    { // 長い文書 ID＋長い操作 ID（作成・改訂・承認・承認取消）＋その文書へのリンク
      const r = await base('c' + L); const o = { name: 'chain' + L, L, ops: {}, opIds: {} }; const cid = pad(L - 4, 'c'), rid = pad(L - 3, 'r'), aid = pad(L - 3, 'a'), vid = pad(L - 3, 'v');
      const c = await h.doc(r, cid); o.ops.create = out(c); o.docId = c.value?.docId; o.opIds = { create: cid, revise: rid, approve: aid, revoke: vid };
      o.ops.revise = out(await r.reviseDoc({ docId: o.docId, expectedLatestRevNo: 1, title: 'r', body: 'r', opId: rid }));
      const ap = await r.approve({ docId: o.docId, revNo: 1, opId: aid }); o.ops.approve = out(ap);
      o.ops.revoke = out(await r.revoke({ docId: o.docId, revNo: 1, approvalId: ap.value?.approvalId, opId: vid }));
      o.ops.link = out(await h.doc(r, 'lnk' + L, { links: [{ kind: 'responds_to', targetDocId: o.docId, targetRevNo: 1 }] }));
      await fin(r, o); }
    { // 短い文書に長い操作 ID（ev_・ap_・操作結果だけが 512 を超える）
      const r = await base('s' + L); const o = { name: 'shortdoc' + L, L, ops: {}, opIds: {} }; const rid = pad(L - 3, 'r'), aid = pad(L - 3, 'a'), vid = pad(L - 3, 'v');
      const c = await h.doc(r, 'short' + L); o.ops.create = out(c); o.docId = c.value?.docId; o.opIds = { create: 'short' + L, revise: rid, approve: aid, revoke: vid };
      o.ops.revise = out(await r.reviseDoc({ docId: o.docId, expectedLatestRevNo: 1, title: 'r', body: 'r', opId: rid }));
      const ap = await r.approve({ docId: o.docId, revNo: 1, opId: aid }); o.ops.approve = out(ap);
      o.ops.revoke = out(await r.revoke({ docId: o.docId, revNo: 1, approvalId: ap.value?.approvalId, opId: vid }));
      await fin(r, o); }
    { // 長い文書 ID を作成して完全削除（evdel/・墓標・長い操作結果／ev_ が残る）
      const r = await base('d' + L); const o = { name: 'deleted' + L, L, ops: {}, opIds: {} }; const cid = pad(L - 4, 'd');
      const c = await h.doc(r, cid); o.ops.create = out(c); o.docId = c.value?.docId; o.opIds = { create: cid };
      o.ops.delete = out(await r.deleteDocFull(o.docId, { confirmed: await h.conf(r) }));
      await fin(r, o); }
  }
  return res;
});
await b.close(); fs.rmSync(tmp, { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true }); const index = [];
for (const { text, ...o } of files) { const f = o.name + '.ndjson'; fs.writeFileSync(path.join(out, f), text); index.push({ ...o, file: f, bytes: Buffer.byteLength(text), sha256: crypto.createHash('sha256').update(text).digest('hex'), docIdBytes: o.docId ? Buffer.byteLength(o.docId) : null }); }
fs.writeFileSync(path.join(out, 'index.json'), JSON.stringify({ source: SHA, generator: 'fixtures/gen-legacy-2b0m.mjs', note: '旧試作 30fdf45 の正規 API が出力した無加工のバックアップ（操作 ID が長いもの）。合成データのみ。', files: index }, null, 1));
console.log(index.map((x) => [x.name, x.docIdBytes, JSON.stringify(x.ops), x.oldValidate].join(' ')).join('\n'));
