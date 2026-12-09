// Phase 2B-0C: Gate 1〜3 の追加試験。Codex の反証条件の再現（順序を制御した試験）を含む。合成データのみ。
// 各試験は「修正前のコードで失敗し、修正後に成功する」ことを results/pre-fix/ に記録して確認する（pre: true の試験）。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
export function register({ test, assert, eq, Unverified }) {
  /** 共通: 健全な合成 DB と、そのバックアップ文字列を作る（ページ内） */
  const SETUP = `
    window.__mkBackup = async (db) => { const { h, backup } = window.proto; await h.mk(db); const repo = h.repo(db);
      const a = await h.doc(repo, 'g1'); await h.doc(repo, 'g2', { links: [{ kind: 'responds_to', targetDocId: a.value.docId, targetRevNo: 1 }] });
      await repo.approve({ docId: a.value.docId, revNo: 1, opId: 'gap' }); return (await backup.exportBackup(repo.db)).text; };`;
  const prep = async (env) => { const c = await env.ctx(); const p = await env.page(c); await p.evaluate(SETUP + ';0'); return { c, p }; };

  test('GT1a', [6], 'Gate1/B0R-01: トランザクション待機中にリースが期限切れになった復元はコミットされない（順序制御の反証）', async (env) => {
    const { p } = await prep(env); const db = env.uniq();
    const r = await p.evaluate(async (db) => {
      const { backup, store, h } = window.proto; const text = await window.__mkBackup(db); const repo = h.repo(db); const o = {};
      let now = 0; repo.clock = () => now; const v = await backup.validateBackup(text);
      const s0 = await repo.state(); const confirmed = { epoch: s0.epoch, changeSeq: s0.changeSeq, draftSeq: s0.draftSeq };
      const L = await backup.acquireRestoreLease(repo, 'o1', { ttlMs: 1000 });
      // 別トランザクションが meta の書き込みを保持している間に復元を発行する（復元のトランザクションは待たされる）
      let release; const gate = new Promise((res) => { release = res; });
      const blocker = store.run(repo.db, ['meta'], async (tx) => { const m = tx.objectStore('meta'); let go = true; gate.then(() => { go = false; }); while (go) await store.req(m.get('state')); return true; });
      await new Promise((res) => setTimeout(res, 50));
      const restoring = backup.applyRestore(repo, v, { token: L.value.token, confirmed });
      await new Promise((res) => setTimeout(res, 50)); o.waitingBeforeRelease = (await Promise.race([restoring.then(() => 'done'), new Promise((res) => setTimeout(() => res('pending'), 20))])) === 'pending'; now = 5000; release(); // 待機中に期限切れ
      await blocker; const res = await restoring; o.code = res.code ?? null; o.ok = res.ok;
      const st = await repo.state(); o.epoch = st.epoch - s0.epoch; o.docsAfter = (await store.run(repo.db, ['documents'], async (tx) => store.req(tx.objectStore('documents').count()), { mode: 'readonly' })).value;
      return o;
    }, db);
    eq(r.waitingBeforeRelease, true, 'the restore transaction was really still waiting when the lease expired');
    eq([r.ok, r.code, r.epoch], [false, 'lease_lost', 0], 'expired-while-waiting restore must not commit: ' + JSON.stringify(r));
  });

  test('GT1b', [6], 'Gate1/B0R-02: 同名の隔離領域への並行復元で成功は最大 1 件', async (env) => {
    const { p } = await prep(env); const db = env.uniq(); const target = env.uniq() + '_iso';
    const r = await p.evaluate(async ({ db, target }) => {
      const { backup } = window.proto; const text = await window.__mkBackup(db);
      const rs = await Promise.all([backup.restoreIntoFresh(target, text), backup.restoreIntoFresh(target, text), backup.restoreIntoFresh(target, text)]);
      return rs.map((x) => (x.ok ? 'ok' : x.code));
    }, { db, target });
    assert(r.filter((x) => x === 'ok').length <= 1, 'at most one winner: ' + JSON.stringify(r)); assert(r.filter((x) => x === 'ok').length === 1, 'exactly one winner expected: ' + JSON.stringify(r));
  });

  test('GT1c', [6], 'Gate1/B0R-02: 敗者の失敗・終了・後処理は勝者のデータを変更しない／失敗した作成者だけが自分の領域を片付ける', async (env) => {
    const { p } = await prep(env); const db = env.uniq(); const target = env.uniq() + '_iso';
    const r = await p.evaluate(async ({ db, target }) => {
      const { backup, store } = window.proto; const text = await window.__mkBackup(db); const o = {};
      const dump = async (n) => { const d = await store.openDb(n, { create: false }); const x = await backup.exportBackup(d); d.close(); return x.text; };
      o.winner = (await backup.restoreIntoFresh(target, text)).ok; const before = await dump(target);
      // 敗者: 失敗を注入しても（後処理が走っても）勝者の領域を消さない
      o.loserCode = (await backup.restoreIntoFresh(target, text, { hooks: { failAt: 'after_puts' } })).code;
      o.unchanged = (await dump(target)) === before;
      // 作成者が失敗した場合は自分の領域だけを削除し、同名で再試行できる
      const t2 = target + '_b'; o.creatorFail = (await backup.restoreIntoFresh(t2, text, { hooks: { failAt: 'after_puts' } })).code;
      o.wrongTokenDeleted = await backup.deleteOwned(target, 'not-the-creator'); const wp = (await window.proto.catalog.physicalOf(target)) ?? target; o.winnerSurvives = (await indexedDB.databases()).some((d) => d.name === wp); // 所有者でない後処理は削除しない
      o.leftover = (await indexedDB.databases()).some((d) => d.name === t2); o.retry = (await backup.restoreIntoFresh(t2, text)).ok;
      return o;
    }, { db, target });
    eq([r.winner, r.loserCode, r.unchanged], [true, 'target_exists', true], 'loser must not touch winner: ' + JSON.stringify(r));
    eq([r.wrongTokenDeleted, r.winnerSurvives], [false, true], 'cleanup with a non-owner token never deletes the winner area (the loser itself returns early with target_exists)');
    eq([r.creatorFail, r.leftover, r.retry], ['injected_after_puts', false, true], 'creator cleans only its own area: ' + JSON.stringify(r));
  });

  test('GT1d', [6], 'Gate1/B0R-01: 確認時の epoch・changeSeq・draftSeq は必須（欠落・型違いは書き込み前に拒否）', async (env) => {
    const { p } = await prep(env); const db = env.uniq();
    const r = await p.evaluate(async (db) => {
      const { backup, h } = window.proto; const text = await window.__mkBackup(db); const repo = h.repo(db); const v = await backup.validateBackup(text);
      const s0 = await repo.state(); const o = {}; const full = { epoch: s0.epoch, changeSeq: s0.changeSeq, draftSeq: s0.draftSeq };
      const L = await backup.acquireRestoreLease(repo, 'o', { ttlMs: 60000 });
      for (const [k, c] of Object.entries({ none: undefined, noEpoch: { changeSeq: full.changeSeq, draftSeq: full.draftSeq }, noDraftSeq: { epoch: full.epoch, changeSeq: full.changeSeq }, strSeq: { ...full, changeSeq: String(full.changeSeq) }, wrongEpoch: { ...full, epoch: full.epoch + 7 } })) {
        let x; try { x = await backup.applyRestore(repo, v, { token: L.value.token, confirmed: c }); } catch (e) { x = { ok: false, code: 'threw:' + e.name }; } o[k] = x.ok ? 'ACCEPTED' : x.code;
      }
      o.stateIntact = (await repo.state()).epoch === s0.epoch; return o;
    }, db);
    eq(r, { none: 'confirmation_required', noEpoch: 'confirmation_required', noDraftSeq: 'confirmation_required', strSeq: 'confirmation_required', wrongEpoch: 'changed_since_confirmation', stateIntact: true }, 'confirmation tuple');
  });

  test('GT1e', [6, 12], 'Gate1: 失効後の通常保存は再開でき、失効した復元フラグは回収される（下書きは復元中も保存でき、確認後の下書きは復元を拒否させる）', async (env) => {
    const { p } = await prep(env); const db = env.uniq();
    const r = await p.evaluate(async (db) => {
      const { backup, h } = window.proto; const text = await window.__mkBackup(db); const repo = h.repo(db); const o = {};
      let now = 0; repo.clock = () => now; const v = await backup.validateBackup(text);
      const s0 = await repo.state(); const confirmed = { epoch: s0.epoch, changeSeq: s0.changeSeq, draftSeq: s0.draftSeq };
      const L = await backup.acquireRestoreLease(repo, 'o', { ttlMs: 1000 });
      o.duringRestoreNormal = (await repo.putEntity('agents', { id: 'ag2', name: 'x' })).code; o.duringRestoreDraft = (await repo.saveDraft({ sessionId: 'd1', title: 't', body: 'b' })).ok;
      o.staleApply = (await backup.applyRestore(repo, v, { token: L.value.token, confirmed })).code; // 下書き保存後は確認時と不一致
      now = 5000; const after = await repo.putEntity('agents', { id: 'ag3', name: 'y' }); o.afterExpiryNormal = after.ok;
      const st = await repo.state(); o.flagReclaimed = st.restore === null && st.lease === null; return o;
    }, db);
    eq(r, { duringRestoreNormal: 'restore_in_progress', duringRestoreDraft: true, staleApply: 'changed_since_confirmation', afterExpiryNormal: true, flagReclaimed: true }, 'policy');
  });

  // ---------------- Gate 2: 文書・履歴の保全 ----------------
  const SNAP = `
    window.__snap = async (db) => { const { store, h } = window.proto; const repo = h.repo(db);
      const r = await store.run(repo.db, store.ALL_STORES, async (tx) => { const o = {}; for (const n of store.ALL_STORES) o[n] = await store.req(tx.objectStore(n).getAll()); return o; }, { mode: 'readonly' }); return JSON.stringify(r.value); };
    const iso = '2026-01-01T00:00:00.000Z';
    window.__legacyJson = (over = {}) => JSON.stringify({ app: 'ai-dev-control', exportedAt: iso, data: { schemaVersion: 2,
      projects: [{ id: 'p1', name: 'P', status: 'active', createdAt: iso, updatedAt: iso }], agents: [{ id: 'a1', name: 'A', kind: 'other', roles: ['developer'] }],
      tasks: [{ id: 't1', projectId: 'p1', title: 'T', status: 'todo', links: {}, ownerApproved: false, createdAt: iso, updatedAt: iso }],
      workSessions: [{ id: 'w1', projectId: 'p1', agentId: 'a1', taskId: 't1', source: 'manual', durationMinutes: 30 }], ...over } });
    window.__mkLegacyRepo = async (db) => { const { h, migrate, legacy } = window.proto; await h.mk(db, { seed: false }); const repo = h.repo(db); const r = await migrate.importV01(repo, window.__legacyJson(), { legacy }); if (!r.ok) throw new Error('seed import failed ' + r.code); await repo.load(); return repo; };`;
  const prep2 = async (env) => { const c = await env.ctx(); const p = await env.page(c); await p.evaluate(SETUP + SNAP + ';0'); return { c, p }; };
  const redigestFn = `window.__redig = async (text, mut) => { const lines = text.split('\\n'); lines.pop(); const footer = JSON.parse(lines.pop()); const L = mut(lines); const b = L.join('\\n') + '\\n'; footer.sha256 = await window.proto.canon.sha256Hex(b); return b + JSON.stringify(footer) + '\\n'; };`;

  test('GT2a', [9], 'Gate2/B0R-03・2B-0D CR-M03: 他文書から参照される文書の完全削除は常に拒否され全ストア不変（allowReferenced は未確定仕様のため試作では受け付けない）。参照されない文書の削除は墓標が残り整合', async (env) => {
    const { p } = await prep2(env); const db = env.uniq();
    const r = await p.evaluate(async (db) => {
      const { h, backup } = window.proto; await h.mk(db); const repo = h.repo(db); const o = {};
      const a = await h.doc(repo, 'ra'); await h.doc(repo, 'rb', { links: [{ kind: 'responds_to', targetDocId: a.value.docId, targetRevNo: 1 }] });
      const before = await window.__snap(db); o.refused = (await repo.deleteDocFull(a.value.docId, { confirmed: await window.proto.h.conf(repo) })).code; o.refusedForce = (await repo.deleteDocFull(a.value.docId, { confirmed: await window.proto.h.conf(repo), force: true })).code; o.unchanged = (await window.__snap(db)) === before;
      o.allowed = (await repo.deleteDocFull(a.value.docId, { confirmed: await window.proto.h.conf(repo), allowReferenced: true })).code; o.stillUnchanged = (await window.__snap(db)) === before; // 2B-0D: 許可しても削除されない
      const free = await h.doc(repo, 'rfree'); o.freeDel = (await repo.deleteDocFull(free.value.docId, { confirmed: await window.proto.h.conf(repo) })).ok; o.problems = (await repo.verifyAll()).map((x) => x.code);
      const doc = JSON.parse(await window.__snap(db)).documents.find((d) => d.id === free.value.docId); o.tombstone = doc.tombstone; o.rt = (await backup.validateBackup((await backup.exportBackup(repo.db)).text)).ok;
      return o;
    }, db);
    eq([r.refused, r.refusedForce, r.unchanged], ['referenced_by_links', 'referenced_by_links', true], 'referenced delete refused, nothing changed (force does not bypass references)');
    eq([r.allowed, r.stillUnchanged, r.freeDel, r.problems, r.rt], ['allow_referenced_unsupported', true, true, [], true], 'allowReferenced is refused and changes nothing; an unreferenced deletion stays consistent and round-trips');
    assert(r.tombstone.referencedBy.length === 0 && r.tombstone.revisions[0].revNo === 1 && /^[0-9a-f]{64}$/.test(r.tombstone.revisions[0].contentHash) && r.tombstone.revisions[0].createdSeq > 0, 'tombstone keeps revNo/hash/createdSeq/references: ' + JSON.stringify(r.tombstone));
  });

  test('GT2b', [9], 'Gate2/B0R-04: 不正な墓標・リンク・承認イベントを含むバックアップは、ダイジェストが整合していても拒否（意味上の整合性検査。ハッシュ一致とは別）', async (env) => {
    const { p } = await prep2(env); const db = env.uniq(); await p.evaluate(redigestFn);
    const r = await p.evaluate(async (db) => {
      const { h, backup } = window.proto; await h.mk(db); const repo = h.repo(db); const o = {};
      const a = await h.doc(repo, 'ta'); await h.doc(repo, 'tb', { links: [{ kind: 'related', targetDocId: a.value.docId, targetRevNo: 1 }] }); const c = await h.doc(repo, 'tc');
      await repo.approve({ docId: c.value.docId, revNo: 1, opId: 'tap' }); await repo.deleteDocFull(c.value.docId, { confirmed: await window.proto.h.conf(repo), force: true });
      const text = (await backup.exportBackup(repo.db)).text; o.baseOk = (await backup.validateBackup(text)).ok;
      const edit = (store, pred, fn) => (L) => { const i = L.findIndex((l) => l.includes(`"store":"${store}"`) && pred(JSON.parse(l).value)); const rec = JSON.parse(L[i]); fn(rec.value); L[i] = JSON.stringify(rec); return L; };
      const cases = {
        tombstoneBadHash: edit('documents', (v) => v.tombstone, (v) => { v.tombstone.revisions[0].contentHash = 'zz'; }),
        tombstoneRevGap: edit('documents', (v) => v.tombstone, (v) => { v.tombstone.revisions[0].revNo = 3; }),
        tombstoneNoDate: edit('documents', (v) => v.tombstone, (v) => { v.deletedAt = 'x'; }),
        linkToMissingRevision: edit('links', () => true, (v) => { v.targetRevNo = 9; }),
        linkNotOlder: edit('links', () => true, (v) => { v.createdSeq = 1; }),
        approvalHashMismatchTombstone: edit('approvals', () => true, (v) => { v.contentHash = 'a'.repeat(64); }),
      };
      for (const [k, mut] of Object.entries(cases)) { const t = await window.__redig(text, mut); const v = await backup.validateBackup(t); o[k] = v.ok ? 'ACCEPTED' : v.code + ':' + [...new Set((v.detail ?? []).map((x) => x.code))].join(','); }
      return o;
    }, db);
    assert(r.baseOk, 'unmodified backup valid');
    for (const [k, want] of Object.entries({ tombstoneBadHash: 'tombstone_invalid_revision', tombstoneRevGap: 'tombstone_invalid_revision', tombstoneNoDate: 'tombstone_invalid_deletedAt', linkToMissingRevision: 'link_target_rev_missing', linkNotOlder: 'link_not_older', approvalHashMismatchTombstone: 'approval_tombstone_mismatch' })) assert(String(r[k]).startsWith('integrity:') && r[k].includes(want), `${k}: expected integrity/${want} got ${r[k]}`);
  });

  test('GT2c', [8, 9], 'Gate2: 正常な文書・改訂版・承認・リンク・墓標のバックアップ往復で全可搬ストアの値が一致。仕様上の変化（世代・採番・復元イベント）は別に検証', async (env) => {
    const { p } = await prep2(env); const db = env.uniq(); const iso = env.uniq() + '_rt';
    const r = await p.evaluate(async ({ db, iso }) => {
      const { h, backup, store } = window.proto; await h.mk(db); const repo = h.repo(db); const o = {};
      const a = await h.doc(repo, 'ca'); await h.doc(repo, 'cb', { links: [{ kind: 'responds_to', targetDocId: a.value.docId, targetRevNo: 1 }] }); const c = await h.doc(repo, 'cc');
      await repo.approve({ docId: a.value.docId, revNo: 1, opId: 'cap' }); await repo.reviseDoc({ docId: a.value.docId, expectedLatestRevNo: 1, title: 'v2', body: 'v2', opId: 'crv' });
      await repo.saveDraft({ sessionId: 'cd', docId: a.value.docId, baseRevNo: 2, title: 'd', body: 'd' }); await repo.deleteDocFull(c.value.docId, { confirmed: await window.proto.h.conf(repo) });
      const ex = await backup.exportBackup(repo.db); o.restoredFresh = (await backup.restoreIntoFresh(iso, ex.text)).ok;
      const d2 = await store.openDb(iso, { create: false }); const norm = async (d) => { const x = await store.run(d, backup.PORTABLE, async (tx) => { const m = {}; for (const n of backup.PORTABLE) m[n] = JSON.stringify((await store.req(tx.objectStore(n).getAll())).sort((u, v) => (JSON.stringify(u) < JSON.stringify(v) ? -1 : 1))); return m; }, { mode: 'readonly' }); return x.value; };
      const A = await norm(repo.db), B = await norm(d2); o.diffStores = backup.PORTABLE.filter((n) => A[n] !== B[n]); d2.close();
      // 同じ DB への復元（置換）: 仕様上の変化だけが起きる
      const v = await backup.validateBackup(ex.text); const s0 = await repo.state(); const L = await backup.acquireRestoreLease(repo, 'rt', { ttlMs: 60000 });
      const ap = await backup.applyRestore(repo, v, { token: L.value.token, confirmed: { epoch: s0.epoch, changeSeq: s0.changeSeq, draftSeq: s0.draftSeq } }); o.applied = ap.ok;
      const s1 = await repo.state(); const C = await norm(repo.db); o.expected = { epochUp: s1.epoch === s0.epoch + 1, changeSeqUp: s1.changeSeq > s0.changeSeq, draftSeqUp: s1.draftSeq > s0.draftSeq, flagsCleared: s1.lease === null && s1.restore === null };
      o.diffAfterApply = backup.PORTABLE.filter((n) => A[n] !== C[n]); o.problems = (await repo.verifyAll()).map((x) => x.code);
      return o;
    }, { db, iso });
    eq([r.restoredFresh, r.diffStores], [true, []], 'fresh-area round trip: all portable stores identical');
    eq([r.applied, r.diffAfterApply.filter((n) => n !== 'events' && n !== 'counters'), r.problems], [true, [], []], 'in-place restore: only events (restore row) / counters (high-water) may differ');
    eq(r.expected, { epochUp: true, changeSeqUp: true, draftSeqUp: true, flagsCleared: true }, 'spec-mandated changes happened');
  });

  test('GT2d', [3, 8], 'Gate2/B0R-05: 不正な旧版入力は書き込み前に拒否（schemaVersion・型・ID・所属・参照）。拒否は旧版の実パーサ経由（正常入力のみ受理）', async (env) => {
    env.requireLegacy();
    const { p } = await prep2(env); const db = env.uniq();
    const r = await p.evaluate(async (db) => {
      const { h, migrate, legacy } = window.proto; if (!legacy) return { noLegacy: true }; await h.mk(db, { seed: false }); const repo = h.repo(db); const o = { cases: {} };
      const base = JSON.parse(window.__legacyJson());
      const mut = (f) => { const j = JSON.parse(JSON.stringify(base)); f(j.data); return JSON.stringify(j); };
      const cases = {
        valid: window.__legacyJson(),
        schema3: mut((d) => { d.schemaVersion = 3; }), schemaString: mut((d) => { d.schemaVersion = '2'; }), schemaMissing: mut((d) => { delete d.schemaVersion; }),
        projectNoStatus: mut((d) => { delete d.projects[0].status; }), nameNumber: mut((d) => { d.projects[0].name = 5; }), dupProject: mut((d) => { d.projects.push({ ...d.projects[0] }); }),
        taskDangling: mut((d) => { d.tasks[0].projectId = 'nope'; }), wsDanglingAgent: mut((d) => { d.workSessions[0].agentId = 'ghost'; }), wsTaskOtherProject: mut((d) => { d.projects.push({ ...d.projects[0], id: 'p2' }); d.workSessions[0].projectId = 'p2'; }),
        agentNoRoles: mut((d) => { d.agents[0].roles = []; }), approvedWithoutDone: mut((d) => { d.tasks[0].ownerApproved = true; }),
        notArray: mut((d) => { d.tasks = {}; }),
      };
      for (const [k, t] of Object.entries(cases)) { const mine = await migrate.parseV01(t, { legacy }); const theirs = legacy.parseBackup(t); o.cases[k] = { mine: mine.ok, legacy: theirs.ok, code: mine.code ?? null }; }
      const before = await window.__snap(db); for (const [k, t] of Object.entries(cases)) if (k !== 'valid') await migrate.importV01(repo, t, { legacy }); o.unchanged = (await window.__snap(db)) === before;
      return o;
    }, db);
    assert(!r.noLegacy, 'legacy oracle available'); eq(r.unchanged, true, 'rejected inputs leave all stores unchanged');
    const accepted = Object.entries(r.cases).filter(([, v]) => v.mine).map(([k]) => k); eq(accepted, ['valid'], 'only the valid input is accepted: ' + JSON.stringify(r.cases));
    const disagreeing = Object.entries(r.cases).filter(([k, v]) => k !== 'schemaString' && k !== 'schemaMissing' && v.mine !== v.legacy).map(([k]) => k); eq(disagreeing, [], 'verdict equals the real v0.1 parser (schemaVersion-string/missing are stricter than legacy by design)');
  });

  test('GT2e', [4], 'Gate2/R-b: 互換ファイルは旧版の許可項目だけを出力し、旧版の実パーサ（メモリ上）が受理する。旧版の保存領域には何も書かない', async (env) => {
    env.requireLegacy();
    const { p } = await prep2(env); const db = env.uniq();
    const r = await p.evaluate(async (db) => {
      const { h, migrate, legacy, store } = window.proto; const repo = await window.__mkLegacyRepo(db); const o = {};
      const lsBefore = JSON.stringify(Object.entries(localStorage));
      // 新側の追加項目を管理データに混ぜ、さらに文書・承認も作る（どれも互換ファイルに出てはならない）
      await repo.load(); await repo.putEntity('projects', { id: 'p1', name: 'P', status: 'active', createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z', handoverProfile: 'x', secretNote: 'y' });
      await h.doc(repo, 'rb1'); const c = await migrate.buildCompatFile(repo, { legacy }); o.ok = c.ok; const j = JSON.parse(c.text ?? '{}');
      o.keys = Object.keys(j.data ?? {}).sort(); o.projectKeys = Object.keys(j.data?.projects?.[0] ?? {}).sort(); o.legacyAccepts = legacy.parseBackup(c.text ?? '').ok;
      o.noLegacy = (await migrate.buildCompatFile(repo, {})).code;
      o.lsUnchanged = JSON.stringify(Object.entries(localStorage)) === lsBefore; o.lsAdcKeys = Object.keys(localStorage).filter((k) => k.startsWith('adc:')).length;
      o.invalid = (await (async () => { await store.run(repo.db, ['projects'], async (tx) => { await store.req(tx.objectStore('projects').put({ id: 'bad', name: 'x' })); }); return (await migrate.buildCompatFile(repo, { legacy })).code; })());
      return o;
    }, db);
    eq([r.ok, r.legacyAccepts], [true, true], 'compat file accepted by the real v0.1 parser in memory');
    eq(r.keys, ['agents', 'projects', 'schemaVersion', 'tasks', 'workSessions'], 'only managed-data keys'); assert(!r.projectKeys.includes('handoverProfile') && !r.projectKeys.includes('secretNote'), 'unknown fields stripped: ' + r.projectKeys);
    eq([r.noLegacy, r.invalid, r.lsUnchanged, r.lsAdcKeys], ['legacy_parser_unavailable', 'legacy_invalid', true, 0], 'safe default without parser; invalid entity not emitted; no storage written');
  });

  test('GT2f', [9], 'Gate2/B0R-05: 操作 ID を種別・入力指紋・世代に結び付ける（同一再試行は二重作成なし／入力違い・種別違いは拒否／照会は新規操作と別／古い世代は新世代を変更しない）', async (env) => {
    const { p } = await prep2(env); const db = env.uniq();
    const r = await p.evaluate(async (db) => {
      const { h, backup } = window.proto; await h.mk(db); const repo = h.repo(db); const o = {};
      const a1 = await h.doc(repo, 'o1', { body: 'same' }); const a2 = await h.doc(repo, 'o1', { body: 'same' });
      o.same = [a1.ok, a2.value?.replayed === true, a1.value.docNo === a2.value.docNo];
      o.diffInput = (await h.doc(repo, 'o1', { body: 'DIFFERENT' })).code; o.diffKind = (await repo.approve({ docId: 'doc_o1', revNo: 1, opId: 'o1' })).code;
      const s0 = await repo.state(); o.queryUnknown = await repo.opResult('never'); o.queryKnown = (await repo.opResult('o1'))?.kind; o.queryDidNotWrite = (await repo.state()).changeSeq === s0.changeSeq;
      const ok2 = await repo.approve({ docId: 'doc_o1', revNo: 1, opId: 'ap1' }); const rp = await repo.approve({ docId: 'doc_o1', revNo: 1, opId: 'ap1' }); o.approveReplay = [ok2.ok, rp.value?.replayed === true];
      o.approveOtherTarget = (await repo.revoke({ docId: 'doc_o1', revNo: 1, approvalId: 'ap_ap1', opId: 'ap1' })).code; // 同じ opId で別操作
      // 世代: 別タブ相当の古い ctx
      const stale = new window.proto.store.Repo(repo.db); await stale.load();
      const text = (await backup.exportBackup(repo.db)).text; const v = await backup.validateBackup(text); const s1 = await repo.state(); const L = await backup.acquireRestoreLease(repo, 'g', { ttlMs: 60000 });
      await backup.applyRestore(repo, v, { token: L.value.token, confirmed: { epoch: s1.epoch, changeSeq: s1.changeSeq, draftSeq: s1.draftSeq } });
      const before = await window.__snap(db); o.staleNew = (await h.doc(stale, 'o2')).code; o.staleDraft = (await stale.saveDraft({ sessionId: 'x', title: 't', body: 'b' })).code; o.staleDelete = (await stale.deleteDocFull('doc_o1', { confirmed: await h.conf(stale) })).code;
      o.staleReplay = (await h.doc(stale, 'o1', { body: 'same' })).code; o.staleQuery = (await stale.opResult('o1'))?.kind ?? null; // 2B-0E S-01: 旧世代の書き込み API による再送は世代検査で拒否し、過去の結果は読み取り専用の照会 API で参照する
      o.staleUnchanged = (await window.__snap(db)) === before; return o;
    }, db);
    eq(r.same, [true, true, true], 'same op + same input is replayed, one document'); eq([r.diffInput, r.diffKind, r.approveOtherTarget], ['op_conflict', 'op_conflict', 'op_conflict'], 'same opId with different input/kind is refused');
    eq([r.queryUnknown, r.queryKnown, r.queryDidNotWrite], [null, 'doc.create', true], 'lookup is read-only and distinct from new operations'); eq(r.approveReplay, [true, true], 'approve replay');
    eq([r.staleNew, r.staleDraft, r.staleDelete, r.staleReplay, r.staleQuery, r.staleUnchanged], ['stale_epoch', 'stale_epoch', 'stale_epoch', 'stale_epoch', 'doc.create', true], 'old-generation operations cannot change the new generation: ' + JSON.stringify(r));
  });

  test('GT2g', [9], 'Gate2: 承認と取り消しの別タブ競合（並行は観測した 1 順序、両順序は逐次に固定して検証）、リンク行・承認行の直接改変の検出', async (env) => {
    const c = await env.ctx(); const p1 = await env.page(c), p2 = await env.page(c); await p1.evaluate(SETUP + SNAP + ';0'); const db = env.uniq();
    await p1.evaluate(async (db) => { const { h } = window.proto; await h.mk(db); await h.doc(h.repo(db), 'rc'); await h.repo(db).approve({ docId: 'doc_rc', revNo: 1, opId: 'ap0' }); }, db);
    await p2.evaluate((db) => window.proto.h.mk(db, { seed: false }), db);
    const both = await Promise.all([p1.evaluate((db) => window.proto.h.repo(db).revoke({ docId: 'doc_rc', revNo: 1, approvalId: 'ap_ap0', opId: 'rv1' }), db), p2.evaluate((db) => window.proto.h.repo(db).approve({ docId: 'doc_rc', revNo: 1, opId: 'ap2' }), db)]);
    assert(both[0].ok, 'revoke of the active approval always succeeds: ' + JSON.stringify(both)); // 並行は 1 つの順序しか観測できないため、両順序は下で逐次に固定して検証する
    const r = await p1.evaluate(async (db) => { const { h, store } = window.proto; const repo = h.repo(db); const o = { afterRace: (await repo.verifyAll()).map((x) => x.code) };
      await h.doc(repo, 'rx'); await repo.approve({ docId: 'doc_rx', revNo: 1, opId: 'rx1' }); o.orderApproveFirst = [(await repo.approve({ docId: 'doc_rx', revNo: 1, opId: 'rx2' })).code, (await repo.revoke({ docId: 'doc_rx', revNo: 1, approvalId: 'ap_rx1', opId: 'rx3' })).ok]; // 承認が先: 二重承認は拒否、取り消しは成功
      await h.doc(repo, 'ry'); await repo.approve({ docId: 'doc_ry', revNo: 1, opId: 'ry1' }); await repo.revoke({ docId: 'doc_ry', revNo: 1, approvalId: 'ap_ry1', opId: 'ry2' }); o.orderRevokeFirst = (await repo.approve({ docId: 'doc_ry', revNo: 1, opId: 'ry3' })).ok; // 取り消しが先: 再承認は成功
      await h.doc(repo, 'rd'); await h.doc(repo, 'rd2', { links: [{ kind: 'related', targetDocId: 'doc_rd', targetRevNo: 1 }] }); await repo.approve({ docId: 'doc_rd', revNo: 1, opId: 'apd' });
      await store.run(repo.db, ['links'], async (tx) => { const l = (await store.req(tx.objectStore('links').getAll())).find((x) => x.docId === 'doc_rd2'); l.targetRevNo = 7; await store.req(tx.objectStore('links').put(l)); });
      o.linkTamper = (await repo.verifyAll()).map((x) => x.code);
      await store.run(repo.db, ['links'], async (tx) => { const l = (await store.req(tx.objectStore('links').getAll())).find((x) => x.docId === 'doc_rd2'); l.targetRevNo = 1; await store.req(tx.objectStore('links').put(l)); });
      await store.run(repo.db, ['approvals'], async (tx) => { const a = (await store.req(tx.objectStore('approvals').getAll())).find((x) => x.id === 'ap_apd'); a.contentHash = 'f'.repeat(64); await store.req(tx.objectStore('approvals').put(a)); });
      o.approvalTamper = (await repo.verifyAll()).map((x) => x.code); return o; }, db);
    eq(r.afterRace, [], 'consistent after racing approve/revoke'); eq([r.orderApproveFirst, r.orderRevokeFirst], [['approval_double_approve', true], true], 'both orders, fixed sequentially: ' + JSON.stringify([r.orderApproveFirst, r.orderRevokeFirst])); assert(r.linkTamper.includes('link_target_rev_missing'), 'link row tamper detected: ' + r.linkTamper); assert(r.approvalTamper.includes('approval_hash_mismatch'), 'approval row tamper detected: ' + r.approvalTamper);
    return { raceResults: both.map((x) => (x.ok ? 'ok' : x.code)), note: '悪意ある全データ（版・承認・リンクを整合的に）書き換える攻撃は対象外' };
  });

  // ---------------- Gate 3: 容量・メモリ不足 ----------------
  const HEAP_MIB = 128; const BUDGET = HEAP_MIB * 1024 * 1024; // V8 ヒープ上限と同じ値を予算として使う（予算＝この試験でのブラウザ処理に許す最大ピークの仮定）
  const SEEDER = `window.__seedMB = async (db, mb) => { const { h } = window.proto; window.proto.store.testOnly.measurementMode(true); await h.mk(db); const repo = h.repo(db); const rnd = () => { let s = ''; const a = new Uint8Array(65536); crypto.getRandomValues(a); for (let j = 0; j < a.length; j++) s += String.fromCharCode(33 + (a[j] % 90)); return s.repeat(8).slice(0, 500000); }; for (let i = 0; i < mb * 2; i++) { const x = await h.doc(repo, 'x' + i, { body: rnd() + i }); if (!x.ok) throw new Error('seed ' + x.code); } };`;

  test('GT3a', [7], 'Gate3/B0R-08: クォータ上書き（CDP）で書き込みを失敗させ、失敗直前・直後の全ストアが一致。適用した制限・使用量・ホスト空き容量を記録。例外種別を区別（制限が適用できなければ未検証）', async (env) => {
    const results = [];
    for (const mib of [8, 16, 32]) {
      const ctx = await env.ctx(); const page = await env.page(ctx); const cdp = await ctx.newCDPSession(page); const origin = new URL(page.url()).origin; const db = env.uniq();
      await page.evaluate(SNAP);
      const before = await page.evaluate(async () => (await navigator.storage.estimate()).quota);
      await cdp.send('Storage.overrideQuotaForOrigin', { origin, quotaSize: mib * 1024 * 1024 });
      const applied = await page.evaluate(async () => (await navigator.storage.estimate()).quota);
      const free = fs.statfsSync(os.tmpdir()); const hostFreeBytes = free.bavail * free.bsize;
      const r = await page.evaluate(async (db) => {
        const { h } = window.proto; window.proto.store.testOnly.measurementMode(true); /* 環境のクォータ失敗を測る試験: アプリの総量上限（capacity_exceeded）が先に働かないよう測定モードで実施 */ await h.mk(db); const repo = h.repo(db); const o = { committed: 0, failure: null };
        const rnd = (n) => { let s = ''; const a = new Uint8Array(65536); while (s.length < n) { crypto.getRandomValues(a); for (let j = 0; j < a.length; j++) s += String.fromCharCode(33 + (a[j] % 90)); } return s.slice(0, n); };
        for (let i = 0; i < 80; i++) {
          const pre = await window.__snap(db); const preHash = await window.proto.canon.sha256Hex(pre); const body = rnd(1_000_000); let x;
          try { x = await h.doc(repo, 'q' + i, { body }); } catch (e) { o.failure = { thrown: e.name, message: e.message }; o.sameAfter = false; break; }
          if (!x.ok) { const post = await window.__snap(db); o.failure = { code: x.code, errName: x.error?.name ?? null }; o.sameAfter = (await window.proto.canon.sha256Hex(post)) === preHash; o.failedOp = 'q' + i; o.failedOpRecorded = !!(await repo.opResult('q' + i)); break; }
          o.committed++;
        }
        o.problems = (await repo.verifyAll()).length; o.usage = (await navigator.storage.estimate()).usage; return o;
      }, db);
      if (!r.failure) { results.push({ limitMiB: mib, unverified: `wrote ${r.committed} MB without failure under quota ${mib} MiB`, estimateQuota: applied }); continue; }
      // estimate() が上書き値を反映しない場合があるため、制限の作用は「実際の失敗」で確認する（失敗が起きなければ未検証）。
      if (r.committed * 1_000_000 > mib * 1024 * 1024 * 1.05) { results.push({ limitMiB: mib, unverified: `committed ${r.committed} MB exceeds the requested ${mib} MiB: override not effective`, estimateQuota: applied }); continue; }
      results.push({ limitMiB: mib, requestedQuotaBytes: mib * 1024 * 1024, estimateQuotaAfterOverride: applied, defaultQuotaBytes: before, hostFreeBytes, ...r });
    }
    const control = await (async () => { const page = await env.page(await env.ctx()); const db = env.uniq(); return page.evaluate(async (db) => { const { h } = window.proto; window.proto.store.testOnly.measurementMode(true); await h.mk(db); let ok = 0; for (let i = 0; i < 45; i++) if ((await h.doc(h.repo(db), 'c' + i, { body: 'y'.repeat(1_000_000) + i })).ok) ok++; return ok; }, db); })();
    eq(control, 45, 'control (no override) writes all 45 MB, more than the largest limit (32 MiB)');
    const bad = results.filter((r) => !r.unverified && !(r.failure.errName === 'QuotaExceededError' && r.sameAfter === true && r.problems === 0 && r.failedOpRecorded === false));
    eq(bad, [], 'every applied limit must fail with QuotaExceededError, with identical stores before/after and no recorded op for the failed write (other exceptions are failures, not successes)');
    const unver = results.filter((r) => r.unverified); if (unver.length) throw new Unverified(`${unver.length}/${results.length} 条件で制限を適用できなかった/失敗を再現できなかった: ${unver[0].unverified}`);
    return { method: 'CDP Storage.overrideQuotaForOrigin（権限昇格・システム設定変更なし）', control: { written: control }, limits: results, notApplied: '実ディスクの枯渇（ENOSPC）は再現していない（tmpfs の mount は特権操作のため使用しない）。電源断・OS 強制終了は未検証' };
  });

  test('GT3b', [10], 'Gate3/B0R-07: V8 ヒープ 128MiB で予算直下は完了、予算直上は既存 DB の変更前に拒否（書き出し・取り込み・復元）。バイト数で判定', async (env) => {
    const c = await env.chromium.launch({ executablePath: env.exe, args: ['--no-sandbox', `--js-flags=--max-old-space-size=${HEAP_MIB}`] });
    try {
      const page = await (await c.newContext()).newPage(); let crashed = false; page.on('crash', () => { crashed = true; }); await page.goto(env.pageUrl(env.A)); await page.waitForFunction(() => window.proto?.ready);
      await page.evaluate(SEEDER);
      const U = env.uniq(), O = env.uniq();
      const r = await page.evaluate(async ({ U, O, BUDGET }) => {
        const { backup, h, store } = window.proto; const o = {};
        const count = async (db) => (await store.run(db, ['documents', 'meta'], async (tx) => ({ d: await store.req(tx.objectStore('documents').count()), s: (await store.req(tx.objectStore('meta').get('state'))).changeSeq }), { mode: 'readonly' })).value;
        // 書き出し: 約 40MB（推定×3 が予算の 92%）と約 48MB（同 110%）
        await window.__seedMB(U, 40); await window.__seedMB(O, 48);
        const ru = await backup.exportBackup(h.repo(U).db, { budgetBytes: BUDGET }); o.exportUnder = { ok: ru.ok, bytes: ru.text?.length, ratio: 3 * ru.text?.length / BUDGET }; delete ru.text;
        const beforeO = await count(h.repo(O).db); const ro = await backup.exportBackup(h.repo(O).db, { budgetBytes: BUDGET }); o.exportOver = ro.code; o.overUnchanged = JSON.stringify(await count(h.repo(O).db)) === JSON.stringify(beforeO);
        return o;
      }, { U, O, BUDGET });
      eq([r.exportUnder.ok, r.exportOver, r.overUnchanged, crashed], [true, 'over_budget', true, false], 'export under/over budget (no crash): ' + JSON.stringify(r));
      assert(r.exportUnder.ratio > 0.8 && r.exportUnder.ratio <= 1, 'under-budget case is close to the budget (ratio ' + r.exportUnder.ratio.toFixed(2) + ')');
      // 取り込み・復元: 約 18MB（×6 が予算の 83%）と約 24MB（同 110%）。バイト列（Uint8Array）から検証する
      const I18 = env.uniq(), I24 = env.uniq();
      const r2 = await page.evaluate(async ({ I18, I24, BUDGET }) => {
        const { backup, h } = window.proto; const o = {};
        await window.__seedMB(I18, 18); const e18 = await backup.exportBackup(h.repo(I18).db); const b18 = new TextEncoder().encode(e18.text); delete e18.text;
        await window.__seedMB(I24, 24); const e24 = await backup.exportBackup(h.repo(I24).db); const b24 = new TextEncoder().encode(e24.text); delete e24.text;
        o.bytes = [b18.length, b24.length]; o.ratios = [6 * b18.length / BUDGET, 6 * b24.length / BUDGET];
        const t24 = 'tgt24_' + Math.random().toString(36).slice(2); const v24 = await backup.validateBackupBytes(b24, backup.LIMITS, { budgetBytes: BUDGET }); o.over = v24.code;
        const res24 = await backup.restoreIntoFresh(t24, b24, { budgetBytes: BUDGET }); o.overRestore = res24.code; o.overCreatedDb = (await indexedDB.databases()).some((d) => d.name === t24);
        const t18 = 'tgt18_' + Math.random().toString(36).slice(2); const v18 = await backup.validateBackupBytes(b18, backup.LIMITS, { budgetBytes: BUDGET }); o.under = v18.ok; const res18 = await backup.restoreIntoFresh(t18, b18, { budgetBytes: BUDGET }); o.underRestore = res18.ok;
        return o;
      }, { I18, I24, BUDGET });
      eq([r2.over, r2.overRestore, r2.overCreatedDb, r2.under, r2.underRestore, crashed], ['over_budget', 'over_budget', false, true, true, false], 'import/restore under/over budget: ' + JSON.stringify(r2));
      assert(r2.ratios[0] > 0.7 && r2.ratios[0] <= 1 && r2.ratios[1] > 1, 'import cases bracket the budget: ' + r2.ratios);
      return { heapLimitMiB: HEAP_MIB, budgetBytes: BUDGET, factors: { export: 3, import: 6 }, exportUnder: r.exportUnder, exportOver: r.exportOver, importBytes: r2.bytes, importRatios: r2.ratios,
        measured: 'V8 ヒープ上限のみ制御。ブラウザ全体（GPU・レンダラ・IDB バックエンド）のピークメモリは測定できていない', note: '係数は ASCII の最悪ケース。日本語本文（V8 内 2 バイト/文字・UTF-8 3 バイト）の実測は未実施。分割（ストリーミング）処理は未実装で、入力制限（予算ゲート）で代替' };
    } finally { await c.close(); }
  });

  test('GT3c', [10], 'Gate3/B0R-07: 取消・例外後に既存データが保全される（検証中の取消・復元トランザクション中の取消・書き出しの取消）', async (env) => {
    const { p } = await prep2(env); const db = env.uniq(); const tgt = env.uniq() + '_c';
    const r = await p.evaluate(async ({ db, tgt }) => {
      const { h, backup, store } = window.proto; await h.mk(db); const repo = h.repo(db); const o = {};
      for (let i = 0; i < 700; i++) await h.doc(repo, 'k' + i, { body: 'b' + i });
      const ex = await backup.exportBackup(repo.db); const text = ex.text;
      const c1 = new AbortController(); setTimeout(() => c1.abort(), 0); o.validateCancel = (await backup.validateBackup(text, backup.LIMITS, { signal: c1.signal })).code;
      const c0 = new AbortController(); c0.abort(); o.exportCancel = (await backup.exportBackup(repo.db, { signal: c0.signal })).code; o.bytesCancel = (await backup.validateBackupBytes(new TextEncoder().encode(text), backup.LIMITS, { signal: c0.signal })).code;
      const before = await window.__snap(db); const s0 = await repo.state(); const confirmed = { epoch: s0.epoch, changeSeq: s0.changeSeq, draftSeq: s0.draftSeq };
      const v = await backup.validateBackup(text); const L = await backup.acquireRestoreLease(repo, 'c', { ttlMs: 60000 });
      const c2 = new AbortController(); const ap = await backup.applyRestore(repo, v, { token: L.value.token, confirmed, signal: c2.signal, hooks: { afterPuts: () => { c2.abort(); } } }); o.restoreCancel = ap.code;
      const st = await repo.state(); o.afterCancelState = { epochSame: st.epoch === s0.epoch, leaseKept: !!st.lease }; await backup.releaseRestoreLease(repo, L.value.token);
      const afterSnap = JSON.parse(await window.__snap(db)), beforeSnap = JSON.parse(before); delete afterSnap.meta; delete beforeSnap.meta; // meta はリース操作で変わるため除く。他の全ストアを比較
      o.dataUnchanged = JSON.stringify(afterSnap) === JSON.stringify(beforeSnap) && (await repo.verifyAll()).length === 0;
      const c3 = new AbortController(); const fr = await backup.restoreIntoFresh(tgt, v, { signal: c3.signal, hooks: { afterPuts: () => { c3.abort(); } } }); o.freshCancel = fr.code; o.freshLeft = (await indexedDB.databases()).some((d) => d.name === tgt); // トランザクション中の取消
      o.afterAll = (await repo.putEntity('agents', { id: 'agx', name: 'x' })).code; void store;
      return o;
    }, { db, tgt });
    eq([r.validateCancel, r.exportCancel, r.bytesCancel], ['cancelled', 'cancelled', 'cancelled'], 'cancellation before/during validation and export');
    eq([r.restoreCancel, r.afterCancelState.epochSame, r.dataUnchanged], ['cancelled', true, true], 'restore cancelled inside the transaction leaves existing data untouched: ' + JSON.stringify(r));
    eq([r.freshCancel, r.freshLeft, r.afterAll], ['cancelled', false, null], 'cancelled fresh restore leaves no area; normal saves still work');
  });

  test('GT3d', [10], 'Gate3/B0R-08: 不明な試験名・0 件実行（全選択が not_run）は失敗（終了コード 3）。Playwright の待機は予定と実測を区別して記録する', async (env) => {
    const run = (args) => spawnSync(process.execPath, [path.join(path.dirname(fileURLToPath(import.meta.url)), 'run.mjs'), ...args], { encoding: 'utf8' });
    eq(run(['NO_SUCH_TEST_ID']).status, 3, 'unknown test id must fail');
    eq(run(['V1']).status, 3, 'selecting only deferred (not-run) tests means zero executed, which must fail');
    const page = await env.page(await env.ctx()); await env.wait(page, 120, 'GT3d demonstration');
    const e = env.waits.at(-1); assert(e.plannedMs === 120 && Number.isFinite(e.measuredMs) && e.measuredMs >= 100, 'planned and measured are recorded separately: ' + JSON.stringify(e)); // 記録の形式の確認（実測は Playwright の待機のみ。ページ内の setTimeout は対象外）
    return { lastWait: e };
  });
}
