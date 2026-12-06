/* global setTimeout, indexedDB, localStorage, navigator, crypto, performance, TextEncoder, Blob, CompressionStream, Response, BroadcastChannel, IDBKeyRange, window */
// Browser-side benchmark library for Phase 2A-2 technical verification.
// Synthetic data only. Never touches real user data: it runs in a throw-away browser profile on its own origin.

export function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const hex = (rng, n) => { let s = ''; while (s.length < n) s += Math.floor(rng() * 16).toString(16); return s; };
const pick = (rng, arr) => arr[Math.floor(rng() * arr.length)];

const SENT = [
  '本タスクでは、保存層の抽象化とIndexedDBリポジトリの実装範囲を確認し、既存の管理データとの参照整合性を維持する。',
  '承認は利用者の明示的な操作でのみ記録し、新しい改訂版には承認を引き継がない設計とする。',
  '変更前に既存テストを実行し、失敗が0件であることを確認してから作業を開始した。',
  'GitHubへの書き込み処理は一切行わず、読み取り専用の同期のみを対象としている。',
  '複数タブからの同時保存を想定し、保存時に改訂番号の一致を検査して古い内容での上書きを拒否する。',
  '文書本文はMarkdown形式で保存し、表示時にはHTMLを実行せず、外部画像も読み込まない。',
  'バックアップファイルには全ての改訂履歴と承認履歴を含め、復元前に整合性を検証する。',
  '移行前のデータは削除せず、元の保存領域に残したまま新しい保存領域へコピーして検証する。',
  '独立レビューの指摘事項は、重大度ごとに分類し、該当ファイルと再現条件を明記する。',
  '本番環境での受入確認は利用者が実施し、未確認の項目は確認済みとして扱わない。',
  '依存パッケージの追加は行わず、採用候補とその理由のみを設計文書に記載する。',
  '容量不足が発生した場合は、保存を中止して旧データを保持し、バックアップを促す。',
  'ブランチは機能単位で作成し、mainへの直接変更は行わない。',
  'テストは正常系・異常系・回帰の各観点で追加し、既存テストの判定を緩めない。',
  '関連文書の参照は、対象の改訂版を固定したリンクとして保存する。',
  '実施した検証のコマンドと結果を記録し、実行していない検証を合格として記載しない。',
  '文書の削除は原則としてアーカイブを優先し、完全削除は影響範囲を表示して確認を求める。',
  'セッション間の引き継ぎのため、最新の指示書・報告書・レビュー結果・残存課題を集約する。',
];
const HEADS = ['作業対象', '実施内容', '設計判断', '仕様との差異', '検証結果', '問題・リスク', 'Git操作', '次の作業', '禁止事項', '未確認事項'];
const CMDS = ['npm ci', 'npm run typecheck', 'npm run lint', 'npm test', 'npm run build', 'git diff --check', 'git status -sb', 'npx playwright test'];

function block(rng) {
  const r = rng();
  if (r < 0.5) return pick(rng, SENT) + pick(rng, SENT) + '\n';
  if (r < 0.72) { let s = ''; const n = 3 + Math.floor(rng() * 4); for (let i = 0; i < n; i++) s += '- ' + pick(rng, SENT) + '\n'; return s; }
  if (r < 0.82) { let s = '```text\n'; const n = 2 + Math.floor(rng() * 4); for (let i = 0; i < n; i++) s += '$ ' + pick(rng, CMDS) + '\n' + 'exit ' + Math.floor(rng() * 2) + ' ' + hex(rng, 40) + '\n'; return s + '```\n'; }
  if (r < 0.9) { let s = '| 項目 | 結果 | 備考 |\n|---|---|---|\n'; const n = 2 + Math.floor(rng() * 4); for (let i = 0; i < n; i++) s += `| ${pick(rng, HEADS)} | ${pick(rng, ['成功', '失敗', '未確認'])} | ${pick(rng, SENT).slice(0, 24)} |\n`; return s; }
  if (r < 0.96) { let s = ''; const n = 2 + Math.floor(rng() * 4); for (let i = 0; i < n; i++) s += (rng() < 0.6 ? '- [x] ' : '- [ ] ') + pick(rng, SENT).slice(0, 40) + '\n'; return s; }
  return '## ' + pick(rng, HEADS) + '\n';
}

