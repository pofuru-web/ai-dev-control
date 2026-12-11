// Phase 2B-0E: 別系統の Codex 独立レビュー（DR2-*）への対応試験。合成データのみ。
// 取消・公開・コミットは、固定時間の待機ではなく観測可能な実行境界（フックへの到達、先行トランザクションの保持、完了の確認）で順序を制御する。
// トランザクション内で呼ぶ試験用フック（afterPuts・beforeCommit）は同期関数に限る。外部の非同期待ちを挟むと自動コミットされるため（DR2-H01）。
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { SETUP } from './tests-2b0d.mjs';
import { missingRequired } from './gate.mjs';
export function register({ test, assert, eq }) {
  const HELP = `
    window.__ctxFor = async (name) => { const { backup } = window.proto; const repo = await window.__openRepo(name); const s0 = await repo.state();
      const L = await backup.acquireRestoreLease(repo, 'o', { ttlMs: 60000 }); const conf = { epoch: s0.epoch, changeSeq: s0.changeSeq, draftSeq: s0.draftSeq };
      return { repo, token: L.value.token, conf, snap0: await window.__snapAll(name), epoch0: s0.epoch }; };
    window.__blocker = () => { const { store } = window.proto; let release; const gate = new Promise((r) => { release = r; }); let started; const startedP = new Promise((r) => { started = r; });
      return { gate, release, startedP, started, hold: (db) => store.run(db, ['meta'], async (tx) => { const m = tx.objectStore('meta'); let go = true; gate.then(() => { go = false; }); await store.req(m.get('state')); started(); while (go) await store.req(m.get('state')); return true; }) }; };
    window.__gone = async (name) => { for (let i = 0; i < 60 && (await window.__exists(name)); i++) await new Promise((r) => setTimeout(r, 50)); return !(await window.__exists(name)); };`;
  const prep = async (env) => { const c = await env.ctx(); const p = await env.page(c); await p.evaluate(SETUP + HELP + ';0'); return { c, p }; };

  // ===================== DR2-H01: 復元取消時の部分コミット =====================
  test('EH01a', [6], '2B-0E DR2-H01: 報告された反例の操作順（待機フック→読み取り完了→取消）を applyRestore に与えても部分コミットを ok:true で返さない（非同期フックは書き込み前に拒否）。run() 単体では、早期コミットを人工的に作り、検出と報告を確認する', async (env) => {
    const { p } = await prep(env); const db = env.uniq();
    const r = await p.evaluate(async (db) => {
      const { backup, store } = window.proto; const text = await window.__mkBackup(db); const o = {};
      const c = await window.__ctxFor(db); let release; const gate = new Promise((res) => { release = res; }); let reached; const reachedP = new Promise((res) => { reached = res; }); const ac = new AbortController();
      // 反例: afterPuts で外部の待機を挟み、後続の読み取りの完了を確認してから取り消す
      const restoring = backup.applyRestore(c.repo, text, { token: c.token, confirmed: c.conf, signal: ac.signal, hooks: { afterPuts: async () => { reached(); await gate; } } });
      await reachedP; o.readDone = (await store.run(c.repo.db, ['projects', 'meta'], async (tx) => store.req(tx.objectStore('projects').getAll()), { mode: 'readonly' })).ok;
      ac.abort(); release(); const res = await restoring; o.result = { ok: res.ok, code: res.code ?? null, partial: res.partial ?? false };
      const after = await window.__snapAll(db); o.diff = window.__sameAll(c.snap0, after); o.epochAdvanced = after.meta[0].epoch !== c.epoch0;
      // run() 自体: 書き込み後に外部の待機を挟むと自動コミットされる。ok:true で返してはならない
      const d2 = await store.openDb(db + '_x'); const rr = await store.run(d2, ['projects'], async (tx) => { await store.req(tx.objectStore('projects').put({ id: 'px', name: 'x' })); await new Promise((res) => setTimeout(res, 40)); await store.req(tx.objectStore('projects').put({ id: 'py', name: 'y' })); });
      o.run = { ok: rr.ok, code: rr.code ?? null, partial: rr.partial ?? false }; o.px = !!(await store.run(d2, ['projects'], async (tx) => store.req(tx.objectStore('projects').get('px')), { mode: 'readonly' })).value; o.py = !!(await store.run(d2, ['projects'], async (tx) => store.req(tx.objectStore('projects').get('py')), { mode: 'readonly' })).value; d2.close(); return o;
    }, db);
    eq(r.readDone, true, 'a later read completed while the restore was waiting');
    eq([r.result.ok, r.diff, r.epochAdvanced], [false, [], false], 'the async in-transaction wait must not leave a partial commit reported as success (all stores and meta unchanged): ' + JSON.stringify(r));
    eq(r.result.code, 'hook_async_forbidden', 'async hooks inside the transaction are refused before anything commits');
    eq([r.run.ok, r.run.code, r.run.partial, r.px, r.py], [false, 'committed_before_completion', true, true, false], 'run() reports an early auto-commit explicitly (the committed part is visible, the rest never happened): ' + JSON.stringify(r.run));
  });

  test('EH01b', [6, 10], '2B-0E DR2-H01: 既存 DB への復元の取消境界（開始前・開始待ち・書き込み途中・コミット直前・コミット後・異常終了・リース失効との競合・通常保存との競合）。取消成立時は全ストアとメタが不変、コミット結果と戻り値が一致', async (env) => {
    const { p } = await prep(env); const db = env.uniq(); const base = env.uniq();
    const r = await p.evaluate(async ({ db, base }) => {
      const { backup, store } = window.proto; const text = await window.__mkBackup(db); const v = await backup.validateBackup(text); const out = {}; let n = 0;
      const mk = async () => { const name = base + '_' + n++; await backup.restoreIntoFresh(name, text); return name; };
      const settle = async (name, c, res, extra = {}) => { const after = await window.__snapAll(name); const advanced = after.meta[0].epoch !== c.epoch0; return { ok: res.ok, code: res.code ?? null, advanced, consistent: res.ok === advanced, diff: window.__sameAll(c.snap0, after, advanced ? ['epoch', 'managedRevision', 'changeSeq', 'draftSeq', 'lease', 'restore', 'leaseGen'] : []), ...extra }; };
      let name = await mk(); let c = await window.__ctxFor(name); let ac = new AbortController(); ac.abort();
      out.beforeStart = await settle(name, c, await backup.applyRestore(c.repo, v, { token: c.token, confirmed: c.conf, signal: ac.signal }));
      name = await mk(); c = await window.__ctxFor(name); ac = new AbortController(); const b = window.__blocker(); const held = b.hold(c.repo.db); await b.startedP;
      const queued = backup.applyRestore(c.repo, v, { token: c.token, confirmed: c.conf, signal: ac.signal }); await new Promise((res) => setTimeout(res, 0)); ac.abort(); b.release(); await held;
      out.queued = await settle(name, c, await queued);
      name = await mk(); c = await window.__ctxFor(name); ac = new AbortController();
      out.midWrite = await settle(name, c, await backup.applyRestore(c.repo, v, { token: c.token, confirmed: c.conf, signal: ac.signal, hooks: { afterPuts: () => ac.abort() } }));
      name = await mk(); c = await window.__ctxFor(name); ac = new AbortController();
      out.beforeCommit = await settle(name, c, await backup.applyRestore(c.repo, v, { token: c.token, confirmed: c.conf, signal: ac.signal, hooks: { beforeCommit: () => ac.abort() } }));
      name = await mk(); c = await window.__ctxFor(name); ac = new AbortController(); const done = await backup.applyRestore(c.repo, v, { token: c.token, confirmed: c.conf, signal: ac.signal }); ac.abort();
      out.afterCommit = await settle(name, c, done, { problems: (await (await window.__openRepo(name)).verifyAll()).length });
      name = await mk(); c = await window.__ctxFor(name);
      out.abnormal = await settle(name, c, await backup.applyRestore(c.repo, v, { token: c.token, confirmed: c.conf, hooks: { afterPuts: () => { throw Object.assign(new Error('boom'), { code: 'boom' }); } } }));
      // リース失効との競合: 待機中に取消と失効が両方起きる。どちらが先でも、コミットされず不変
      name = await mk(); c = await window.__ctxFor(name); ac = new AbortController(); let now = 0; c.repo.clock = () => now; 
      const b2 = window.__blocker(); const held2 = b2.hold(c.repo.db); await b2.startedP; const q2 = backup.applyRestore(c.repo, v, { token: c.token, confirmed: c.conf, signal: ac.signal }); await new Promise((res) => setTimeout(res, 0)); now = 10 ** 13; ac.abort(); b2.release(); await held2;
      out.leaseRace = await settle(name, c, await q2);
      // 通常保存との競合: 復元（取消済み）が待ち行列にあるところへ管理データの保存が続く。復元はコミットされず、保存は復元中の拒否または成功のどちらでも整合
      name = await mk(); c = await window.__ctxFor(name); ac = new AbortController(); const b3 = window.__blocker(); const held3 = b3.hold(c.repo.db); await b3.startedP;
      const q3 = backup.applyRestore(c.repo, v, { token: c.token, confirmed: c.conf, signal: ac.signal }); await new Promise((res) => setTimeout(res, 0)); const sv = c.repo.putEntity('projects', { id: 'pq', name: 'q' }); await new Promise((res) => setTimeout(res, 0)); ac.abort(); b3.release(); await held3;
      const rr = await q3; const sr = await sv; await backup.releaseRestoreLease(c.repo, c.token); out.saveRace = { restore: rr.code, save: sr.ok ? 'ok' : sr.code, epochSame: (await window.__lifecycle(name)).epoch === c.epoch0, problems: (await (await window.__openRepo(name)).verifyAll()).length };
      void store; return out;
    }, { db, base });
    for (const k of ['beforeStart', 'queued', 'midWrite', 'beforeCommit']) eq([r[k].ok, r[k].code, r[k].advanced, r[k].consistent, r[k].diff], [false, 'cancelled', false, true, []], k + ': cancelled before commit — nothing changed, result matches state: ' + JSON.stringify(r[k]));
    eq([r.afterCommit.ok, r.afterCommit.advanced, r.afterCommit.consistent, r.afterCommit.problems], [true, true, true, 0], 'after commit: a late cancel does not roll back; result and state agree: ' + JSON.stringify(r.afterCommit));
    eq([r.abnormal.ok, r.abnormal.code, r.abnormal.advanced, r.abnormal.diff], [false, 'boom', false, []], 'abnormal termination: nothing committed');
    assert(!r.leaseRace.ok && !r.leaseRace.advanced && r.leaseRace.diff.length === 0 && ['cancelled', 'lease_lost'].includes(r.leaseRace.code), 'lease expiry vs cancel: whichever wins, nothing commits: ' + JSON.stringify(r.leaseRace));
    eq([r.saveRace.epochSame, r.saveRace.problems], [true, 0], 'cancel vs ordinary save: restore not committed, store consistent: ' + JSON.stringify(r.saveRace)); assert(r.saveRace.restore === 'cancelled', 'restore cancelled: ' + r.saveRace.restore);
  });

  test('EH01c', [6], '2B-0E DR2-H01・DR2-M01: 隔離復元の取消境界（開始前・書き込み途中・公開直前・公開後）。取消が成立した復元は公開されず、公開済みの別 DB に影響しない。コミットと戻り値が一致（P-12・P-13）', async (env) => {
    const { p } = await prep(env); const db = env.uniq(); const base = env.uniq();
    const r = await p.evaluate(async ({ db, base }) => {
      const { backup } = window.proto; const text = await window.__mkBackup(db); const out = {};
      await backup.restoreIntoFresh(base + '_other', text); const otherBefore = JSON.stringify(await window.__snapAll(base + '_other'));
      const life = async (n) => ((await window.__exists(n)) ? (await window.__lifecycle(n)).lifecycle : null);
      let ac = new AbortController(); ac.abort(); let res = await backup.restoreIntoFresh(base + '_1', text, { signal: ac.signal }); out.beforeStart = { ok: res.ok, code: res.code, life: await life(base + '_1') };
      ac = new AbortController(); res = await backup.restoreIntoFresh(base + '_2', text, { signal: ac.signal, hooks: { afterPuts: () => ac.abort() } }); out.midWrite = { ok: res.ok, code: res.code, gone: await window.__gone(base + '_2') };
      ac = new AbortController(); res = await backup.restoreIntoFresh(base + '_3', text, { signal: ac.signal, hooks: { beforePublish: async () => ac.abort() } }); out.beforePublish = { ok: res.ok, code: res.code, gone: await window.__gone(base + '_3'), life: await life(base + '_3') };
      ac = new AbortController(); res = await backup.restoreIntoFresh(base + '_4', text, { signal: ac.signal }); ac.abort(); const l4 = await life(base + '_4'); out.afterPublish = { ok: res.ok, life: l4, problems: (await (await window.__openRepo(base + '_4')).verifyAll()).length };
      out.otherUntouched = JSON.stringify(await window.__snapAll(base + '_other')) === otherBefore; return out;
    }, { db, base });
    eq([r.beforeStart.ok, r.beforeStart.code, r.beforeStart.life], [false, 'cancelled', null], 'cancel before start creates nothing: ' + JSON.stringify(r.beforeStart));
    eq([r.midWrite.ok, r.midWrite.code, r.midWrite.gone], [false, 'cancelled', true], 'cancel mid-write: area reclaimed');
    eq([r.beforePublish.ok, r.beforePublish.code, r.beforePublish.life !== 'ready', r.beforePublish.gone], [false, 'cancelled', true, true], 'cancel at the publish boundary never publishes (DR2-M01): ' + JSON.stringify(r.beforePublish));
    eq([r.afterPublish.ok, r.afterPublish.life, r.afterPublish.problems], [true, 'ready', 0], 'a cancel after publication does not unpublish');
    eq(r.otherUntouched, true, 'an already published DB is not affected by cancelled restores');
  });

  // ===================== DR2-H02: 区切り文字を含む ID の往復 =====================
  test('EH02', [9], '2B-0E DR2-H02: 区切り文字（# : / 空白 NUL 日本語 引用符）を含む操作 ID・文書 ID で、保存・改訂・承認・取消・出力・検証・隔離復元・読み戻しが往復する', async (env) => {
    const { p } = await prep(env); const db = env.uniq(); const base = env.uniq();
    const r = await p.evaluate(async ({ db, base }) => {
      const { h, backup } = window.proto; await h.mk(db); const repo = h.repo(db); const ids = ['op#1', 'a:b', 'x/y', 'sp ace', '日本語', 'nul\u0000x', '#', "q'uote", 'a#1:1', 'ev_x']; const out = { steps: [] };
      for (const id of ids) {
        const c = await h.doc(repo, id); const rv = await repo.reviseDoc({ docId: c.value?.docId, expectedLatestRevNo: 1, title: 'r', body: 'rb', opId: id + '~r' });
        const a = await repo.approve({ docId: c.value?.docId, revNo: 2, opId: id + '~a' }); const v = await repo.revoke({ docId: c.value?.docId, revNo: 2, approvalId: a.value?.approvalId, opId: id + '~v' }); const a2 = await repo.approve({ docId: c.value?.docId, revNo: 2, opId: id + '~a2' });
        out.steps.push([id, c.ok, rv.ok, a.ok, v.ok, a2.ok]);
      }
      out.problems = (await repo.verifyAll()).map((x) => x.code); const ex = await backup.exportBackup(repo.db); out.exportOk = ex.ok; const val = await backup.validateBackup(ex.text); out.validate = val.ok ? 'ok' : val.code + JSON.stringify(val.detail?.slice(0, 2));
      const f = await backup.restoreIntoFresh(base + '_r', ex.text); out.fresh = f.ok ? 'ok' : f.code; out.freshProblems = f.ok ? (await (await window.__openRepo(base + '_r')).verifyAll()).length : null; return out;
    }, { db, base });
    for (const s of r.steps) eq(s.slice(1), [true, true, true, true, true], 'normal operations succeed for id ' + JSON.stringify(s[0]));
    eq([r.problems, r.exportOk, r.validate, r.fresh, r.freshProblems], [[], true, 'ok', 'ok', 0], 'the approval history round-trips: ' + JSON.stringify(r));
  });

  // ===================== DR2-M03: 操作再送（S-01 の解釈） =====================
  test('EH03', [9], '2B-0E DR2-M03/S-01: 再送は世代・公開状態・対象状態を確認してから照合する（作成・改訂・承認・取消・完全削除後・旧世代）。過去の結果の照会は読み取り専用の別 API', async (env) => {
    const { p } = await prep(env); const db = env.uniq();
    const r = await p.evaluate(async (db) => {
      const { h, backup } = window.proto; await h.mk(db); const repo = h.repo(db); const o = {}; const id = 'rpl';
      const c = await h.doc(repo, id); const rv = await repo.reviseDoc({ docId: c.value.docId, expectedLatestRevNo: 1, title: 'r', body: 'rb', opId: id + 'r' }); const a = await repo.approve({ docId: c.value.docId, revNo: 2, opId: id + 'a' }); const v = await repo.revoke({ docId: c.value.docId, revNo: 2, approvalId: a.value.approvalId, opId: id + 'v' });
      const again = { create: await h.doc(repo, id), revise: await repo.reviseDoc({ docId: c.value.docId, expectedLatestRevNo: 1, title: 'r', body: 'rb', opId: id + 'r' }), approve: await repo.approve({ docId: c.value.docId, revNo: 2, opId: id + 'a' }), revoke: await repo.revoke({ docId: c.value.docId, revNo: 2, approvalId: a.value.approvalId, opId: id + 'v' }) };
      o.sameGen = Object.fromEntries(Object.entries(again).map(([k, x]) => [k, x.value?.replayed === true])); void rv; void v;
      const snap = JSON.stringify(await window.__snapAll(db)); o.lookups = [await repo.opResult(id), await repo.opResult(id + 'r'), await repo.opResult(id + 'a'), await repo.opResult(id + 'v'), await repo.opResult('none')].map((x) => x?.kind ?? null); o.lookupNoWrite = JSON.stringify(await window.__snapAll(db)) === snap;
      // 完全削除後: 文書が無いので、古い成功を返さない
      const d2 = await h.doc(repo, 'rpl2'); await repo.deleteDocFull(d2.value.docId, { confirmed: await h.conf(repo) });
      const after = await h.doc(repo, 'rpl2'); o.afterDelete = after.ok ? 'ok(replayed=' + after.value.replayed + ')' : after.code; o.afterDeleteQuery = (await repo.opResult('rpl2'))?.kind ?? null;
      // 復元後（旧世代のハンドル）: 書き込み API の再送は stale_epoch。照会は記録を返す
      const text = (await backup.exportBackup(repo.db)).text; const s0 = await repo.state(); const L = await backup.acquireRestoreLease(repo, 'o', { ttlMs: 60000 });
      await backup.applyRestore(repo, text, { token: L.value.token, confirmed: { epoch: s0.epoch, changeSeq: s0.changeSeq, draftSeq: s0.draftSeq } });
      o.staleReplay = (await h.doc(repo, id)).code; o.staleQuery = (await repo.opResult(id))?.kind ?? null; await repo.load(); o.freshReplay = (await h.doc(repo, id)).value?.replayed === true; return o;
    }, db);
    eq(r.sameGen, { create: true, revise: true, approve: true, revoke: true }, 'same-generation resends return the recorded result');
    eq([r.lookups, r.lookupNoWrite], [['doc.create', 'doc.revise', 'doc.approve', 'doc.revoke', null], true], 'lookup is a separate read-only API');
    assert(r.afterDelete === 'replay_target_missing', 'a resend after full delete is refused, not replayed as success: ' + r.afterDelete); eq(r.afterDeleteQuery, 'doc.create', 'the old result is still visible through lookup');
    eq([r.staleReplay, r.staleQuery, r.freshReplay], ['stale_epoch', 'doc.create', false], 'old-generation resend is refused; after reload it is still refused (FR-H02: a restore establishes a new generation; the old result stays visible through lookup only)');
  });

  // ===================== DR2-M04: 下書き・履歴・キャッシュ =====================
  test('EH04a', [9], '2B-0E DR2-M04/P-14: 下書きの基底版は、新規（文書なし・基底なし）か実在する改訂版のどちらかだけ保存できる（存在しない版 999 を拒否）', async (env) => {
    const { p } = await prep(env); const db = env.uniq();
    const r = await p.evaluate(async (db) => {
      const { h } = window.proto; await h.mk(db); const repo = h.repo(db); const a = await h.doc(repo, 'dr'); const id = a.value.docId; const o = {}; const s = (x) => (x.ok ? 'ok' : x.code);
      o.new = s(await repo.saveDraft({ sessionId: 's1', title: 't', body: 'b' })); o.newWithBase = s(await repo.saveDraft({ sessionId: 's2', baseRevNo: 1, title: 't', body: 'b' }));
      o.valid = s(await repo.saveDraft({ sessionId: 's3', docId: id, baseRevNo: 1, title: 't', body: 'b' })); o.base999 = s(await repo.saveDraft({ sessionId: 's4', docId: id, baseRevNo: 999, title: 't', body: 'b' }));
      o.noBase = s(await repo.saveDraft({ sessionId: 's5', docId: id, title: 't', body: 'b' })); o.zero = s(await repo.saveDraft({ sessionId: 's6', docId: id, baseRevNo: 0, title: 't', body: 'b' })); o.nan = s(await repo.saveDraft({ sessionId: 's7', docId: id, baseRevNo: NaN, title: 't', body: 'b' }));
      o.noDoc = s(await repo.saveDraft({ sessionId: 's8', docId: 'doc_nope', baseRevNo: 1, title: 't', body: 'b' })); o.drafts = (await window.__snapAll(db)).drafts.map((d) => d.id.split('.').slice(2).join('.')).sort(); /* 2B-0H: セッション ID は s<世代>.<DB 固有 ID>.<識別部分>。識別部分で比較する */ o.problems = (await repo.verifyAll()).map((x) => x.code); return o;
    }, db);
    eq([r.new, r.valid], ['ok', 'ok'], 'valid initial state and existing revision are accepted: ' + JSON.stringify(r));
    eq([r.newWithBase, r.base999, r.noBase, r.zero, r.nan, r.noDoc], ['draft_base_invalid', 'draft_base_invalid', 'draft_base_invalid', 'draft_base_invalid', 'bad_input', 'doc_deleted'], 'invalid bases are refused before commit (NaN is refused earlier, as an unsupported value, FR-H03)');
    eq([r.drafts, r.problems], [['s1', 's3'], []], 'only valid drafts were stored; the store stays consistent');
  });

  test('EH04b', [9], '2B-0E DR2-M04: 履歴参照の規則（drafts・events・opResults）。実体が必須の参照は検証で拒否し、削除済み文書の履歴は正しく往復する', async (env) => {
    const { p } = await prep(env); const db = env.uniq(); const base = env.uniq();
    const r = await p.evaluate(async ({ db, base }) => {
      const { h, backup } = window.proto; await h.mk(db); const repo = h.repo(db); const a = await h.doc(repo, 'ha'); const b = await h.doc(repo, 'hb'); await repo.approve({ docId: a.value.docId, revNo: 1, opId: 'hap' });
      await repo.saveDraft({ sessionId: 'hs', docId: a.value.docId, baseRevNo: 1, title: 't', body: 'b' }); await repo.saveDraft({ sessionId: 'hs2', docId: b.value.docId, baseRevNo: 1, title: 't', body: 'b' }); await repo.endDraft('hs2');
      const o = {}; o.del = (await repo.deleteDocFull(b.value.docId, { confirmed: await h.conf(repo) })).ok; const text = (await backup.exportBackup(repo.db)).text;
      const legit = await backup.validateBackup(text); o.legit = legit.ok; o.legitFresh = (await backup.restoreIntoFresh(base + '_l', text)).ok; o.legitProblems = (await (await window.__openRepo(base + '_l')).verifyAll()).length;
      const cases = {
        draftBase999: ({ recs }) => { recs.find((x) => x.store === 'drafts').value.baseRevNo = 999; },
        draftNullDocWithBase: ({ recs }) => { const d = recs.find((x) => x.store === 'drafts').value; d.docId = null; d.baseRevNo = 1; },
        draftDocMissing: ({ recs }) => { recs.find((x) => x.store === 'drafts').value.docId = 'doc_nothing'; },
        eventEntityMissing: ({ recs }) => { recs.find((x) => x.store === 'events' && x.value.kind === 'doc.create').value.entityId = 'doc_nothing'; },
        opResultTargetMissing: ({ recs }) => { recs.find((x) => x.store === 'opResults' && x.value.kind === 'doc.create').value.result.docId = 'doc_nothing'; },
        approvalResultMissing: ({ recs }) => { recs.find((x) => x.store === 'opResults' && x.value.kind === 'doc.approve').value.result.approvalId = 'ap_nothing'; },
      }; o.cases = {};
      for (const [k, f] of Object.entries(cases)) { const bad = await window.__forge(text, f); const v = await backup.validateBackup(bad); o.cases[k] = [v.ok ? 'ok' : v.code, [...new Set((v.detail ?? []).map((x) => x.code))]]; }
      return o;
    }, { db, base });
    eq([r.del, r.legit, r.legitFresh, r.legitProblems], [true, true, true, 0], 'history of a deleted document (tombstone, events, opResults, ended drafts) round-trips: ' + JSON.stringify(r));
    const WANT = { draftBase999: 'draft_base_invalid', draftNullDocWithBase: 'draft_base_invalid', draftDocMissing: 'draft_doc_missing', eventEntityMissing: 'event_entity_missing', opResultTargetMissing: 'opresult_target_missing', approvalResultMissing: 'opresult_target_missing' };
    for (const [k, [code, det]] of Object.entries(r.cases)) { eq(code, 'integrity', k); assert(det.includes(WANT[k]), `${k}: expected ${WANT[k]}, got ${JSON.stringify(det)}`); }
  });

  test('EH04c', [9], '2B-0E DR2-M04/P-15: GitHub キャッシュ（ghSnapshots）は可搬バックアップの対象外。復元の成功時のみクリアし、失敗・取消では変更しない', async (env) => {
    const { p } = await prep(env); const db = env.uniq(); const base = env.uniq();
    const r = await p.evaluate(async ({ db, base }) => {
      const { backup, store } = window.proto; const text = await window.__mkBackup(db); const v = await backup.validateBackup(text); const o = {}; const put = async (n) => { const d = await store.openDb(n, { create: false }); await store.run(d, ['ghSnapshots'], async (tx) => store.req(tx.objectStore('ghSnapshots').put({ projectId: 'p1', fetchedAt: 1, issues: [1, 2] }))); d.close(); };
      const count = async (n) => (await window.__snapAll(n)).ghSnapshots.length; const ex = await backup.exportBackup((await window.__openRepo(db)).db); o.notExported = !ex.text.includes('ghSnapshots') && !ex.text.includes('fetchedAt');
      await put(db); const c = await window.__ctxFor(db); const ac = new AbortController();
      o.cancelled = (await backup.applyRestore(c.repo, v, { token: c.token, confirmed: c.conf, signal: ac.signal, hooks: { beforeCommit: () => ac.abort() } })).code; o.afterCancel = await count(db);
      o.badLease = (await backup.applyRestore(c.repo, v, { token: 'nope', confirmed: c.conf })).code; o.afterBad = await count(db);
      o.ok = (await backup.applyRestore(c.repo, v, { token: c.token, confirmed: c.conf })).ok; o.afterOk = await count(db);
      o.fresh = (await backup.restoreIntoFresh(base + '_f', text)).ok; o.freshCount = await count(base + '_f'); return o;
    }, { db, base });
    eq([r.notExported, r.cancelled, r.afterCancel, r.badLease, r.afterBad], [true, 'cancelled', 1, 'lease_lost', 1], 'cancelled/failed restores keep the cache: ' + JSON.stringify(r));
    eq([r.ok, r.afterOk, r.fresh, r.freshCount], [true, 0, true, 0], 'a successful restore invalidates the old-state cache; a fresh restore never carries one');
  });

  // ===================== DR2-M02: 復元予算 =====================
  test('EH05', [10], '2B-0E DR2-M02: 予算に Infinity・NaN・0・負数・非数値を指定しても検査を迂回できない（すべての復元入口・検証）。有限の予算は動作する', async (env) => {
    const { p } = await prep(env); const db = env.uniq(); const base = env.uniq();
    const r = await p.evaluate(async ({ db, base }) => {
      const { backup } = window.proto; const text = await window.__mkBackup(db); const enc = new TextEncoder().encode(text); const bad = [NaN, Infinity, -Infinity, 0, -1, 1.5, '5', null, {}, 128 * 1024 * 1024 + 1, Number.MAX_SAFE_INTEGER]; const o = { apply: [], fresh: [], validate: [], bytes: [] }; let n = 0;
      const c = await window.__ctxFor(db);
      for (const b of bad) {
        o.apply.push((await backup.applyRestore(c.repo, text, { token: c.token, confirmed: c.conf, budgetBytes: b })).code); o.fresh.push((await backup.restoreIntoFresh(base + '_' + n++, text, { budgetBytes: b })).code);
        o.validate.push((await backup.validateBackup(text, undefined, { budgetBytes: b })).code); o.bytes.push((await backup.validateBackupBytes(enc, undefined, { budgetBytes: b })).code);
      }
      o.unchanged = window.__sameAll(c.snap0, await window.__snapAll(db)).length === 0; o.created = (await indexedDB.databases()).filter((d) => d.name.startsWith(base)).length;
      o.finite = (await backup.restoreIntoFresh(base + '_ok', text, { budgetBytes: 64 * 1024 * 1024 })).ok; return o;
    }, { db, base });
    for (const k of ['apply', 'fresh', 'validate', 'bytes']) eq(r[k], Array(11).fill('invalid_budget'), k + ': every invalid budget is rejected: ' + JSON.stringify(r[k]));
    eq([r.unchanged, r.created, r.finite], [true, 0, true], 'no change or creation on rejection; a finite budget works');
  });

  // ===================== DR2-M05: 回収・リース =====================
  test('EH06', [6], '2B-0E DR2-M05: 複数の回収要求・blocked・後継世代・遅延削除の組み合わせで、後継の領域が消えない。リースの gen は解除・復元をまたいで単調増加', async (env) => {
    const { p } = await prep(env); const db = env.uniq(); const name = env.uniq() + '_rc';
    const r = await p.evaluate(async ({ db, name }) => {
      const { backup, store } = window.proto; window.__st = 'start'; const T = (pr, ms, what) => Promise.race([pr, new Promise((_, rej) => setTimeout(() => rej(new Error('timeout at ' + what)), ms))]); const text = await window.__mkBackup(db); const o = {};
      await T(backup.restoreIntoFresh(name, text, { hooks: { crashAt: 'verifying' } }), 5000, 'crash-create'); const oldToken = (await window.__lifecycle(name)).createdBy;
      const physName = await window.proto.catalog.physicalOf(name); /* 現在の世代の物理 DB を開いたままにする（論理名で開くと空の DB を作ってしまう） */
      const held = await new Promise((res, rej) => { const q = indexedDB.open(physName); q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error); });
      const rs = await T(Promise.all([backup.reclaimStale(name, { physical: await window.__obs(name), ttlMs: 0, now: Date.now() + 9999 }), backup.reclaimStale(name, { physical: await window.__obs(name), ttlMs: 0, now: Date.now() + 9999 }), backup.reclaimOwned(name, oldToken)]), 5000, 'reclaims');
      o.statuses = rs.map((x) => x.status); o.lifecycle = (await store.run(held, ['meta'], async (tx) => store.req(tx.objectStore('meta').get('state')), { mode: 'readonly' })).value.lifecycle;
      // 後継世代: 旧世代の削除が保留のままでも、同じ論理名で即座に作成できる（物理名は別。DR-H01）。待機の有無を時間ではなく完了の観測で確認する
      const s = await T(backup.restoreIntoFresh(name, text), 5000, 'successor'); o.successor = s.ok; o.successorWhileOldPending = await window.__physExists(physName); // 旧物理 DB はまだ存在する（保留中）
      const st = await window.__lifecycle(name); o.successorState = st.lifecycle; o.successorIsNew = st.createdBy !== oldToken; const sp = await window.proto.catalog.physicalOf(name); o.distinctPhysical = sp !== physName;
      const repoS = await window.__openRepo(name); const wr = await repoS.putEntity('projects', { id: 'succ1', name: 'S' }); o.succWrite = wr.ok; repoS.db.close(); const before = JSON.stringify(await window.__snapAll(name));
      // 遅延した旧世代の削除を、複数回の要求として完了させる。接続を閉じ、旧物理 DB の消滅を条件待ちで確認する（固定待機ではない）
      const sw1 = backup.sweepGarbage(); const sw2 = backup.sweepGarbage(); held.close(); await sw1; await sw2;
      for (let i = 0; i < 100 && (await window.__physExists(physName)); i++) { await backup.sweepGarbage(); await new Promise((res) => setTimeout(res, 50)); }
      o.oldGone = !(await window.__physExists(physName)); o.successorIntact = JSON.stringify(await window.__snapAll(name)) === before; o.successorPhysicalKept = await window.__physExists(sp);
      o.lateOwner = (await backup.reclaimOwned(name, oldToken)).code; o.lateStale = (await backup.reclaimStale(name, { physical: await window.__obs(name), ttlMs: 0, now: Date.now() + 99999 })).code; o.survives = await window.__exists(name); o.badTtl = [(await backup.reclaimStale(name, { physical: await window.__obs(name),})).code, (await backup.reclaimStale(name, { physical: await window.__obs(name), ttlMs: NaN })).code, (await backup.reclaimStale(name, { physical: await window.__obs(name), ttlMs: 0, now: NaN })).code];
      // リース gen
      const repo = await window.__openRepo(name); const gens = []; let L = await backup.acquireRestoreLease(repo, 'a', { ttlMs: 60000 }); gens.push(L.value.gen); await backup.releaseRestoreLease(repo, L.value.token);
      L = await backup.acquireRestoreLease(repo, 'b', { ttlMs: 60000 }); gens.push(L.value.gen); const s0 = await repo.state();
      await backup.applyRestore(repo, text, { token: L.value.token, confirmed: { epoch: s0.epoch, changeSeq: s0.changeSeq, draftSeq: s0.draftSeq } }); await repo.load(); L = await backup.acquireRestoreLease(repo, 'c', { ttlMs: 60000 }); gens.push(L.value.gen); o.gens = gens; return o;
    }, { db, name });
    assert(r.statuses.every((x) => x === 'blocked') && r.statuses.length === 3, 'concurrent reclaims are blocked, never reported as deleted: ' + JSON.stringify(r.statuses));
    eq([r.lifecycle, r.successor, r.successorWhileOldPending, r.successorState, r.successorIsNew, r.distinctPhysical, r.succWrite], ['reclaiming', true, true, 'ready', true, true, true], JSON.stringify(r));
    eq([r.oldGone, r.successorIntact, r.successorPhysicalKept], [true, true, true], 'DR-H01: delayed deletion of the old generation completes and never reaches the successor (no data loss): ' + JSON.stringify(r));
    eq(r.badTtl, ['invalid_ttl', 'invalid_ttl', 'invalid_ttl'], 'reclaimStale rejects missing/NaN ttl and now (no bypass)'); assert(['not_owner', 'published'].includes(r.lateOwner) && r.lateStale === 'published' && r.survives === true, 'a delayed old-owner reclaim and a stale reclaim are refused and cannot touch the successor: ' + JSON.stringify([r.lateOwner, r.lateStale, r.survives]));
    assert(r.gens[0] < r.gens[1] && r.gens[1] < r.gens[2], 'lease gen is strictly increasing across release and restore: ' + JSON.stringify(r.gens));
  });

  // ===================== DR2-L01: 試験証拠 =====================
  test('EH07', [], '2B-0E DR2-L01: 重複した試験 ID はランナーが起動前に拒否する。Gate 必須試験の不存在は検出する。依存不足（旧版パーサ）は不合格ではなく未検証として区別される', async (env) => {
    const here = path.dirname(fileURLToPath(import.meta.url)); const run = (args, e = {}) => spawnSync(process.execPath, [path.join(here, 'run.mjs'), ...args], { encoding: 'utf8', env: { ...process.env, ...e } });
    const dup = run(['H1'], { ADC_INJECT_DUP_ID: 'H1' }); eq(dup.status, 3, 'duplicate test id is refused'); assert(/duplicate test id: H1/.test(dup.stderr), 'message names the id: ' + dup.stderr);
    eq(missingRequired(['GT1a']).includes('DH01a'), true, 'a required id absent from the registered list is reported'); eq(missingRequired(['x']).length > 5, true, 'unregistered requirements are listed');
    const nl = run(['GT2d'], { ADC_FORCE_NO_LEGACY: '1', ADC_PORT_BASE: String(Number(process.env.ADC_PORT_BASE ?? 4801) + 200) /* 親の ADC_PORT_BASE と衝突しない固定でないポート（Codex 独立再レビューで EH07 がポート衝突した） */ }); assert(/^UNVERIFIED\s+GT2d/m.test(nl.stdout), 'missing legacy parser is reported as UNVERIFIED, not FAIL: ' + nl.stdout.slice(0, 300) + nl.stderr.slice(0, 200)); assert(/依存不足/.test(nl.stdout), 'the reason names the missing dependency');
    assert(!/^FAIL\s+GT2d/m.test(nl.stdout), 'not a product failure'); void env;
  });

  // ===================== 横断: 状態遷移・プロパティ（P-11〜P-15）=====================
  test('EP01', [6, 9], '2B-0E P-11〜P-15: シード固定の乱数による状態遷移（保存・改訂・承認・取消・下書き・所属変更・取消つき復元・取消つき隔離復元・キャッシュ）。各ステップ後に整合し、取消成立時は全ストア不変・未公開、コミットと戻り値が一致', async (env) => {
    const { p } = await prep(env); const db = env.uniq(); const base = env.uniq();
    const r = await p.evaluate(async ({ db, base }) => {
      const { h, backup } = window.proto; await h.mk(db); let repo = h.repo(db); await repo.putEntity('projects', { id: 'p2', name: 'P2' }); await repo.putEntity('tasks', { id: 't2', projectId: 'p1', title: 'T2' }); await repo.load();
      let seed = 20261207; const rnd = (n) => { seed = (seed * 1664525 + 1013904223) % 4294967296; return Math.floor((seed / 4294967296) * n); };
      const docs = []; let k = 0; const log = []; const bad = []; const check = async (step) => { const pr = (await repo.verifyAll()).map((x) => x.code); if (pr.length) bad.push({ step, pr }); };
      for (let i = 0; i < 90; i++) {
        const op = rnd(11); const id = 'rp' + i; let note;
        if (op === 0 || docs.length === 0) { const x = await h.doc(repo, id); if (x.ok) docs.push({ id: x.value.docId, rev: 1, ap: null }); note = 'create'; }
        else if (op === 1) { const d = docs[rnd(docs.length)]; const x = await repo.reviseDoc({ docId: d.id, expectedLatestRevNo: d.rev, title: 'r' + i, body: 'b' + i, opId: id }); if (x.ok) { d.rev++; d.ap = null; } note = 'revise'; }
        else if (op === 2) { const d = docs[rnd(docs.length)]; if (!d.ap) { const x = await repo.approve({ docId: d.id, revNo: d.rev, opId: id }); if (x.ok) d.ap = { id: x.value.approvalId, rev: d.rev }; } note = 'approve'; }
        else if (op === 3) { const d = docs[rnd(docs.length)]; if (d.ap) { const x = await repo.revoke({ docId: d.id, revNo: d.ap.rev, approvalId: d.ap.id, opId: id }); if (x.ok) d.ap = null; } note = 'revoke'; }
        else if (op === 4) { const d = docs[rnd(docs.length)]; await repo.saveDraft({ sessionId: 's' + rnd(4), docId: d.id, baseRevNo: 1 + rnd(d.rev), title: 't', body: 'b' }); note = 'draft'; }
        else if (op === 5) { const x = await repo.saveDraft({ sessionId: 'bad' + i, docId: docs[0].id, baseRevNo: 900 + rnd(50), title: 't', body: 'b' }); if (x.ok) bad.push({ step: i, why: 'invalid draft base accepted' }); note = 'draft_invalid'; }
        else if (op === 6) { await repo.endDraft('s' + rnd(4)); note = 'endDraft'; }
        else if (op === 7) { await repo.load(); await repo.putEntity('tasks', { id: 't2', projectId: rnd(2) ? 'p1' : 'p2', title: 'T2' }); await repo.load(); note = 'moveTask'; }
        else if (op === 8) { // 取消つき復元: 取消成立 → 全ストア不変（P-11）、コミットと戻り値の一致（P-12）
          const text = (await backup.exportBackup(repo.db)).text; const v = await backup.validateBackup(text); const c = await window.__ctxFor(db); const ac = new AbortController(); const at = ['midWrite', 'beforeCommit', 'beforeStart'][rnd(3)]; if (at === 'beforeStart') ac.abort();
          const hooks = at === 'midWrite' ? { afterPuts: () => ac.abort() } : at === 'beforeCommit' ? { beforeCommit: () => ac.abort() } : {}; const res = await backup.applyRestore(c.repo, v, { token: c.token, confirmed: c.conf, signal: ac.signal, hooks });
          const after = await window.__snapAll(db); const adv = after.meta[0].epoch !== c.epoch0; if (res.ok !== adv) bad.push({ step: i, why: 'result/state mismatch' }); if (!res.ok && window.__sameAll(c.snap0, after).length) bad.push({ step: i, why: 'cancelled restore changed stores' }); if (!res.ok && res.code !== 'cancelled') bad.push({ step: i, why: 'unexpected failure ' + res.code });
          await backup.releaseRestoreLease(c.repo, c.token); await repo.load(); note = 'restore_cancel_' + at; }
        else if (op === 9) { const text = (await backup.exportBackup(repo.db)).text; const c = await window.__ctxFor(db); const res = await backup.applyRestore(c.repo, text, { token: c.token, confirmed: c.conf }); if (!res.ok) bad.push({ step: i, why: 'restore failed ' + res.code }); await repo.load(); note = 'restore'; }
        else { // 取消つき隔離復元: 取消が成立したら公開されない（P-13）。キャッシュ（P-15）
          const text = (await backup.exportBackup(repo.db)).text; const name = base + '_' + k++; const ac = new AbortController(); const at = ['midWrite', 'beforePublish', 'none'][rnd(3)];
          const hooks = at === 'midWrite' ? { afterPuts: () => ac.abort() } : at === 'beforePublish' ? { beforePublish: async () => ac.abort() } : {}; const res = await backup.restoreIntoFresh(name, text, { signal: ac.signal, hooks });
          if (!res.ok) { await window.__gone(name); if ((await window.__exists(name)) && (await window.__lifecycle(name)).lifecycle === 'ready') bad.push({ step: i, why: 'cancelled fresh restore published' }); } else if ((await window.__lifecycle(name)).lifecycle !== 'ready') bad.push({ step: i, why: 'ok but not ready' });
          note = 'fresh_' + at; }
        log.push(note); await check(i);
      }
      return { bad, steps: log.length, kinds: [...new Set(log)].sort() };
    }, { db, base });
    eq(r.bad, [], 'invariants held after every step: ' + JSON.stringify(r.bad.slice(0, 3))); assert(r.kinds.length >= 8, 'the sequence exercised many transition kinds: ' + r.kinds.join(','));
    return { steps: r.steps, kinds: r.kinds };
  });
}
