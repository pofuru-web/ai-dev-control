// Phase 2B-0F: 修正前後の比較用の再現スクリプト（公開 API だけを使い、修正前（30fdf45）と修正後で同じ入力・同じ操作順を実行する）。
// 使い方: node compare-prefix.mjs <リポジトリのルート> [出力JSON]   （dist が必要な旧版取り込みは <ルート>/dist があれば実行）
// 修正後にだけ存在する API（observeGeneration など）の欠如による例外を「再現」と数えない: 各項目は両方で動く呼び出しだけで結果を観測する。
import http from 'node:http'; import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import { createRequire } from 'node:module';
const require = createRequire(path.resolve(process.cwd(), 'package.json')); const { chromium } = require('playwright');
const root = path.resolve(process.argv[2]); const outFile = process.argv[3];
// 旧版（v0.1）の実パーサをメモリ上の検証用に構築する（run.mjs と同じ方法。旧版の保存領域には触れない）
function buildLegacyOracle() {
  const ts = require('typescript'); const out = fs.mkdtempSync(path.join(os.tmpdir(), 'adc-legacy-'));
  for (const rel of ['types/index', 'lib/validate', 'lib/migrations', 'lib/backup']) {
    let js = ts.transpileModule(fs.readFileSync(path.join(root, 'src', rel + '.ts'), 'utf8'), { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
    js = js.replace(/from '(\.[^']*)'/g, (_m, p1) => `from '${p1 === '../types' ? '../types/index.js' : p1.endsWith('.js') ? p1 : p1 + '.js'}'`);
    fs.mkdirSync(path.dirname(path.join(out, rel)), { recursive: true }); fs.writeFileSync(path.join(out, rel + '.js'), js);
  }
  return out;
}
const legacyDir = buildLegacyOracle();
const MIME = { '.html': 'text/html', '.mjs': 'text/javascript', '.js': 'text/javascript', '.json': 'application/json' };
const srv = http.createServer((q, r) => { const u = decodeURIComponent(new URL(q.url, 'http://x').pathname); const f = path.join(u.startsWith('/__legacy/') ? legacyDir : root, u.startsWith('/__legacy/') ? u.slice(9) : u); if (!fs.existsSync(f) || fs.statSync(f).isDirectory()) { r.writeHead(404); r.end(); return; } r.writeHead(200, { 'content-type': MIME[path.extname(f)] ?? 'application/octet-stream' }); fs.createReadStream(f).pipe(r); });
await new Promise((r) => srv.listen(0, '127.0.0.1', r)); const port = srv.address().port;
const b = await chromium.launch({ executablePath: process.env.PW_CHROMIUM_PATH || '/opt/pw-browsers/chromium', args: ['--no-sandbox'] }); const p = await (await b.newContext()).newPage();
await p.goto(`http://127.0.0.1:${port}/tools/prototype/phase-2b0/page/index.html`); await p.waitForFunction(() => window.proto?.ready !== undefined).catch(() => {});
const out = await p.evaluate(async () => {
  const { store, backup, migrate, h, catalog, legacy } = window.proto; const o = {}; const sfx = Math.random().toString(36).slice(2, 8); const MIB = 1048576; const code = (x) => (x.ok ? 'ok' : x.code);
  const T = async (k, f) => { try { o[k] = await f(); } catch (e) { o[k] = { threw: e.name + ': ' + e.message }; } };
  await T('R01_7MiB_x4', async () => { const n = 'r1' + sfx; await h.mk(n); const repo = h.repo(n); const body = 'a'.repeat(7 * MIB); const saved = []; for (let i = 0; i < 4; i++) { const x = await h.doc(repo, 'big' + i, { body }); saved.push(x.ok ? 'ok' : x.code); }
    const ex = await backup.exportBackup(repo.db); const r = { saved, export: code(ex), bytes: ex.text?.length }; if (ex.ok) { r.validate = (await backup.validateBackup(ex.text)).ok; const f = await backup.restoreIntoFresh(n + '_f', ex.text); r.restoreDefault = code(f); } return r; });
  await T('R02_retired_name_reopen', async () => { const n = 'r2' + sfx; const iso = await backup.createIsolatedForTest(n); iso.db.close(); const rc = await backup.reclaimOwned(n, iso.token); let opened = 'opened'; try { (await store.openDb(n)).close(); } catch (e) { opened = e.name; } const plain = (await indexedDB.databases()).some((d) => d.name === n); const again = await backup.createIsolatedForTest(n); return { reclaim: rc.status, reopen: opened, plainDbExists: plain, successorCreate: code(again) }; });
  await T('R03_5MiB_opId_approve', async () => { const n = 'r3' + sfx; await h.mk(n); const repo = h.repo(n); const d = await h.doc(repo, 'd1'); const ap = await repo.approve({ docId: d.value.docId, revNo: 1, opId: 'x'.repeat(5 * MIB) }); const ex = await backup.exportBackup(repo.db); return { approve: code(ap), exportAfter: code(ex) }; });
  await T('R04_unspecified_budget', async () => { const big = 'x'.repeat(22 * MIB) + '\n'; const t0 = performance.now(); const v = await backup.validateBackup(big); return { validate22MiB: v.code ?? 'ok', note: 'over_budget = 既定の予算で展開前に拒否 / それ以外 = 無制限で処理へ進んだ', ms: Math.round(performance.now() - t0) }; });
  await T('R05_stale_old_observation_vs_successor', async () => { const n = 'r5' + sfx; const a = await backup.createIsolatedForTest(n); a.db.close(); await backup.reclaimOwned(n, a.token); const bGen = await backup.createIsolatedForTest(n); bGen.db.close(); const physA = a.physical; const physB = bGen.physical;
    const rs = await backup.reclaimStale(n, { ttlMs: 0, now: Date.now() + 9999, physical: physA }); const names = (await indexedDB.databases()).map((d) => d.name); return { reclaimStale: rs.status ?? rs.code, successorDbSurvives: names.includes(physB), successorMappedAfter: (await catalog.physicalOf(n)) === physB }; });
  await T('R06_claim_without_physical_db', async () => { const n = 'r6' + sfx; const tok = crypto.randomUUID(); const ph = catalog.newPhysical(n); await catalog.claim(n, ph, tok); const blocked = (await backup.createIsolatedForTest(n)).code; const rc = await backup.reclaimOwned(n, tok); const after = await backup.createIsolatedForTest(n); return { createWhileOrphan: blocked, ownerReclaim: rc.status ?? rc.code, createAfterReclaim: code(after) }; });
  await T('R08_legacy_import_22MiB', async () => { if (!legacy) return { skipped: 'no legacy build' }; const iso = '2026-01-01T00:00:00.000Z'; const mk = (notes) => JSON.stringify({ app: 'ai-dev-control', exportedAt: iso, data: { schemaVersion: 2, projects: [{ id: 'p1', name: 'P', status: 'active', createdAt: iso, updatedAt: iso }], agents: [{ id: 'a1', name: 'A', kind: 'other', roles: ['developer'] }], tasks: [{ id: 't1', projectId: 'p1', title: 'T', notes, status: 'todo', links: {}, ownerApproved: false, createdAt: iso, updatedAt: iso }], workSessions: [] } });
    const n = 'r8' + sfx; await h.mk(n, { seed: false }); const repo = h.repo(n); const imp = await migrate.importV01(repo, mk('n'.repeat(9 * MIB)), { legacy }); const ex = await backup.exportBackup(repo.db); return { import9MiBRecord: imp.ok === false ? imp.code : (imp.value?.status ?? 'ok'), exportAfter: code(ex) }; });
  await T('R03b_huge_tombstone', async () => { const n = 'r3b' + sfx; await h.mk(n); const repo = h.repo(n); const N = 80000; await store.run(repo.db, ['documents', 'revisions'], async (tx) => { await store.req(tx.objectStore('documents').put({ id: 'doc_huge', projectId: 'p1', docNo: 900, type: 'instruction', taskId: 't1' })); for (let i = 1; i <= N; i++) await store.req(tx.objectStore('revisions').put({ docId: 'doc_huge', revNo: i, hashVersion: 1, contentHash: 'h'.repeat(64), createdSeq: 1000000 + i })); });
    const conf = await h.conf(repo); const del = await repo.deleteDocFull('doc_huge', { confirmed: conf }); const ex = await backup.exportBackup(repo.db); return { deleteDocFull: code(del), exportAfter: code(ex), note: '低水準で作った人工状態（80000 版）' }; });
  return o; });
const res = { root: path.basename(root), generatedAt: new Date().toISOString(), results: out };
if (outFile) fs.writeFileSync(outFile, JSON.stringify(res, null, 2)); else console.log(JSON.stringify(res, null, 2));
await b.close(); srv.close(); fs.rmSync(legacyDir, { recursive: true, force: true });