export function makeBody(seed, targetChars, needle) {
  const rng = mulberry32(seed);
  let s = '# ' + pick(rng, HEADS) + ' ' + hex(rng, 4) + '\n\n';
  while (s.length < targetChars) s += block(rng) + '\n';
  s = s.slice(0, targetChars);
  if (needle) s = s.slice(0, Math.max(0, s.length - needle.length - 1)) + '\n' + needle;
  return s;
}

export function mutateBody(body, seed) {
  const rng = mulberry32(seed);
  const lines = body.split('\n');
  const edits = 2 + Math.floor(rng() * 3);
  for (let i = 0; i < edits; i++) lines[Math.floor(rng() * lines.length)] = pick(rng, SENT);
  lines.push('- 改訂 ' + hex(rng, 6) + ': ' + pick(rng, SENT));
  return lines.join('\n');
}

const TYPES = ['instruction', 'report', 'review', 'fix_instruction', 'acceptance', 'handover'];

/** Deterministic synthetic documents. Yields { header, revisions[] }. Revision count 1..5 (mean 3). */
export function* genDocs({ projects, docs, bodyChars, seed = 1 }) {
  const rng = mulberry32(seed);
  const projectIds = Array.from({ length: projects }, () => hex(rng, 32));
  const seq = new Map();
  for (let i = 0; i < docs; i++) {
    const drng = mulberry32(seed * 100003 + i);
    const projectId = projectIds[i % projects];
    const docNo = (seq.get(projectId) ?? 0) + 1; seq.set(projectId, docNo);
    const id = hex(drng, 32);
    const revCount = 1 + Math.floor(drng() * 5);
    const needle = drng() < 0.01 ? 'ZX-4821' : undefined;
    let body = makeBody(seed * 7919 + i, bodyChars, needle);
    const revisions = [];
    const type = TYPES[i % TYPES.length];
    for (let r = 1; r <= revCount; r++) {
      if (r > 1) body = mutateBody(body, seed * 31337 + i * 17 + r);
      revisions.push({
        docId: id, revNo: r, title: `${type} ${docNo} ${hex(drng, 6)}`, body,
        contentHash: hex(drng, 64), createdAt: new Date(1796000000000 + i * 60000 + r * 1000).toISOString(),
        note: r > 1 ? '改訂' : '', git: { repo: 'o/r', branch: 'feature/x', startHead: hex(drng, 40), endHead: hex(drng, 40), prNumber: 1 + (i % 50) },
        size: body.length,
      });
    }
    const header = {
      id, projectId, taskId: drng() < 0.7 ? hex(drng, 32) : null, docNo, type, title: revisions[revCount - 1].title, status: 'active',
      currentRevisionNo: revCount, authorAgentId: hex(drng, 32), sensitive: false,
      createdAt: revisions[0].createdAt, updatedAt: revisions[revCount - 1].createdAt, templateRef: { kind: 'standard', id: 'std-' + type, version: 1 },
    };
    yield { header, revisions };
  }
}

// ---------- IndexedDB helpers
const t = () => performance.now();
export const median = (a) => { const s = [...a].sort((x, y) => x - y); return s[Math.floor(s.length / 2)]; };
export const p95 = (a) => { const s = [...a].sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.floor(s.length * 0.95))]; };

