// Phase 2B-0K: 旧試作 30fdf45 の正規 API（createDoc・reviseDoc・approve・revoke・現地復元）で生成した、実在の旧形式バックアップを fixtures/legacy-30fdf45/ へ保存する。
// 生成物は一切加工しない（ハッシュの再計算・ID の書換えをしない）。再生成する場合: node fixtures/gen-legacy-2b0k.mjs（git 履歴に 30fdf45 が必要。合成データのみ）。
// 試験（tests-2b0l.mjs）は生成済みの fixtures を読むだけで、git や旧ソースに依存しない。
import { execSync } from 'node:child_process'; import fs from 'node:fs'; import path from 'node:path'; import os from 'node:os'; import crypto from 'node:crypto'; import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
const here = path.dirname(fileURLToPath(import.meta.url)); const out = path.join(here, 'legacy-30fdf45');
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
  const scenario = async (name, epoch, key, withRev) => {
    await h.mk(name); const r = h.repo(name); const empty = (await B.exportBackup(r.db)).text;
    for (let i = 1; i < epoch; i++) await ip(r, empty);          // 現地復元で世代を epoch まで進める（旧試作の正規 API）
    const d = await h.doc(r, key); const o = { name, epoch: (await r.state()).epoch, key, create: d.ok ? 'ok' : d.code, ops: ['create'] };
    const k2 = name.startsWith('id') ? 'k' + name.slice(2) : key; // 承認・改訂の操作 ID は短い独立した ID（承認 ID は操作 ID から作られるため、文書 ID と同じ長さの操作 ID は派生 ID の個別契約（承認済み: リンク・完全削除イベント）の対象外）
    if (withRev) {
      const rv = await r.reviseDoc({ docId: d.value.docId, expectedLatestRevNo: 1, title: 'rev', body: 'rev', opId: k2 + '-rev' }); o.revise = rv.ok ? 'ok' : rv.code; o.ops.push('revise');
      const ap = await r.approve({ docId: d.value.docId, revNo: 1, opId: k2 + '-ap' }); o.approve = ap.ok ? 'ok' : ap.code; if (ap.ok) { o.ops.push('approve');
        const rk = await r.revoke({ docId: d.value.docId, revNo: 1, approvalId: ap.value.approvalId, opId: k2 + '-rv' }); o.revoke = rk.ok ? 'ok' : rk.code; if (rk.ok) o.ops.push('revoke'); }
    }
    o.docId = d.value?.docId; o.oldValidate = (await B.validateBackup((await B.exportBackup(r.db)).text)).code ?? 'ok'; o.text = (await B.exportBackup(r.db)).text; res.push(o); };
  for (const e of [1, 2, 4, 7]) await scenario('ep' + e, e, 'legacy-op-e' + e, true);                         // 世代 1・2・4・7 の旧操作（作成・改訂・承認・承認取消）
  for (const n of [20, 256, 257, 260, 261, 477, 478, 479, 506, 507, 512, 513]) await scenario('id' + n, 2, '猫' + 'x'.repeat(n - 7), n >= 256); // 文書 ID が n バイト（'doc_'(4)+猫(3)+x*(n-7)）。256 以上は改訂・承認・承認取消つき
  for (const n of [479, 507, 513, 607, 2000]) await scenario('plain' + n, 2, '猫' + 'x'.repeat(n - 7), false); // 作成だけ（承認・被参照が無いので完全削除できる文書）
  return res;
});
await b.close(); fs.rmSync(tmp, { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true }); const index = [];
for (const { text, ...o } of files) { const f = o.name + '.ndjson'; fs.writeFileSync(path.join(out, f), text); index.push({ ...o, file: f, bytes: Buffer.byteLength(text), sha256: crypto.createHash('sha256').update(text).digest('hex'), docIdBytes: o.docId ? Buffer.byteLength(o.docId) : null }); }
fs.writeFileSync(path.join(out, 'index.json'), JSON.stringify({ source: SHA, generator: 'fixtures/gen-legacy-2b0k.mjs', note: '旧試作 30fdf45 の正規 API が出力した無加工のバックアップ。合成データのみ（Codex 原票の before-after/legacy.json の files と同じ方法）。', files: index }, null, 1) + '\n');
console.log(index.map((x) => [x.name, x.epoch, x.docIdBytes, x.create, x.revise, x.approve, x.revoke, x.oldValidate].join(' ')).join('\n'));
