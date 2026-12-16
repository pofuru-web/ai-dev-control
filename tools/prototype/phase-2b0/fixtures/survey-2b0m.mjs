// Phase 2B-0K 追加（L-02）: 旧試作 30fdf45（操作 ID・セッション ID・各エンティティ ID が長さ無制限だった世代）の正規 API で、
// 各種 ID の長さを変えたバックアップを生成し、現行の検証（validateBackup）で受理・拒否される ID を種類ごとに実測する。合成データのみ。
// 出力: results/survey-2b0m.json。生成物は加工しない。git 履歴に 30fdf45 が必要。
import { execSync } from 'node:child_process'; import fs from 'node:fs'; import path from 'node:path'; import os from 'node:os'; import { fileURLToPath } from 'node:url'; import { chromium } from 'playwright';
const here = path.dirname(fileURLToPath(import.meta.url)); const repoRoot = path.join(here, '../../../..'); const cur = path.join(here, '..');
const SHA = '30fdf45ff2d92e3c298c0367bdb2ae6863a95c48';
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'survey-')); execSync(`git archive ${SHA} tools/prototype/phase-2b0 | tar -x -C ${tmp}`, { cwd: repoRoot });
const oldRoot = path.join(tmp, 'tools/prototype/phase-2b0');
const b = await chromium.launch({ executablePath: process.env.PW_CHROMIUM_PATH ?? '/opt/pw-browsers/chromium', args: ['--no-sandbox'] });
const mkPage = async (root) => { const p = await b.newPage(); await p.route('**/*', (r) => { const f = root + new URL(r.request().url()).pathname; return fs.existsSync(f) && fs.statSync(f).isFile() ? r.fulfill({ path: f, contentType: f.endsWith('mjs') ? 'text/javascript' : 'text/html' }) : r.abort(); }); await p.goto('http://localhost/page/index.html'); await p.waitForFunction(() => window.proto?.ready); return p; };
const oldP = await mkPage(oldRoot); const newP = await mkPage(cur);
const LENS = [100, 256, 400, 478, 505, 506, 507, 508, 509, 510, 511, 512, 513, 514, 520, 600, 1000, 2000];
const gens = [];
for (const L of LENS) {
  const g = await oldP.evaluate(async (L) => {
    const { h, backup: B } = window.proto; const name = 'sv' + L; await h.mk(name); const r = h.repo(name); const o = { L, ops: {} }; const pad = (n, c = 'x') => c.repeat(Math.max(1, n));
    const rec = async (k, f) => { try { const x = await f(); o.ops[k] = x?.ok === false ? x.code : (x?.code ?? 'ok'); return x; } catch (e) { o.ops[k] = 'throw:' + (e?.code ?? e?.message); } };
    const cr = await rec('create', () => h.doc(r, pad(L - 4)));      // 文書 ID = doc_<opId> が L バイト
    if (cr?.value?.docId) { const docId = cr.value.docId;
      await rec('revise', () => r.reviseDoc({ docId, expectedLatestRevNo: 1, title: 'r', body: 'r', opId: pad(L - 3, 'r') })); // ev_<opId> が L バイト
      const ap = await rec('approve', () => r.approve({ docId, revNo: 1, opId: pad(L - 3, 'a') })); // ap_<opId>・ev_<opId> が L バイト
      if (ap?.value?.approvalId) await rec('revoke', () => r.revoke({ docId, revNo: 1, approvalId: ap.value.approvalId, opId: pad(L - 3, 'v') })); }
    await rec('draft', () => r.saveDraft({ sessionId: pad(L, 's'), title: 'd', body: 'd' }));
    await rec('endDraft', async () => { await r.saveDraft({ sessionId: pad(L, 'e'), title: 'd', body: 'd' }); return r.endDraft(pad(L, 'e')); });
    await rec('project', () => r.putEntity('projects', { id: pad(L, 'p'), name: 'long' }));
    await rec('agent', () => r.putEntity('agents', { id: pad(L, 'g'), name: 'long' }));
    await rec('task', () => r.putEntity('tasks', { id: pad(L, 't'), projectId: 'p1', title: 'long' }));
    await rec('docUnderLongProject', () => h.doc(r, 'dlp', { projectId: pad(L, 'p'), taskId: null }));
    o.text = (await B.exportBackup(r.db)).text; return o; }, L);
  gens.push(g);
}
const res = [];
for (const g of gens) { const { text, ...o } = g; const v = await newP.evaluate(async (t) => { const x = await window.proto.backup.validateBackup(t); return x.ok ? { ok: true } : { ok: false, code: x.code, detail: x.detail }; }, text);
  const bad = (v.detail ?? []).filter((d) => d.code === 'id_too_long').map((d) => d.id); res.push({ ...o, bytes: Buffer.byteLength(text), validate: v.ok ? 'ok' : v.code, rejectedIds: bad, otherProblems: (v.detail ?? []).filter((d) => d.code !== 'id_too_long').map((d) => d.code + ':' + String(d.id).slice(0, 30)) }); }
await b.close(); fs.rmSync(tmp, { recursive: true, force: true });
fs.writeFileSync(path.join(cur, 'results/survey-2b0m.json'), JSON.stringify({ source: SHA, note: '旧試作 30fdf45 の正規 API で生成し、現行の検証で判定。ID 長 L ごと。', results: res }, null, 1));
for (const r of res) console.log(r.L, r.validate, JSON.stringify(r.ops), r.rejectedIds.map((s) => s.split(':')[0]).join(','), r.otherProblems.join(','));