export function openDb(name, version = 1) {
  return new Promise((res, rej) => {
    const rq = indexedDB.open(name, version);
    rq.onupgradeneeded = () => {
      const db = rq.result;
      db.createObjectStore('documents', { keyPath: 'id' }).createIndex('byProject', 'projectId');
      db.createObjectStore('revisions', { keyPath: ['docId', 'revNo'] });
      db.createObjectStore('embedded', { keyPath: 'id' }); // naive layout: header + all revisions in one record
      db.createObjectStore('meta', { keyPath: 'key' });
    };
    rq.onsuccess = () => res(rq.result);
    rq.onerror = () => rej(rq.error);
    rq.onblocked = () => rej(new Error('blocked'));
  });
}
export const deleteDb = (name) => new Promise((res) => { const r = indexedDB.deleteDatabase(name); r.onsuccess = r.onerror = r.onblocked = () => res(); });
const txDone = (tx) => new Promise((res, rej) => { tx.oncomplete = () => res(); tx.onerror = () => rej(tx.error); tx.onabort = () => rej(tx.error || new Error('aborted')); });
const req = (r) => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });

export async function loadIdb(db, params, { embedded = false, batch = 100 } = {}) {
  const t0 = t(); let docs = 0, revs = 0, chars = 0; let buf = [];
  const flush = async () => {
    if (!buf.length) return;
    const stores = embedded ? ['embedded'] : ['documents', 'revisions'];
    const tx = db.transaction(stores, 'readwrite');
    for (const d of buf) {
      if (embedded) tx.objectStore('embedded').put({ ...d.header, revisions: d.revisions });
      else { tx.objectStore('documents').put(d.header); for (const r of d.revisions) tx.objectStore('revisions').put(r); }
    }
    await txDone(tx); buf = [];
  };
  const sample = [];
  for (const d of genDocs(params)) {
    buf.push(d); docs++; revs += d.revisions.length; for (const r of d.revisions) chars += r.body.length;
    if (sample.length < 2000 && docs % Math.max(1, Math.floor(params.docs / 200)) === 0) sample.push({ id: d.header.id, revs: d.revisions.length });
    if (buf.length >= batch) await flush();
  }
  await flush();
  return { writeMs: t() - t0, docs, revs, bodyChars: chars, sample };
}

export async function opsIdb(db) {
  const out = {};
  // list (headers only)
  let ts = [];
  for (let i = 0; i < 5; i++) { const a = t(); await req(db.transaction('documents').objectStore('documents').getAll()); ts.push(t() - a); }
  out.listMs = median(ts);
  ts = [];
  const pid = (await req(db.transaction('documents').objectStore('documents').getAll(null, 1)))[0].projectId;
  for (let i = 0; i < 5; i++) { const a = t(); await req(db.transaction('documents').objectStore('documents').index('byProject').getAll(pid)); ts.push(t() - a); }
  out.listByProjectMs = median(ts);
  // body get (latest revision), 50 random docs, one txn each
  const hdr = await req(db.transaction('documents').objectStore('documents').getAll());
  const rng = mulberry32(99);
  const picks = Array.from({ length: 50 }, () => hdr[Math.floor(rng() * hdr.length)]);
  ts = [];
  for (const h of picks) { const a = t(); await req(db.transaction('revisions').objectStore('revisions').get([h.id, h.currentRevisionNo])); ts.push(t() - a); }
  out.bodyGetMedianMs = median(ts); out.bodyGetP95Ms = p95(ts);
  // history: all revisions of a doc via key range
  ts = [];
  for (const h of picks) { const a = t(); await req(db.transaction('revisions').objectStore('revisions').getAll(IDBKeyRange.bound([h.id, 0], [h.id, 99999]))); ts.push(t() - a); }
  out.historyMedianMs = median(ts); out.historyP95Ms = p95(ts);
  // title search (headers only, in memory after list)
  { const a = t(); const q = 'review 5'; let n = 0; for (const h of hdr) if (h.title.normalize('NFKC').toLowerCase().includes(q)) n++; out.titleSearchMs = t() - a; out.titleHits = n; }
  // full-text search over latest revisions, batched reads in one readonly txn
  for (const [label, q] of [['rare', 'zx-4821'], ['common', 'indexeddb']]) {
    const a = t(); let hits = 0;
    const tx = db.transaction('revisions'); const st = tx.objectStore('revisions');
    const bodies = await Promise.all(hdr.map((h) => req(st.get([h.id, h.currentRevisionNo]))));
    const fetched = t() - a;
    for (const r of bodies) if (r.body.normalize('NFKC').toLowerCase().includes(q)) hits++;
    out['search_' + label + 'Ms'] = t() - a; out['search_' + label + 'FetchMs'] = fetched; out['search_' + label + 'Hits'] = hits;
  }
  out.docCount = hdr.length;
  return out;
}

