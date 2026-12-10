// Phase 2B-0E: プロパティベーステスト（P-01〜P-15）。新規依存なし。疑似乱数（mulberry32）のシードで再現できる。
//  PB1 = 純粋ロジック（Node）: 100 シード × 100 操作。実装とは独立した簡易モデルとの比較（実装の検査関数が成功したことだけを合格にしない）。
//  PB2 = Chromium 永続化（実 IndexedDB）: 20 シード × 50 操作。参照モデル（文書・版・承認・下書き・参照・操作 ID・世代）と比較。
// 失敗時は {seed, 操作列, 失敗位置, 期待値, 実測値, 再現コマンド, 関連する性質} を記録する。失敗したシードは REGRESSION_SEEDS に追加して回帰試験にする。
// 再現: ADC_PBT_SEEDS=7,12 node tools/prototype/phase-2b0/run.mjs PB2
import { foldApprovals, checkAppend } from './lib/approval.mjs';
import { hashRevision, canonicalOf } from './lib/canonical.mjs';
import { isSeq, canAdvance, advance, isPosInt, MAX_SEQ } from './lib/store.mjs';
import { validateBackup, PORTABLE, keyOf } from './lib/backup.mjs';
import { sha256Hex } from './lib/canonical.mjs';
import { SETUP } from './tests-2b0d.mjs';
// 失敗したシードは常に実行する。1008・1011・1012 は 2B-0ER の独立レビューで PB2 の参照モデルと不一致になった（原因はモデルの不備: 1008＝所属を移した t2 での作成を出していた、
// 1011・1012＝文書の完全削除が下書きセッションを終了済みにする仕様をモデルが知らなかった。実装は正しかった）。モデルを補強したうえで回帰シードに固定する。
export const REGRESSION_SEEDS = [1008, 1011, 1012];
const EXTRA_SEEDS = Array.from({ length: 100 }, (_, i) => 1001 + i); // 追加シード 1001〜1100（Phase 2B-0F）
const seedList = (def) => { const e = process.env.ADC_PBT_SEEDS; const base = e ? e.split(',').map(Number).filter(Number.isFinite) : Array.from({ length: def }, (_, i) => i + 1); return [...new Set([...REGRESSION_SEEDS, ...base, ...(e ? [] : EXTRA_SEEDS)])]; };
const rng = (seed) => { let a = seed >>> 0; return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; };
export function register({ test, assert, eq }) {
  test('PB1', [9, 10], 'P-03/04/05/09 純粋ロジックのプロパティ（シード 1〜100 と 1001〜1100 の 200 シード × 100 操作）: 採番規則・ハッシュの正準性・承認状態の畳み込み・複合キー・バックアップ検証の頑健性を、独立した簡易モデルと比較する', async () => {
    const SEEDS = seedList(100); const OPS = 100; const failures = []; const rec = (seed, step, prop, expected, actual, ops) => { if (failures.length < 5) failures.push({ seed, step, prop, expected, actual, ops: ops.slice(-8), repro: `ADC_PBT_SEEDS=${seed} node tools/prototype/phase-2b0/run.mjs PB1` }); };
    const ALPHA = ['a', 'Z', '#', ':', '/', ' ', '|', '日', '🙂', '_', '-', '.', '\u0000', '"', "'", '\\']; const nid = (R) => Array.from({ length: 1 + Math.floor(R() * 6) }, () => ALPHA[Math.floor(R() * ALPHA.length)]).join('');
    const POOL = [0, 1, -1, 1.5, NaN, Infinity, -Infinity, '1', null, undefined, MAX_SEQ - 2, MAX_SEQ - 1, MAX_SEQ, MAX_SEQ + 1, 2 ** 53, 2 ** 31, -0, 7, 100];
    const empty = () => { const counts = Object.fromEntries(PORTABLE.map((s) => [s, 0])); const header = JSON.stringify({ type: 'header', format: 'adc-backup', formatVersion: 3, schemaVersion: 3, hashVersion: 1, stores: PORTABLE, counts, changeSeq: 0, draftSeq: 0 }); return { counts, body: header + '\n' }; };
    const e0 = empty(); const base = e0.body + JSON.stringify({ type: 'footer', complete: true, counts: e0.counts, sha256: await sha256Hex(e0.body) }) + '\n';
    assert((await validateBackup(base)).ok, 'sanity: the minimal backup is valid (the property harness starts from a known-good input)');
    let total = 0;
    for (const seed of SEEDS) {
      const R = rng(seed); const ops = []; const events = []; let seq = 0; let active = null; const apIds = [];
      for (let i = 0; i < OPS; i++) {
        total++; const k = Math.floor(R() * 6); ops.push(k);
        if (k === 0) { // P-05: 採番の有効範囲（独立モデル: 0 以上 MAX 以下の整数。次へ進めるのは MAX 未満）
          const v = POOL[Math.floor(R() * POOL.length)]; const refSeq = typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= 2 ** 53 - 1; const refAdv = refSeq && v < 2 ** 53 - 1;
          if (isSeq(v) !== refSeq || canAdvance(v) !== refAdv) rec(seed, i, 'P-05 range', [refSeq, refAdv], [isSeq(v), canAdvance(v)], ops);
          let threw = false; try { const w = advance(v); if (!refAdv || w !== v + 1) rec(seed, i, 'P-05 advance', v + 1, w, ops); } catch { threw = true; } if (threw === refAdv) rec(seed, i, 'P-05 advance throws exactly when exhausted', !refAdv, threw, ops);
          if (isPosInt(v) !== (refSeq && v >= 1)) rec(seed, i, 'P-05 positive range', refSeq && v >= 1, isPosInt(v), ops);
        } else if (k === 1) { // P-03: ハッシュはキー順・リンク順に依らず、内容の変更で変わる
          const r = { docId: 'doc_' + nid(R), docType: 'instruction', revNo: 1 + Math.floor(R() * 5), projectId: 'p' + nid(R), taskId: null, authorAgentId: null, title: 'T' + Math.floor(R() * 99), body: 'B\n' + nid(R), git: null, links: [{ kind: 'related', targetDocId: 'x' + nid(R), targetRevNo: 1 }, { kind: 'reviews', targetDocId: 'y' + nid(R), targetRevNo: 2 }] };
          const h1 = await hashRevision(r); const shuffled = Object.fromEntries(Object.entries(r).reverse()); shuffled.links = [...r.links].reverse(); const h2 = await hashRevision(shuffled);
          if (h1 !== h2) rec(seed, i, 'P-03 canonical (key/link order)', h1, h2, ops);
          for (const [f, v] of [['body', r.body + 'x'], ['title', r.title + 'x'], ['revNo', r.revNo + 1], ['docId', r.docId + 'x']]) if ((await hashRevision({ ...r, [f]: v })) === h1) rec(seed, i, 'P-03 content change must change hash', f, 'same hash', ops);
          const c = canonicalOf(r); if (typeof c !== 'string' || !c.length) rec(seed, i, 'P-03 canonical string', 'non-empty', c, ops);
        } else if (k === 2) { // P-04: 承認状態の畳み込み（独立モデル: 有効な承認は最大 1 件。取消は有効な承認だけを指す）
          const doApprove = R() < 0.55; const ev = doApprove ? { id: 'ap' + events.length, docId: 'd', revNo: 1, kind: 'approve', createdSeq: ++seq } : { id: 'rv' + events.length, docId: 'd', revNo: 1, kind: 'revoke', revokesApprovalId: R() < 0.7 ? active ?? 'none' : apIds[Math.floor(R() * Math.max(1, apIds.length))] ?? 'none', createdSeq: ++seq };
          const modelOk = doApprove ? active === null : ev.revokesApprovalId === active && active !== null; const got = checkAppend(events, ev);
          if (got.ok !== modelOk) rec(seed, i, 'P-04 acceptance', modelOk, got, ops);
          if (modelOk) { events.push(ev); if (doApprove) { active = ev.id; apIds.push(ev.id); } else active = null; }
          const f = foldApprovals([...events].sort(() => R() - 0.5)); // 並びに依らず createdSeq の順で畳み込まれる
          if (f.problems.length || f.activeApprovalId !== active) rec(seed, i, 'P-04 fold equals model', active, f, ops);
        } else if (k === 3) { // 複合キーの単射性（連結による衝突を作らない）
          const a = { docId: nid(R), revNo: 1 + Math.floor(R() * 3) }, b = R() < 0.3 ? { ...a } : { docId: nid(R), revNo: 1 + Math.floor(R() * 3) }; const same = a.docId === b.docId && a.revNo === b.revNo; /* 独立モデル: 成分ごとの等価 */ if ((keyOf('revisions', a) === keyOf('revisions', b)) !== same) rec(seed, i, 'composite key (real keyOf) injective', same, 'collision', ops);
          const x = ['a#1', '1'], y = ['a', '1#1']; if (JSON.stringify(x) === JSON.stringify(y)) rec(seed, i, 'composite key vs concatenation', 'distinct', 'collision', ops);
        } else if (k === 4) { // P-09 の入力側: 破損した入力は例外を出さず拒否される。変更のない入力だけが受理される
          let t = base; const m = Math.floor(R() * 5); const lines = t.split('\n');
          if (m === 0) t = t.slice(0, Math.floor(R() * t.length)); else if (m === 1) { const j = Math.floor(R() * t.length); t = t.slice(0, j) + String.fromCharCode(33 + Math.floor(R() * 90)) + t.slice(j + 1); } else if (m === 2) { lines.splice(Math.floor(R() * lines.length), 1); t = lines.join('\n'); } else if (m === 3) { t = t.replace('adc-backup', 'adc-backuq'); } else t = t + '\n{"type":"rec"}\n';
          let res; try { res = await validateBackup(t); } catch (e) { rec(seed, i, 'validateBackup never throws', 'result', String(e), ops); continue; }
          if (t !== base && res.ok) { const again = await validateBackup(base); if (!again.ok || t.replace(/\n+$/, '') !== base.replace(/\n+$/, '')) rec(seed, i, 'P-09 corrupted input accepted', 'rejected', 'ok', ops); }
        } else { // 予算・上限の入力（P-08 の入力側）
          const b = POOL[Math.floor(R() * POOL.length)]; const res = await validateBackup(base, undefined, { budgetBytes: b }); const valid = b === undefined || (Number.isSafeInteger(b) && b > 0 && b <= 128 * 1024 * 1024); if (!valid && res.code !== 'invalid_budget') rec(seed, i, 'budget bypass', 'invalid_budget', res.code, ops);
        }
      }
    }
    eq(failures, [], `P-03/04/05/09 held for ${SEEDS.length} seeds × ${OPS} ops (${total} operations)`); return { seeds: SEEDS.length, opsPerSeed: OPS, operations: total, independentModel: true };
  });

  test('PB2', [6, 9, 10], 'P-01/02/06〜15 実 IndexedDB 上のプロパティ（シード 1〜20 と 1001〜1100 の 120 シード × 50 操作。1008・1011・1012 は回帰シード）: 参照モデル（文書・版・承認・下書き・参照・操作 ID・世代）と比較し、拒否された操作は全ストア不変、取消成立時は部分コミットなし、旧世代の再送は拒否、古い回収は後継に影響せず、復元後に旧キャッシュを使わない', async (env) => {
    const SEEDS = seedList(20); const OPS = 50; const c = await env.ctx(); const pg = await env.page(c); await pg.evaluate(SETUP + ';window.__total = async (db) => { const { store, h } = window.proto; const r = await store.run(h.repo(db).db, store.PORTABLE_STORES, (tx) => store.portableBytes(tx), { mode: \'readonly\' }); return r.value; };window.__until = async (f, n = 100) => { for (let i = 0; i < n && !(await f()); i++) await new Promise((r) => setTimeout(r, 30)); return !!(await f()); }; 0'); const db0 = env.uniq(); const base = env.uniq();
    const out = await pg.evaluate(async ({ SEEDS, OPS, db0, base }) => {
      const { h, backup, store } = window.proto; const failures = []; let total = 0; const kindsSeen = new Set();
      const rng = (seed) => { let a = seed >>> 0; return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; };
      const ALPHA = ['a', 'Z', '#', ':', '/', ' ', '|', '日', '🙂', '_', '.', '"']; const noMeta = async (n) => { const x = await window.__snapAll(n); delete x.meta; delete x.ghSnapshots; /* 世代ごとの管理情報と、可搬対象外のキャッシュは比較しない */ return JSON.stringify(x); };
      for (const seed of SEEDS) {
        const R = rng(seed); const nid = () => Array.from({ length: 1 + Math.floor(R() * 4) }, () => ALPHA[Math.floor(R() * ALPHA.length)]).join(''); const pick = (a) => a[Math.floor(R() * a.length)];
        const db = db0 + '_s' + seed; await h.mk(db); const repo = h.repo(db); await repo.putEntity('projects', { id: 'p2', name: 'P2' }); await repo.putEntity('agents', { id: 'a2', name: 'A2' }); await repo.putEntity('tasks', { id: 't2', projectId: 'p1', title: 'T2' });
        const M = { docs: new Map(), refs: new Map(), docNo: 0, ended: new Set(), drafts: new Map(), a2: true, log: [], gen: 0, t2proj: 'p1' }; const ops = []; let fail = null;
        const live = () => [...M.docs.values()].filter((d) => !d.deleted);
        const rec = (step, prop, expected, actual, before) => { if (!fail) fail = { seed, step, prop, expected, actual, ops: ops.slice(-6), repro: `ADC_PBT_SEEDS=${seed} node tools/prototype/phase-2b0/run.mjs PB2`, ...(before ? { beforeLen: before.length } : {}) }; };
        const snapStr = async () => JSON.stringify(await window.__snapAll(db));
        const putCache = async () => { const d = await store.openDb(db, { create: false }); await store.run(d, ['ghSnapshots'], async (tx) => store.req(tx.objectStore('ghSnapshots').put({ projectId: 'p1', fetchedAt: 1, issues: [1] }))); d.close(); };
        const cacheCount = async () => (await window.__snapAll(db)).ghSnapshots.length;
        for (let i = 0; i < OPS && !fail; i++) {
          total++; const k = Math.floor(R() * 22); const name = 'k' + k; ops.push(name); kindsSeen.add(name); let before = null; const expectReject = async (res, why) => { if (res.ok) rec(i, 'P-08 rejected op must be rejected: ' + why, 'rejected', 'ok'); else if ((await snapStr()) !== before) rec(i, 'P-08 rejected op changed stores: ' + why, 'unchanged', 'changed'); };
          const L = live(); const d = L.length ? pick(L) : null;
          try {
            if (k === 0 || !d) { // create（任意の区切り文字を含む操作 ID。参照つき）
              const opId = 'c' + i + nid(); const tgt = L.length && R() < 0.4 ? pick(L) : null; const args = { projectId: 'p1', taskId: R() < 0.3 && M.t2proj === 'p1' ? 't2' : 't1', docType: 'instruction', title: 'T' + i, body: 'B' + i + nid(), opId, authorAgentId: M.a2 && R() < 0.3 ? 'a2' : null, ...(tgt ? { links: [{ kind: 'responds_to', targetDocId: tgt.id, targetRevNo: 1 + Math.floor(R() * tgt.rev) }] } : {}) };
              const res = await repo.createDoc(JSON.parse(JSON.stringify(args))); if (!res.ok) { rec(i, 'P-02 valid create accepted', 'ok', res.code); break; }
              const doc = { id: 'doc_' + opId, rev: 1, approved: {}, everApproved: false, deleted: false, task: args.taskId, author: args.authorAgentId }; M.docs.set(doc.id, doc); M.docNo++; if (tgt) { (M.refs.get(tgt.id) ?? M.refs.set(tgt.id, new Set()).get(tgt.id)).add(doc.id); } M.log.push({ gen: M.gen, kind: 'create', args, doc: doc.id });
              if (res.value.docNo !== M.docNo) rec(i, 'P-05 document numbers are consecutive', M.docNo, res.value.docNo);
            } else if (k === 1) { before = await snapStr(); const res = await repo.createDoc({ projectId: 'p1', taskId: 't1', docType: 'instruction', title: 'x', body: 'y', opId: 'bad' + i + nid(), links: [{ kind: 'related', targetDocId: pick(['doc_nope', d.id]), targetRevNo: pick([999, d.rev + 5]) }] }); await expectReject(res, 'link to a missing target'); }
            else if (k === 2) { const opId = 'r' + i + nid(); const args = { docId: d.id, expectedLatestRevNo: d.rev, title: 'R' + i, body: 'RB' + i, opId }; const res = await repo.reviseDoc(JSON.parse(JSON.stringify(args))); if (!res.ok) { rec(i, 'valid revise accepted', 'ok', res.code); break; } d.rev++; M.log.push({ gen: M.gen, kind: 'revise', args, doc: d.id }); }
            else if (k === 3) { before = await snapStr(); const res = await repo.reviseDoc({ docId: d.id, expectedLatestRevNo: pick([0, d.rev + 1, 999, d.rev + 7]), title: 't', body: 'b', opId: 'rb' + i + nid() }); await expectReject(res, 'stale/invalid base'); }
            else if (k === 4) { const rv = 1 + Math.floor(R() * d.rev); const opId = 'a' + i + nid(); const args = { docId: d.id, revNo: rv, opId }; if (d.approved[rv]) { before = await snapStr(); await expectReject(await repo.approve(args), 'double approve'); } else { const res = await repo.approve(args); if (!res.ok) { rec(i, 'valid approve accepted', 'ok', res.code); break; } d.approved[rv] = res.value.approvalId; d.everApproved = true; M.log.push({ gen: M.gen, kind: 'approve', args, doc: d.id }); } }
            else if (k === 5) { const revs = Object.keys(d.approved).filter((r) => d.approved[r]); if (revs.length) { const rv = Number(pick(revs)); const args = { docId: d.id, revNo: rv, approvalId: d.approved[rv], opId: 'v' + i + nid() }; const res = await repo.revoke(JSON.parse(JSON.stringify(args))); if (!res.ok) { rec(i, 'valid revoke accepted', 'ok', res.code); break; } d.approved[rv] = null; M.log.push({ gen: M.gen, kind: 'revoke', args, doc: d.id }); } else { before = await snapStr(); await expectReject(await repo.revoke({ docId: d.id, revNo: 1, approvalId: 'ap_nothing', opId: 'vb' + i + nid() }), 'revoke without an active approval'); } }
            else if (k === 6) { const sid = 's' + Math.floor(R() * 3) + 'g' + M.gen; const useDoc = R() < 0.6; const args = { sessionId: sid, ...(useDoc ? { docId: d.id, baseRevNo: 1 + Math.floor(R() * d.rev) } : {}), title: 'd', body: 'db' }; if (M.ended.has(sid)) { before = await snapStr(); await expectReject(await repo.saveDraft(args), 'ended session'); } else { const res = await repo.saveDraft(args); if (!res.ok) rec(i, 'P-14 valid draft base accepted', 'ok', res.code); else M.drafts.set(sid, useDoc ? d.id : null); } }
            else if (k === 7) { before = await snapStr(); const sid = 'x' + i; const args = pick([{ sessionId: sid, docId: d.id, baseRevNo: 999 }, { sessionId: sid, docId: d.id }, { sessionId: sid, baseRevNo: 1 }, { sessionId: sid, docId: d.id, baseRevNo: 0 }, { sessionId: sid, docId: 'doc_ghost', baseRevNo: 1 }]); await expectReject(await repo.saveDraft({ title: 't', body: 'b', ...args }), 'P-14 invalid draft base'); }
            else if (k === 8) { const sid = 's' + Math.floor(R() * 3) + 'g' + M.gen; const res = await repo.endDraft(sid); if (res.ok) { M.ended.add(sid); M.drafts.delete(sid); } }
            else if (k === 9) { await repo.load(); const target = M.t2proj === 'p1' ? 'p2' : 'p1'; const used = live().some((x) => x.task === 't2'); before = await snapStr(); const res = await repo.putEntity('tasks', { id: 't2', projectId: target, title: 'T2' }); if (used) await expectReject(res, 'task referenced by documents cannot move'); else if (!res.ok) rec(i, 'unreferenced task moves', 'ok', res.code); else M.t2proj = target; }
            else if (k === 10) { if (M.a2) { await repo.load(); const used = live().some((x) => x.author === 'a2'); before = await snapStr(); const res = await repo.deleteEntity('agents', 'a2'); if (used) await expectReject(res, 'agent referenced by documents'); else if (!res.ok) rec(i, 'unreferenced agent deletes', 'ok', res.code); else M.a2 = false; } }
            else if (k === 11) { const refs = [...(M.refs.get(d.id) ?? [])].map((x) => M.docs.get(x)); const liveRefs = refs.some((x) => !x.deleted); if (refs.length && !liveRefs) { /* 参照元がすべて削除済み: 仕様が未確定のため操作しない */ } else { await repo.load(); const conf = await h.conf(repo); before = await snapStr(); const res = await repo.deleteDocFull(d.id, { confirmed: conf }); if (liveRefs) await expectReject(res, 'S-02 referenced revision cannot be deleted'); else if (d.everApproved) await expectReject(res, 'a document with approval history is not fully deleted without force'); else if (!res.ok) rec(i, 'unreferenced document deletes', 'ok', res.code); else { d.deleted = true; for (const [sid, did] of [...M.drafts]) if (did === d.id) { M.drafts.delete(sid); M.ended.add(sid); } /* 仕様: 文書の完全削除は紐づく下書きセッションを終了済みにする（再保存で復活させない） */ } } }
            else if (k === 12 && M.log.length) { // 同一世代の再送: 冪等（重複を作らない）。対象が削除済みなら安全側の拒否（S-01）
              const e = pick(M.log); const tgtDeleted = M.docs.get(e.doc).deleted; before = await snapStr(); const f = e.kind === 'create' ? repo.createDoc(JSON.parse(JSON.stringify(e.args))) : e.kind === 'revise' ? repo.reviseDoc(JSON.parse(JSON.stringify(e.args))) : e.kind === 'approve' ? repo.approve(JSON.parse(JSON.stringify(e.args))) : repo.revoke(JSON.parse(JSON.stringify(e.args))); const res = await f;
              if (e.gen !== M.gen) await expectReject(res, 'FR-H02 resend of an operation recorded before a restore (old generation)'); else if (tgtDeleted) await expectReject(res, 'P-06 replay after the target was deleted'); else if (!res.ok || res.value?.replayed !== true) rec(i, 'P-06 replay is idempotent', 'ok replayed', res.ok ? res.value : res.code); else if ((await snapStr()) !== before) rec(i, 'P-06 replay must not write', 'unchanged', 'changed'); }
            else if (k === 13 && M.log.length) { const e = pick(M.log.filter((x) => x.kind === 'create' || x.kind === 'revise')); if (e) { before = await snapStr(); const a = JSON.parse(JSON.stringify(e.args)); a.title = a.title + '~changed'; const res = e.kind === 'create' ? await repo.createDoc(a) : await repo.reviseDoc(a); await expectReject(res, 'same opId with different input'); } }
            else if (k === 14) { // 復元 → 旧世代の再送（P-07）。復元後に旧キャッシュを使わない（P-15）
              await putCache(); const stale = { ...repo.ctx }; const ex = await backup.exportBackup(repo.db); const s0 = await repo.state(); const L1 = await backup.acquireRestoreLease(repo, 'pb', { ttlMs: 60000 }); const res = await backup.applyRestore(repo, ex.text, { token: L1.value.token, confirmed: { epoch: s0.epoch, changeSeq: s0.changeSeq, draftSeq: s0.draftSeq } });
              if (!res.ok) { rec(i, 'restore of own export', 'ok', res.code); break; } M.gen++; if ((await cacheCount()) !== 0) rec(i, 'P-15 old cache cleared after restore', 0, await cacheCount());
              if (M.log.length) { const e = pick(M.log); repo.ctx = stale; before = await snapStr(); const r2 = await (e.kind === 'create' ? repo.createDoc(JSON.parse(JSON.stringify(e.args))) : e.kind === 'revise' ? repo.reviseDoc(JSON.parse(JSON.stringify(e.args))) : e.kind === 'approve' ? repo.approve(JSON.parse(JSON.stringify(e.args))) : repo.revoke(JSON.parse(JSON.stringify(e.args)))); await expectReject(r2, 'P-07 resend from the old generation'); }
              await repo.load(); }
            else if (k === 15) { // 取消つき復元: 部分コミットなし・戻り値と状態の一致・キャッシュ保全（P-11・P-12・P-15）
              await putCache(); const ex = await backup.exportBackup(repo.db); const s0 = await repo.state(); const L1 = await backup.acquireRestoreLease(repo, 'pb', { ttlMs: 60000 }); before = await window.__snapAll(db); const ac = new AbortController(); const at = pick(['afterPuts', 'beforeCommit']);
              const res = await backup.applyRestore(repo, ex.text, { token: L1.value.token, confirmed: { epoch: s0.epoch, changeSeq: s0.changeSeq, draftSeq: s0.draftSeq }, signal: ac.signal, hooks: { [at]: () => ac.abort() } }); const after = await window.__snapAll(db);
              if (res.ok || res.code !== 'cancelled') rec(i, 'P-12 cancelled restore result', 'cancelled', res.code); const diff = window.__sameAll(before, after, ['lease', 'restore', 'leaseGen']); if (diff.length) rec(i, 'P-11 no partial commit when cancel is effective', [], diff); if ((await cacheCount()) !== 1) rec(i, 'P-15 cache preserved on cancel', 1, await cacheCount());
              await backup.releaseRestoreLease(repo, L1.value.token); await repo.load(); }
            else if (k === 16) { // 取消つき隔離復元（P-13）。成功時は元と同一（P-09）
              const ex = await backup.exportBackup(repo.db); const nm = base + '_f' + seed + '_' + i; const ac = new AbortController(); const at = pick(['none', 'afterPuts', 'beforePublish']); const hooks = at === 'afterPuts' ? { afterPuts: () => ac.abort() } : at === 'beforePublish' ? { beforePublish: async () => ac.abort() } : {}; const res = await backup.restoreIntoFresh(nm, ex.text, { signal: ac.signal, hooks });
              if (at === 'none' ? !res.ok : res.ok) rec(i, 'P-13 cancel before publish never publishes', at === 'none' ? 'ok' : 'rejected', res.ok ? 'ok' : res.code);
              if (res.ok) { if ((await noMeta(nm)) !== (await noMeta(db))) rec(i, 'P-09 backup round trip equals source', 'equal', 'different'); if ((await (await window.__openRepo(nm)).verifyAll()).length) rec(i, 'restored area is consistent', 0, 'problems'); } else if (!(await window.__until(async () => !(await window.__exists(nm))))) rec(i, 'P-13 cancelled area is reclaimed', 'gone', 'present'); }
            else if (k === 17) { // 古い回収要求と後継世代（P-10）
              const nm = base + '_g' + seed + '_' + i; await backup.restoreIntoFresh(nm, (await backup.exportBackup(repo.db)).text, { hooks: { crashAt: 'verifying' } }); const tok = (await window.__lifecycle(nm)).createdBy; const rc = await backup.reclaimOwned(nm, tok); const sc = await backup.restoreIntoFresh(nm, (await backup.exportBackup(repo.db)).text); const snap = await window.__snapAll(nm); const late = await backup.reclaimOwned(nm, tok); const stale = await backup.reclaimStale(nm, { physical: await window.__obs(nm), ttlMs: 0, now: Date.now() + 99999 });
              if (!sc.ok || late.ok || stale.ok || JSON.stringify(await window.__snapAll(nm)) !== JSON.stringify(snap) || !['deleted', 'blocked'].includes(rc.status)) rec(i, 'P-10 old reclaim never affects the successor', 'unaffected', { sc: sc.code, late: late.status, stale: stale.status, rc: rc.status }); }
            else if (k === 18) { await putCache(); }
            else if (k === 19) { const long = 'o'.repeat(257) + nid(); before = await snapStr(); const pickOp = Math.floor(R() * 3); const res = pickOp === 0 ? await repo.createDoc({ projectId: 'p1', taskId: 't1', docType: 'instruction', title: 'x', body: 'y', opId: long }) : pickOp === 1 ? await repo.approve({ docId: d.id, revNo: 1, opId: long }) : await repo.endDraft(long); await expectReject(res, 'R-03 identifier longer than 256 UTF-8 bytes'); if (!res.ok && res.code !== 'id_too_long') rec(i, 'R-03 long identifier gets id_too_long', 'id_too_long', res.code); }
            else if (k === 20) { /* 容量: 現在の総量を上限にすると、データを増やす操作はすべて拒否され全ストア不変（縮小した試験用上限） */ const T = await window.__total(db); before = await snapStr(); store.testOnly.setTotalLimit(T); try { const res = pick([() => repo.createDoc({ projectId: 'p1', taskId: 't1', docType: 'instruction', title: 'c', body: 'cap', opId: 'cap' + i + nid() }), () => repo.saveDraft({ sessionId: 'cs' + i, title: 't', body: 'b' }), () => repo.putEntity('agents', { id: 'ca' + i, name: 'x' })])(); await expectReject(await res, 'R-01 growth at the total limit'); } finally { store.testOnly.setTotalLimit(null); } }
            else if (k === 21) { /* 退役した論理名は一般の open で復活しない。世代の古い観測での回収は後継に届かない */ const nm = db + '_ret' + i; const iso = await backup.createIsolatedForTest(nm); if (iso.ok) { const obs = await backup.observeGeneration(nm); iso.db.close(); const rc = await backup.reclaimOwned(nm, iso.token); if (rc.status !== 'deleted') rec(i, 'reclaim of own unpublished area', 'deleted', rc.status); else { let opened = 'opened'; try { (await store.openDb(nm)).close(); } catch (e) { opened = e.name; } if (opened !== 'NameRetired') rec(i, 'R-02 retired name is not recreated', 'NameRetired', opened); const iso2 = await backup.createIsolatedForTest(nm); if (!iso2.ok) rec(i, 'successor creation after retirement', 'ok', iso2.code); else { iso2.db.close(); const st2 = await backup.reclaimStale(nm, { ttlMs: 0, now: Date.now() + 99999, physical: obs.physical }); if (st2.code !== 'generation_changed' || !(await window.__physExists(await window.proto.catalog.physicalOf(nm)))) rec(i, 'R-05 stale observation must not reach the successor', 'generation_changed', st2.code); await backup.reclaimOwned(nm, iso2.token); } } } }
            // 各ステップ後の不変条件（P-01・P-02・P-03・P-04）
            if (!fail) { const pr = (await repo.verifyAll()).map((x) => x.code); if (pr.length) rec(i, 'P-02/03/04 consistency after every step', [], pr);
              const sn = await window.__snapAll(db); for (const m of M.docs.values()) { const hd = sn.documents.find((x) => x.id === m.id); if (!hd) { rec(i, 'P-01 committed documents are never lost', m.id, 'missing'); break; } if (m.deleted) { if (!hd.deletedAt) { rec(i, 'deleted document is tombstoned', 'deletedAt', 'live'); break; } continue; } const nrev = sn.revisions.filter((x) => x.docId === m.id).length; if (hd.currentRevisionNo !== m.rev || nrev !== m.rev) { rec(i, 'P-01 revisions match the model', [m.rev, m.rev], [hd.currentRevisionNo, nrev]); break; }
                const ap = sn.approvals.filter((x) => x.docId === m.id); const revoked = new Set(ap.filter((x) => x.kind === 'revoke').map((x) => x.revokesApprovalId)); for (let rv = 1; rv <= m.rev; rv++) { const act = ap.filter((x) => x.kind === 'approve' && x.revNo === rv && !revoked.has(x.id)).length; if (act !== (m.approved[rv] ? 1 : 0)) { rec(i, 'P-04 approval state equals the model', m.approved[rv] ? 1 : 0, act); break; } } }
              const st = await repo.state(); if (!Number.isSafeInteger(st.changeSeq) || st.changeSeq < (M.last ?? 0)) rec(i, 'P-05 change numbers never go backwards', '>=' + (M.last ?? 0), st.changeSeq); M.last = Math.max(M.last ?? 0, st.changeSeq);
              // 実装の verifyAll に依存しない、独立した検査（保存内容から直接）: 参照・下書き・終了済み・容量
              const sn2 = await window.__snapAll(db); const viol = []; const docIds = new Set(sn2.documents.map((x) => x.id)); const revKeys = new Set(sn2.revisions.map((x) => JSON.stringify([x.docId, x.revNo])));
              for (const x of sn2.revisions) if (!docIds.has(x.docId)) viol.push('revision without document ' + x.docId);
              for (const x of sn2.approvals) if (!revKeys.has(JSON.stringify([x.docId, x.revNo]))) viol.push('approval without revision ' + x.id);
              for (const x of sn2.links) if (!revKeys.has(JSON.stringify([x.docId, x.revNo])) || !docIds.has(x.targetDocId)) viol.push('link dangling ' + x.id);
              const tk = new Map(sn2.tasks.map((x) => [x.id, x])); for (const x of sn2.documents) if (!x.deletedAt && x.taskId && tk.get(x.taskId)?.projectId !== x.projectId) viol.push('document task mismatch ' + x.id);
              for (const x of sn2.drafts) if (x.docId && (!docIds.has(x.docId) || sn2.documents.find((y) => y.id === x.docId).deletedAt)) viol.push('draft on missing document ' + x.id);
              if (JSON.stringify(sn2.drafts.map((x) => x.id.split('.').slice(2).join('.')).sort()) !== JSON.stringify([...M.drafts.keys()].sort())) viol.push('drafts differ from model');
              if (JSON.stringify([...new Set(sn2.endedDrafts.map((x) => x.id.split('.').slice(2).join('.')))].sort()) !== JSON.stringify([...M.ended].sort())) viol.push('endedDrafts differ from model');
              const encT = new TextEncoder(); let tot = 0; for (const sname of store.PORTABLE_STORES) for (const v of sn2[sname] ?? []) tot += encT.encode(JSON.stringify({ type: 'rec', store: sname, value: v })).length + 1; if (tot > store.MAX_TOTAL_BYTES) viol.push('total over contract ' + tot);
              if (viol.length) rec(i, 'independent stored-content check (references, drafts, ended, capacity)', [], viol.slice(0, 3)); }
          } catch (e) { rec(i, 'unexpected exception', 'none', String(e?.message ?? e)); }
        }
        if (fail) failures.push(fail);
      }
      return { failures: failures.slice(0, 3), total, kinds: [...kindsSeen].sort(), seeds: SEEDS.length };
    }, { SEEDS, OPS, db0, base });
    eq(out.failures, [], `P-01/02/06〜15 held for ${out.seeds} seeds × ${OPS} ops (${out.total} operations)`); assert(out.kinds.length >= 15, 'the operation mix covered the transition kinds: ' + out.kinds.join(','));
    return { seeds: out.seeds, opsPerSeed: OPS, operations: out.total, kinds: out.kinds.length, independentModel: true };
  });
}
