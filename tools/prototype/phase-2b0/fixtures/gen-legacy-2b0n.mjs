// Phase 2B-0K 追加（L-02・L-06）: 旧試作 30fdf45 の正規 API で、セッション ID が長い下書き・終了記録の実在の旧形式バックアップを fixtures/legacy-30fdf45-2b0n/ へ保存する。
// 生成物は一切加工しない（ハッシュの再計算・ID の書換えをしない）。再生成する場合: node fixtures/gen-legacy-2b0k.mjs（git 履歴に 30fdf45 が必要。合成データのみ）。
// 試験（tests-2b0l.mjs）は生成済みの fixtures を読むだけで、git や旧ソースに依存しない。
import { execSync } from 'node:child_process'; import fs from 'node:fs'; import path from 'node:path'; import os from 'node:os'; import crypto from 'node:crypto'; import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
const here = path.dirname(fileURLToPath(import.meta.url)); const out = path.join(here, 'legacy-30fdf45-2b0n');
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
  const padTo = (n, seed) => { let s = seed; while (new TextEncoder().encode(s).length < n) s += seed; while (new TextEncoder().encode(s).length > n) s = s.slice(0, -1); return s; }; // UTF-8 でちょうど n バイト
  const base = async (name) => { await h.mk(name); const r = h.repo(name); const empty = (await B.exportBackup(r.db)).text; await ip(r, empty); return r; };
  const exp = async (r) => (await B.exportBackup(r.db)).text;
  const fin = async (o, text) => { o.oldValidate = (await B.validateBackup(text)).code ?? 'ok'; o.text = text; res.push(o); };
  const out = (x) => (x?.ok === false ? x.code : (x?.code ?? 'ok'));
  const bodyOf = (id) => '本文 draft body ' + id.length;
  const seeds = { plain: 's', uni: 'セッション🙂', delim: 'a:b/c,d;e|f.', taglike: 's1.not-a-uuid.' };
  const cases = []; for (const L of [256, 257, 511, 512, 513, 607, 1000, 2000]) cases.push(['plain', L]); for (const k of ['uni', 'delim', 'taglike']) cases.push([k, 600]);
  for (const [kind, L] of cases) {
    const sid = padTo(L, seeds[kind]); const tag = kind + L;
    { const r = await base('d' + tag); const o = { name: 'draft' + tag, kind, L, sessionId: sid, ops: {} }; const c = await h.doc(r, 'dd' + tag); o.docId = c.value?.docId; o.ops.create = out(c);
      o.ops.draftDoc = out(await r.saveDraft({ sessionId: sid, docId: o.docId, baseRevNo: 1, title: 'T' + tag, body: bodyOf(sid) }));
      o.sid2 = padTo(L, seeds[kind] + 'N'); o.ops.draftNew = out(await r.saveDraft({ sessionId: o.sid2, title: 'N' + tag, body: bodyOf(o.sid2) })); await fin(o, await exp(r)); }
    { const r = await base('e' + tag); const o = { name: 'ended' + tag, kind, L, sessionId: sid, ops: {} };
      o.ops.draft = out(await r.saveDraft({ sessionId: sid, title: 'E' + tag, body: bodyOf(sid) })); o.ops.end = out(await r.endDraft(sid)); await fin(o, await exp(r)); }
    { const r = await base('p' + tag); const o = { name: 'preend' + tag, kind, L, sessionId: sid, ops: {} };
      o.ops.draft = out(await r.saveDraft({ sessionId: sid, title: 'P' + tag, body: bodyOf(sid) })); const before = await exp(r); await fin({ ...o, name: 'preend' + tag + '_before' }, before);
      o.ops.end = out(await r.endDraft(sid)); await fin({ ...o, name: 'preend' + tag + '_after' }, await exp(r)); }
    { const r = await base('x' + tag); const o = { name: 'docdel' + tag, kind, L, sessionId: sid, ops: {} }; const c = await h.doc(r, 'xd' + tag); o.docId = c.value?.docId; o.ops.create = out(c);
      o.ops.draftDoc = out(await r.saveDraft({ sessionId: sid, docId: o.docId, baseRevNo: 1, title: 'X' + tag, body: bodyOf(sid) }));
      o.ops.delete = out(await r.deleteDocFull(o.docId, { confirmed: await h.conf(r) })); await fin(o, await exp(r)); }
  }
  return res;
});
await b.close(); fs.rmSync(tmp, { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true }); const index = [];
for (const { text, ...o } of files) { const f = o.name + '.ndjson'; fs.writeFileSync(path.join(out, f), text); index.push({ ...o, file: f, bytes: Buffer.byteLength(text), sha256: crypto.createHash('sha256').update(text).digest('hex'), sessionIdBytes: Buffer.byteLength(o.sessionId) }); }
fs.writeFileSync(path.join(out, 'index.json'), JSON.stringify({ source: SHA, generator: 'fixtures/gen-legacy-2b0n.mjs', note: '旧試作 30fdf45 の正規 API が出力した無加工のバックアップ（セッション ID が長い下書き・終了記録）。合成データのみ。', files: index }, null, 1));
console.log(index.map((x) => [x.name, x.sessionIdBytes, JSON.stringify(x.ops), x.oldValidate].join(' ')).join('\n'));