export async function opsEmbedded(db) {
  const ts = [];
  for (let i = 0; i < 3; i++) { const a = t(); const all = await req(db.transaction('embedded').objectStore('embedded').getAll()); ts.push(t() - a); if (!all.length) break; }
  return { listEmbeddedMs: median(ts) };
}

export async function readAll(db) {
  const tx = db.transaction(['documents', 'revisions']);
  const [docs, revisions] = await Promise.all([
    req(tx.objectStore('documents').getAll()), req(tx.objectStore('revisions').getAll()),
  ]);
  return { docs, revisions };
}

export async function backup(db) {
  const a = t(); const { docs, revisions } = await readAll(db); const readMs = t() - a;
  const b = t(); const json = JSON.stringify({ app: 'bench', format: 3, data: { documents: docs, revisions } }); const stringifyMs = t() - b;
  const c = t(); const blob = new Blob([json]); const blobMs = t() - c;
  const d = t(); const gz = await new Response(blob.stream().pipeThrough(new CompressionStream('gzip'))).blob(); const gzipMs = t() - d;
  // NDJSON (one record per line) for streaming
  const e = t(); const parts = []; parts.push(JSON.stringify({ app: 'bench', format: 3 }) + '\n'); for (const x of docs) parts.push(JSON.stringify({ k: 'doc', v: x }) + '\n'); for (const x of revisions) parts.push(JSON.stringify({ k: 'rev', v: x }) + '\n'); const nd = new Blob(parts); const ndjsonMs = t() - e;
  window.__backup = json;
  return { readMs, stringifyMs, blobMs, gzipMs, ndjsonMs, jsonChars: json.length, jsonUtf8Bytes: blob.size, gzipBytes: gz.size, ndjsonBytes: nd.size, totalMs: readMs + stringifyMs + blobMs };
}

function validateRefs(docs, revisions) {
  const ids = new Set(); for (const d of docs) { if (ids.has(d.id)) return false; ids.add(d.id); }
  const keys = new Set(); for (const r of revisions) { if (!ids.has(r.docId)) return false; const k = r.docId + ':' + r.revNo; if (keys.has(k)) return false; keys.add(k); }
  for (const d of docs) if (!keys.has(d.id + ':' + d.currentRevisionNo)) return false;
  return true;
}

export async function restore(db, mode) {
  const a = t(); const parsed = JSON.parse(window.__backup); const parseMs = t() - a;
  const { documents, revisions } = parsed.data;
  const b = t(); const ok = validateRefs(documents, revisions); const validateMs = t() - b;
  const c = t();
  if (mode === 'single') {
    const tx = db.transaction(['documents', 'revisions'], 'readwrite');
    tx.objectStore('documents').clear(); tx.objectStore('revisions').clear();
    for (const d of documents) tx.objectStore('documents').put(d);
    for (const r of revisions) tx.objectStore('revisions').put(r);
    await txDone(tx);
  } else {
    let tx = db.transaction(['documents', 'revisions'], 'readwrite'); tx.objectStore('documents').clear(); tx.objectStore('revisions').clear(); await txDone(tx);
    for (let i = 0; i < documents.length; i += 200) { tx = db.transaction('documents', 'readwrite'); for (const d of documents.slice(i, i + 200)) tx.objectStore('documents').put(d); await txDone(tx); }
    for (let i = 0; i < revisions.length; i += 200) { tx = db.transaction('revisions', 'readwrite'); for (const r of revisions.slice(i, i + 200)) tx.objectStore('revisions').put(r); await txDone(tx); }
  }
  const writeMs = t() - c;
  const stored = await readAll(db);
  const counts = { docs: stored.docs.length, revs: stored.revisions.length };
  // 元の JSON も IndexedDB のキー順で採取しているため、同じ位置の値を比較できる。
  const sameRows = (actual, expected) => actual.length === expected.length &&
    actual.every((row, i) => JSON.stringify(row) === JSON.stringify(expected[i]));
  return { parseMs, validateMs, writeMs, refsOk: ok && validateRefs(stored.docs, stored.revisions),
    valuesOk: sameRows(stored.docs, documents) && sameRows(stored.revisions, revisions),
    counts, expected: { docs: documents.length, revs: revisions.length } };
}

