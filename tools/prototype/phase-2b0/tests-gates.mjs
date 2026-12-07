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
}
