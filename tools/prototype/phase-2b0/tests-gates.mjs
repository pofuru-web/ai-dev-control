// Phase 2B-0C: Gate 1〜3 の追加試験。Codex の反証条件の再現（順序を制御した試験）を含む。合成データのみ。
// 各試験は「修正前のコードで失敗し、修正後に成功する」ことを results/pre-fix/ に記録して確認する（pre: true の試験）。
export function register({ test, assert, eq }) {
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
      await new Promise((res) => setTimeout(res, 50)); now = 5000; release(); // 待機中に期限切れ
      await blocker; const res = await restoring; o.code = res.code ?? null; o.ok = res.ok;
      const st = await repo.state(); o.epoch = st.epoch - s0.epoch; o.docsAfter = (await store.run(repo.db, ['documents'], async (tx) => store.req(tx.objectStore('documents').count()), { mode: 'readonly' })).value;
      return o;
    }, db);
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
      o.leftover = (await indexedDB.databases()).some((d) => d.name === t2); o.retry = (await backup.restoreIntoFresh(t2, text)).ok;
      return o;
    }, { db, target });
    eq([r.winner, r.loserCode, r.unchanged], [true, 'target_exists', true], 'loser must not touch winner: ' + JSON.stringify(r));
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

  test('GT2a', [9], 'Gate2/B0R-03: 他文書から参照される文書の完全削除は既定で拒否され全ストア不変。許可した場合は墓標に参照元が残り整合', async (env) => {
    const { p } = await prep2(env); const db = env.uniq();
    const r = await p.evaluate(async (db) => {
      const { h, backup } = window.proto; await h.mk(db); const repo = h.repo(db); const o = {};
      const a = await h.doc(repo, 'ra'); await h.doc(repo, 'rb', { links: [{ kind: 'responds_to', targetDocId: a.value.docId, targetRevNo: 1 }] });
      const before = await window.__snap(db); o.refused = (await repo.deleteDocFull(a.value.docId)).code; o.refusedForce = (await repo.deleteDocFull(a.value.docId, { force: true })).code; o.unchanged = (await window.__snap(db)) === before;
      o.allowed = (await repo.deleteDocFull(a.value.docId, { allowReferenced: true })).ok; o.problems = (await repo.verifyAll()).map((x) => x.code);
      const doc = JSON.parse(await window.__snap(db)).documents.find((d) => d.id === a.value.docId); o.tombstone = doc.tombstone; o.rt = (await backup.validateBackup((await backup.exportBackup(repo.db)).text)).ok;
      return o;
    }, db);
    eq([r.refused, r.refusedForce, r.unchanged], ['referenced_by_links', 'referenced_by_links', true], 'referenced delete refused, nothing changed (force does not bypass references)');
    eq([r.allowed, r.problems, r.rt], [true, [], true], 'explicitly allowed deletion stays consistent and round-trips');
    assert(r.tombstone.referencedBy.length === 1 && r.tombstone.revisions[0].revNo === 1 && /^[0-9a-f]{64}$/.test(r.tombstone.revisions[0].contentHash) && r.tombstone.revisions[0].createdSeq > 0, 'tombstone keeps revNo/hash/createdSeq/references: ' + JSON.stringify(r.tombstone));
  });

  test('GT2b', [9], 'Gate2/B0R-04: 不正な墓標・リンク・承認イベントを含むバックアップは、ダイジェストが整合していても拒否（意味上の整合性検査。ハッシュ一致とは別）', async (env) => {
    const { p } = await prep2(env); const db = env.uniq(); await p.evaluate(redigestFn);
    const r = await p.evaluate(async (db) => {
      const { h, backup } = window.proto; await h.mk(db); const repo = h.repo(db); const o = {};
      const a = await h.doc(repo, 'ta'); await h.doc(repo, 'tb', { links: [{ kind: 'related', targetDocId: a.value.docId, targetRevNo: 1 }] }); const c = await h.doc(repo, 'tc');
      await repo.approve({ docId: c.value.docId, revNo: 1, opId: 'tap' }); await repo.deleteDocFull(c.value.docId, { force: true });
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
      await repo.saveDraft({ sessionId: 'cd', docId: a.value.docId, baseRevNo: 2, title: 'd', body: 'd' }); await repo.deleteDocFull(c.value.docId);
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

  test('GT2d', [3, 8], 'Gate2/B0R-05: 不正な旧版入力は書き込み前に拒否（schemaVersion・型・ID・所属・参照）。旧版の実パーサと判定が一致', async (env) => {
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
      const before = await window.__snap(db); o.staleNew = (await h.doc(stale, 'o2')).code; o.staleDraft = (await stale.saveDraft({ sessionId: 'x', title: 't', body: 'b' })).code; o.staleDelete = (await stale.deleteDocFull('doc_o1')).code;
      o.staleReplay = (await h.doc(stale, 'o1', { body: 'same' })).value?.replayed === true; // 記録済み操作の再照会は読み取りのみ
      o.staleUnchanged = (await window.__snap(db)) === before; return o;
    }, db);
    eq(r.same, [true, true, true], 'same op + same input is replayed, one document'); eq([r.diffInput, r.diffKind, r.approveOtherTarget], ['op_conflict', 'op_conflict', 'op_conflict'], 'same opId with different input/kind is refused');
    eq([r.queryUnknown, r.queryKnown, r.queryDidNotWrite], [null, 'doc.create', true], 'lookup is read-only and distinct from new operations'); eq(r.approveReplay, [true, true], 'approve replay');
    eq([r.staleNew, r.staleDraft, r.staleDelete, r.staleReplay, r.staleUnchanged], ['stale_epoch', 'stale_epoch', 'stale_epoch', true, true], 'old-generation operations cannot change the new generation: ' + JSON.stringify(r));
  });
}