export async function shaBench(db) {
  const { docs, revisions } = await readAll(db); const enc = new TextEncoder();
  const hdr = new Map(docs.map((d) => [d.id, d.currentRevisionNo]));
  const latest = revisions.filter((r) => hdr.get(r.docId) === r.revNo);
  const run = async (list) => { const a = t(); let bytes = 0; for (const r of list) { const u = enc.encode(r.body); bytes += u.length; await crypto.subtle.digest('SHA-256', u); } return { ms: t() - a, bytes, n: list.length }; };
  const one = []; for (const r of latest.slice(0, 50)) { const a = t(); await crypto.subtle.digest('SHA-256', enc.encode(r.body)); one.push(t() - a); }
  const allLatest = await run(latest);
  const all = revisions.length <= 6000 ? await run(revisions) : null;
  return { singleMedianMs: median(one), latest: allLatest, all, mbPerSecLatest: allLatest.bytes / 1048576 / (allLatest.ms / 1000) };
}

// ---------- localStorage (layout: one index key + one key per revision body)
export function lsClear() { localStorage.clear(); }
export function lsFillProbe() {
  localStorage.clear(); const chunk = 'あ'.repeat(10000); let n = 0;
  try { for (;;) { localStorage.setItem('k' + n, chunk); n++; } } catch (e) { var name = e.name; }
  const chars = n * 10000; localStorage.clear();
  // finer: add 1k-char steps after coarse limit
  return { errorName: name, approxCharsPerValueBeforeFail: chars };
}
export function lsLoad(params, { maxRevs = Infinity } = {}) {
  localStorage.clear(); const t0 = t(); let docs = 0, revs = 0, chars = 0; const index = []; let failed = null;
  try {
    for (const d of genDocs(params)) {
      for (const r of d.revisions) { localStorage.setItem(`b:${r.docId}:${r.revNo}`, JSON.stringify({ ...r })); revs++; chars += r.body.length; if (revs >= maxRevs) throw new Error('cap'); }
      index.push({ ...d.header, revs: d.revisions.map((r) => ({ no: r.revNo, size: r.size, hash: r.contentHash, createdAt: r.createdAt })) }); docs++;
    }
    localStorage.setItem('index', JSON.stringify(index));
  } catch (e) { failed = { name: e.name, atDocs: docs, atRevs: revs, atBodyChars: chars }; }
  return { writeMs: t() - t0, docs, revs, bodyChars: chars, failed, indexChars: JSON.stringify(index).length };
}
export function lsOps() {
  const out = {}; let ts = [];
  for (let i = 0; i < 5; i++) { const a = t(); JSON.parse(localStorage.getItem('index') || '[]'); ts.push(t() - a); } out.listMs = median(ts);
  const idx = JSON.parse(localStorage.getItem('index') || '[]'); if (!idx.length) return out;
  ts = []; const rng = mulberry32(5); for (let i = 0; i < 50; i++) { const h = idx[Math.floor(rng() * idx.length)]; const a = t(); JSON.parse(localStorage.getItem(`b:${h.id}:${h.currentRevisionNo}`)); ts.push(t() - a); } out.bodyGetMedianMs = median(ts); out.bodyGetP95Ms = p95(ts);
  const a = t(); let hits = 0; for (const h of idx) { const r = JSON.parse(localStorage.getItem(`b:${h.id}:${h.currentRevisionNo}`)); if (r && r.body.normalize('NFKC').toLowerCase().includes('indexeddb')) hits++; } out.searchCommonMs = t() - a; out.searchHits = hits;
  return out;
}

// ---------- quota / failure behaviour (IndexedDB)
export async function idbQuotaFill(name, batchDocs = 20) {
  await deleteDb(name); const db = await openDb(name); const log = { committedBatches: 0, committedDocs: 0 };
  const params = { projects: 3, docs: 100000, bodyChars: 24000, seed: 5 }; let buf = []; let err = null;
  try {
    for (const d of genDocs(params)) {
      buf.push(d);
      if (buf.length >= batchDocs) {
        const tx = db.transaction(['documents', 'revisions'], 'readwrite');
        for (const x of buf) { tx.objectStore('documents').put(x.header); for (const r of x.revisions) tx.objectStore('revisions').put(r); }
        try { await txDone(tx); } catch (e) { err = { name: e.name, message: String(e.message).slice(0, 120), batchDocs: buf.length }; break; }
        log.committedBatches++; log.committedDocs += buf.length; buf = [];
      }
    }
  } catch (e) { err = { name: e.name, message: String(e.message).slice(0, 120) }; }
  const docsAfter = await req(db.transaction('documents').objectStore('documents').count());
  const revsAfter = await req(db.transaction('revisions').objectStore('revisions').count());
  const { docs, revisions } = await readAll(db);
  const byId = new Map(docs.map((d) => [d.id, d]));
  const byRevision = new Map(revisions.map((r) => [JSON.stringify([r.docId, r.revNo]), r]));
  let expectedRevisions = 0;
  let valuesOk = true;
  let checked = 0;
  for (const expected of genDocs({ ...params, docs: log.committedDocs })) {
    checked++;
    valuesOk &&= JSON.stringify(byId.get(expected.header.id)) === JSON.stringify(expected.header);
    for (const r of expected.revisions) {
      expectedRevisions++;
      valuesOk &&= JSON.stringify(byRevision.get(JSON.stringify([r.docId, r.revNo]))) === JSON.stringify(r);
    }
  }
  const integrity = checked === docsAfter && expectedRevisions === revsAfter && valuesOk && validateRefs(docs, revisions);
  db.close();
  return { error: err, committedDocsReported: log.committedDocs, docsAfter, revsAfter, integrity, estimate: await navigator.storage.estimate() };
}

// ---------- concurrency
export async function idbCounterWorker(name, n) {
  const db = await new Promise((res, rej) => { const r = indexedDB.open(name, 1); r.onupgradeneeded = () => r.result.createObjectStore('c'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
  let conflicts = 0;
  for (let i = 0; i < n; i++) {
    // optimistic compare-and-set inside ONE readwrite transaction (atomic)
    await new Promise((res, rej) => {
      const tx = db.transaction('c', 'readwrite'); const st = tx.objectStore('c');
      const g = st.get('n'); g.onsuccess = () => { const cur = g.result ?? { v: 0 }; st.put({ v: cur.v + 1 }, 'n'); };
      tx.oncomplete = res; tx.onerror = () => rej(tx.error);
    });
    if (i % 25 === 0) await new Promise((r) => setTimeout(r, 0));
  }
  db.close(); return { conflicts };
}
export async function idbCounterRead(name) {
  const db = await new Promise((res, rej) => { const r = indexedDB.open(name, 1); r.onupgradeneeded = () => r.result.createObjectStore('c'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
  const v = await new Promise((res) => { const g = db.transaction('c').objectStore('c').get('n'); g.onsuccess = () => res(g.result); });
  db.close(); return v ? v.v : 0;
}
export async function lsCounterWorker(n) {
  for (let i = 0; i < n; i++) { const cur = Number(localStorage.getItem('counter') || '0'); await Promise.resolve(); localStorage.setItem('counter', String(cur + 1)); if (i % 25 === 0) await new Promise((r) => setTimeout(r, 0)); }
}
export const lsCounterRead = () => Number(localStorage.getItem('counter') || '0');

// big atomic write used by the crash test
// ---- 原子性試験（Phase 2A-3 で改訂）
// 設計意図: 「文書件数だけ」で成否を決めると、他のストアだけが欠けた部分書き込みを見逃す。
// そのため 4 ストア（documents / revisions / links / approvals）を 1 トランザクションで書き、
// 期待件数を genDocs の決定的な出力から事前に数える。状態は「4 ストアすべてが 0」か「すべて期待件数」の
// どちらかだけを正常とし、それ以外（PARTIAL）を失敗とする。
// 制約: タブを閉じる試験はレンダラーの終了のみを再現する。プロセスの強制終了・電源断への耐性の証明にはならない。
const BIG_STORES = ['documents', 'revisions', 'links', 'approvals'];
function bigPlan(count) {
  const plan = { docs: 0, revs: 0, links: 0, approvals: 0, items: [] };
  for (const d of genDocs({ projects: 2, docs: count, bodyChars: 8000, seed: 11 })) {
    plan.docs++; plan.revs += d.revisions.length; plan.links += d.revisions.length - 1; plan.approvals += 1; plan.items.push(d);
  }
  return plan;
}
function openBigDb(name, create) {
  return new Promise((res, rej) => {
    const r = indexedDB.open(name, create ? 1 : undefined);
    r.onupgradeneeded = () => {
      if (!create) return;
      r.result.createObjectStore('documents', { keyPath: 'id' });
      r.result.createObjectStore('revisions', { keyPath: ['docId', 'revNo'] });
      r.result.createObjectStore('links', { keyPath: 'id' });
      r.result.createObjectStore('approvals', { keyPath: 'id' });
    };
    r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
  });
}
function bigRows(d) {
  return {
    documents: [d.header],
    revisions: d.revisions,
    // 先行版だけを参照し、始点・終点の版番号も応答で検査する。
    links: d.revisions.slice(1).map((r) => ({
      id: d.header.id + ':' + r.revNo, docId: r.docId, revNo: r.revNo,
      targetDocId: r.docId, targetRevNo: r.revNo - 1,
    })),
    approvals: [{ id: d.header.id + ':appr', docId: d.header.id, revNo: d.header.currentRevisionNo }],
  };
}
function putBig(tx, d) {
  const rows = bigRows(d);
  for (const store of BIG_STORES) for (const row of rows[store]) tx.objectStore(store).add(row);
}
/** mode: 'commit'（完走）| 'abort'（明示 abort）| 'crash'（呼び出し側がタブを閉じる）。終了種別を oncomplete / onabort で区別して返す。 */
export async function idbBigWrite(name, count, mode = 'crash') {
  const plan = bigPlan(count);
  const db = await openBigDb(name, true);
  const tx = db.transaction(BIG_STORES, 'readwrite');
  let outcome = 'pending';
  const done = new Promise((res) => { tx.oncomplete = () => { outcome = 'complete'; res(); }; tx.onabort = () => { outcome = 'abort'; res(); }; });
  for (const d of plan.items) putBig(tx, d);
  window.__bigWriteStarted = true;
  if (mode === 'abort') tx.abort();
  await done; db.close();
  return { outcome, expected: { docs: plan.docs, revs: plan.revs, links: plan.links, approvals: plan.approvals } };
}
/** 4ストアの単一スナップショットを、主キー・値・参照のすべてで照合する。 */
export async function idbBigState(name, count) {
  const plan = bigPlan(count);
  const db = await openBigDb(name, false);
  try {
    const names = BIG_STORES.filter((name) => db.objectStoreNames.contains(name));
    const tx = names.length ? db.transaction(names) : null;
    const reads = names.map((name) => req(tx.objectStore(name).getAll()));
    const rows = await Promise.all(reads);
    const data = Object.fromEntries(BIG_STORES.map((name) => [name, rows[names.indexOf(name)] ?? []]));
    const expected = Object.fromEntries(BIG_STORES.map((name) => [name, new Map()]));
    const revKey = (r) => JSON.stringify([r.docId, r.revNo]);
    const key = (name, row) => name === 'revisions' ? revKey(row) : row.id;
    for (const item of plan.items) {
      const fixture = bigRows(item);
      for (const name of BIG_STORES) for (const row of fixture[name]) {
        expected[name].set(key(name, row), JSON.stringify(row));
      }
    }
    const counts = Object.fromEntries(BIG_STORES.map((name) => [name, data[name].length]));
    const want = Object.fromEntries(BIG_STORES.map((name) => [name, expected[name].size]));
    const ids = new Set(data.documents.map((doc) => doc.id));
    const revs = new Set(data.revisions.map(revKey));
    const refsOk = data.revisions.every((rev) => ids.has(rev.docId)) &&
      data.documents.every((doc) => revs.has(revKey({ docId: doc.id, revNo: doc.currentRevisionNo }))) &&
      data.approvals.every((row) => revs.has(revKey(row))) &&
      data.links.every((row) => revs.has(revKey(row)) &&
        revs.has(revKey({ docId: row.targetDocId, revNo: row.targetRevNo })) && row.targetRevNo < row.revNo);
    const valuesOk = BIG_STORES.every((name) => counts[name] === want[name] &&
      data[name].every((row) => expected[name].get(key(name, row)) === JSON.stringify(row)));
    const allZero = BIG_STORES.every((name) => counts[name] === 0);
    return { counts, expected: want, refsOk, valuesOk: allZero || valuesOk,
      state: allZero ? 'nothing' : valuesOk && refsOk ? 'full' : 'PARTIAL' };
  } finally {
    db.close();
  }
}
export async function lockProbe() {
  const out = { webLocks: !!navigator.locks, broadcastChannel: typeof BroadcastChannel === 'function', persist: null, storageEstimate: null };
  try { out.persisted = await navigator.storage.persisted(); } catch (e) { out.persisted = String(e); }
  try { out.persist = await navigator.storage.persist(); } catch (e) { out.persist = String(e); }
  try { out.storageEstimate = await navigator.storage.estimate(); } catch (e) { out.storageEstimate = String(e); }
  return out;
}
export async function lockHold(name, ms) {
  const startedAt = t();
  let acquiredAt;
  let releasedAt;
  await navigator.locks.request(name, async () => {
    acquiredAt = performance.timeOrigin + t();
    window.__lockAcquired = true;
    await new Promise((r) => setTimeout(r, ms));
    releasedAt = performance.timeOrigin + t();
  });
  return { waitedMs: acquiredAt - performance.timeOrigin - startedAt, requestedAt: performance.timeOrigin + startedAt, acquiredAt, releasedAt };
}
export function bcListen(chan) { window.__bc = []; const bc = new BroadcastChannel(chan); bc.onmessage = (e) => window.__bc.push({ at: performance.timeOrigin + performance.now(), m: e.data }); return true; }
export function bcSend(chan, n) { const bc = new BroadcastChannel(chan); const sentAt = []; for (let i = 0; i < n; i++) { sentAt.push(performance.timeOrigin + performance.now()); bc.postMessage({ i }); } return sentAt; }
export const bcRead = () => window.__bc;
export async function env() { return { ua: navigator.userAgent, cores: navigator.hardwareConcurrency, mem: navigator.deviceMemory ?? null, secure: window.isSecureContext, subtle: !!crypto.subtle, compression: typeof CompressionStream === 'function' }; }

window.bench = { mulberry32, makeBody, genDocs, openDb, deleteDb, loadIdb, opsIdb, opsEmbedded, backup, restore, shaBench, lsLoad, lsOps, lsFillProbe, lsClear, idbQuotaFill, idbCounterWorker, idbCounterRead, lsCounterWorker, lsCounterRead, idbBigWrite, idbBigState, lockProbe, lockHold, bcListen, bcSend, bcRead, env, median };
window.__benchReady = true;
