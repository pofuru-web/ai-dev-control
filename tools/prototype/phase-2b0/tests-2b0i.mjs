// Phase 2B-0H: 安全境界の統合（HR-01〜HR-09）に対する反証・回帰試験（H-G01〜H-G08）。合成データのみ。
// 競合は固定時間ではなく、発行順の固定・保持した接続・Promise.all による同時発行と「結果の不変条件」で検査する（順序に依らず成り立つ条件だけを断定する）。
// 操作 ID・セッション ID は、ハーネス（page/index.html）が正規の発行方式で発行した ID に変換する。本体の拒否を試す箇所は window.__rawIds = true で変換を止める。
import { SETUP } from './tests-2b0d.mjs';
export function register({ test, assert, eq }) {
  const HELP = `
    window.__ip = async (repo, text) => { const { backup, h } = window.proto; const conf = await h.conf(repo); const L = await backup.acquireRestoreLease(repo, 'own', { ttlMs: 60000 }); const r = await backup.applyRestore(repo, text, { token: L.value.token, confirmed: conf }); if (!r.ok) await backup.releaseRestoreLease(repo, L.value.token); return r; };
    window.__err = async (f) => { try { await f(); return 'no_error'; } catch (e) { return e?.name ?? String(e); } };
    window.__call = async (f) => { try { const r = await f(); return r?.ok === true ? 'ok' : (r?.code ?? 'no_code'); } catch (e) { return 'throw:' + (e?.code ?? e?.name ?? String(e)); } };
    window.__hold = (physical) => new Promise((res, rej) => { const q = indexedDB.open(physical); q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error); });
    window.__portable = async (name) => { const s = await window.__snapAll(name); const o = {}; for (const k of window.proto.backup.PORTABLE) o[k] = s[k]; return JSON.stringify(o); };
    window.__docArgs = (opId, extra = {}) => ({ projectId: 'p1', taskId: 't1', docType: 'instruction', title: 'T', body: 'B', opId, ...extra });`;
  const prep = async (env) => { const c = await env.ctx(); const p = await env.page(c); await p.evaluate(SETUP + HELP + ';0'); return { c, p }; };

  // ===================== H-G01 / HR-01・HR-08: 名前確保と低水準 API の境界 =====================
  test('HN01', [6, 9], 'HR-01: 通常 open と隔離作成の競合（同時発行・両方の先行順）で、コミット済みデータが論理名から見え続ける。既存の通常 DB（確保なし）は隔離作成に奪われない', async (env) => {
    const { p } = await prep(env); const base = env.uniq(); const db = env.uniq();
    const r = await p.evaluate(async ({ base, db }) => {
      const { store, backup, catalog } = window.proto; const text = await window.__mkBackup(db); const o = { races: [] };
      for (let i = 0; i < 12; i++) { // 同時発行: 順序はエンジン任せ。どちらが勝っても成り立つ条件だけを検査する
        const nm = base + '_r' + i;
        const plain = (async () => { try { const d = await store.openDb(nm); const repo = new store.Repo(d); await repo.load(); const w = await repo.putEntity('projects', { id: 'keep', name: 'K' }); d.close(); return w.ok ? 'saved' : 'refused:' + w.code; } catch (e) { return 'err:' + e.name; } })();
        const iso = backup.createIsolatedForTest(nm).then((x) => { x.db?.close(); return x.ok ? 'iso' : x.code; });
        const [a, b] = await Promise.all([plain, iso]);
        const phys = await catalog.physicalOf(nm); const e = await catalog.entryOf(nm);
        const d2 = await store.openDb(nm, { create: false }); const rows = (await store.run(d2, ['projects'], async (tx) => store.req(tx.objectStore('projects').getAll()), { mode: 'readonly' })).value ?? []; d2.close();
        o.races.push({ a, b, plainEntry: e?.kind === 'plain' || e?.physical === nm, visibleKeep: rows.some((x) => x.id === 'keep'), phys });
      }
      // 先行順 1: 通常 DB が先に保存した後の隔離作成・隔離復元は拒否され、データは不変
      const n1 = base + '_p1'; { const d = await store.openDb(n1); const repo = new store.Repo(d); await repo.load(); await repo.putEntity('projects', { id: 'first', name: 'F' }); d.close(); }
      const before = await window.__portable(n1); o.afterPlain = [(await backup.createIsolatedForTest(n1)).code, (await backup.restoreIntoFresh(n1, text)).code]; o.plainIntact = before === (await window.__portable(n1));
      // 先行順 2: 隔離作成が先に確保した名前を通常 open しても通常 DB は作られず、隔離領域（公開前）として扱われる
      const n2 = base + '_i1'; const iso = await backup.createIsolatedForTest(n2); iso.db.close();
      { const d = await store.openDb(n2); const repo = new store.Repo(d); await repo.load(); o.plainWriteOnIso = (await repo.putEntity('projects', { id: 'x', name: 'x' })).code; d.close(); }
      o.noPlainDb = !(await indexedDB.databases()).some((x) => x.name === n2);
      // 先行順 3: 確保の記録が無い既存の通常 DB（旧環境で作られたもの）は、隔離作成に奪われず、確保だけが取り下げられる
      const n3 = base + '_legacy'; await new Promise((res, rej) => { const q = indexedDB.open(n3, 1); q.onupgradeneeded = () => q.result.createObjectStore('x'); q.onsuccess = () => { q.result.close(); res(); }; q.onerror = () => rej(q.error); });
      o.legacyPlain = [(await backup.createIsolatedForTest(n3)).code, (await backup.restoreIntoFresh(n3, text)).code, (await catalog.entryOf(n3)) ?? null, (await catalog.garbage()).some((g) => g.logical === n3)];
      o.legacyOpen = await window.__err(async () => (await store.openDb(n3, { create: false })).close());
      return o;
    }, { base, db });
    for (const x of r.races) { assert(!(x.a === 'saved' && x.b === 'iso'), '同名で通常保存と隔離作成の両方が成立した: ' + JSON.stringify(x)); if (x.a === 'saved') assert(x.visibleKeep, '先に保存したデータが論理名から見えない: ' + JSON.stringify(x)); else assert(x.b === 'iso' && x.phys && x.phys !== undefined, '隔離作成が勝った場合の対応: ' + JSON.stringify(x)); }
    assert(r.races.some((x) => x.a === 'saved') || r.races.some((x) => x.b === 'iso'), '競合の結果が空: ' + JSON.stringify(r.races));
    eq([r.afterPlain, r.plainIntact], [['target_exists', 'target_exists'], true], '通常 DB 先行: 隔離作成は拒否・データ不変: ' + JSON.stringify(r));
    eq([r.plainWriteOnIso, r.noPlainDb], ['not_published', true], '隔離作成先行: 通常 open で通常 DB は作られない');
    eq([r.legacyPlain[0], r.legacyPlain[1], r.legacyPlain[3], r.legacyOpen], ['target_exists', 'target_exists', false, 'no_error'], '確保の無い既存 DB は奪われず、取り下げは退役・garbage を残さない: ' + JSON.stringify(r.legacyPlain));
  });

  test('HN02', [6, 9], 'HR-08: 低水準 API（openPhysical・deleteDb）は公開 API から再公開されず、確保の無い物理名の作成・生きている DB（通常・隔離）の削除を自身で拒否する。回収待ちの物理名だけが削除できる', async (env) => {
    const { p } = await prep(env); const nm = env.uniq() + '_hn2'; const db = env.uniq();
    const r = await p.evaluate(async ({ nm, db }) => {
      const { store, backup, catalog } = window.proto; const physical = await import('/tools/prototype/phase-2b0/lib/physical.mjs'); const text = await window.__mkBackup(db); const o = {};
      o.exported = ['openPhysical', 'deleteDb'].map((k) => [k in store, k in backup]); // いずれも再公開されない
      o.openUnreserved = await window.__err(() => physical.openPhysical(nm + '_none')); o.noDb = !(await indexedDB.databases()).some((x) => x.name === nm + '_none');
      const d = await store.openDb(nm + '_live'); d.close(); o.delLive = (await physical.deleteDb(nm + '_live')).status; o.liveStays = (await indexedDB.databases()).some((x) => x.name === nm + '_live');
      const f = await backup.restoreIntoFresh(nm + '_iso', text); const ph = await catalog.physicalOf(nm + '_iso'); const before = await window.__portable(nm + '_iso');
      o.delIso = [f.ok, (await physical.deleteDb(ph)).status]; o.isoIntact = before === (await window.__portable(nm + '_iso'));
      const iso = await backup.createIsolatedForTest(nm + '_g'); const hold = await window.__hold(iso.physical); const rc = await backup.reclaimOwned(nm + '_g', iso.token); iso.db.close(); hold.close(); // blocked で garbage に残る
      await new Promise((res) => setTimeout(res, 60)); o.garbageDelete = [rc.status, (await physical.deleteDb(iso.physical)).status];
      return o;
    }, { nm, db });
    eq(r.exported, [[false, false], [false, false]], '低水準 API は公開 API から再公開されない: ' + JSON.stringify(r));
    eq([r.openUnreserved, r.noDb], ['PhysicalNotReserved', true], '確保の無い物理名は作れない');
    eq([r.delLive, r.liveStays], ['refused', true], '生きている通常 DB は削除できない');
    eq([r.delIso, r.isoIntact], [[true, 'refused'], true], '公開済みの隔離領域は削除できず、データ不変: ' + JSON.stringify(r.delIso));
    assert(r.garbageDelete[0] === 'blocked' && ['deleted', 'blocked'].includes(r.garbageDelete[1]), '回収待ちの物理名だけが削除対象になる: ' + JSON.stringify(r.garbageDelete));
  });

  // ===================== H-G02 / HR-02・S-05: DB 固有の操作世代 =====================
  test('HE01', [6, 7, 9], 'HR-02/S-05: 任意文字列 ID・記録のない旧操作・別 DB の操作 ID を、全ての操作入口（createDoc・reviseDoc・approve・revoke）が拒否する。同じバックアップ由来の別隔離 DB も区別し、正当な冪等再送は維持する。拒否は全ストア不変', async (env) => {
    const { p } = await prep(env); const db = env.uniq(); const n1 = env.uniq() + '_he1', n2 = env.uniq() + '_he2';
    const r = await p.evaluate(async ({ db, n1, n2 }) => {
      const { h, backup } = window.proto; await h.mk(db); const repo = h.repo(db); const o = {};
      const used = await repo.newOpId(); const unused = await repo.newOpId(); const c = await repo.createDoc(window.__docArgs(used)); o.created = c.ok; const docId = c.value.docId;
      window.__rawIds = true; // 変換しない: 本体の拒否を直接見る
      o.arbitrary = [await window.__call(() => repo.createDoc(window.__docArgs('plain'))), await window.__call(() => repo.reviseDoc({ docId, expectedLatestRevNo: 1, title: 't', body: 'b', opId: 'plain' })), await window.__call(() => repo.approve({ docId, revNo: 1, opId: 'plain' })), await window.__call(() => repo.revoke({ docId, revNo: 1, approvalId: 'x', opId: 'plain' }))];
      window.__rawIds = false;
      // 正当な冪等再送・入力不一致
      const again = await repo.createDoc(window.__docArgs(used)); o.replay = [again.ok, again.value?.replayed]; o.conflict = await window.__call(() => repo.createDoc(window.__docArgs(used, { body: 'DIFFERENT' })));
      // 現地復元（同じ DB）: 記録の有無に関わらず復元前の世代の ID は拒否される
      const text = (await backup.exportBackup(repo.db)).text; const ip = await window.__ip(repo, text); o.ip = ip.ok; await repo.load();
      const snap = await window.__portable(db);
      o.afterRestore = [await window.__call(() => repo.createDoc(window.__docArgs(used))), await window.__call(() => repo.createDoc(window.__docArgs(unused)))]; // 記録あり・なし
      const re = await window.proto.store.openDb(db, { create: false }); const rr = new window.proto.store.Repo(re); await rr.load(); o.reconnect = [await window.__call(() => rr.createDoc(window.__docArgs(used))), await window.__call(() => rr.createDoc(window.__docArgs(unused)))]; re.close();
      o.rejectedSame = snap === (await window.__portable(db));
      const fresh = await repo.createDoc(window.__docArgs(await repo.newOpId())); o.freshOk = fresh.ok;
      // 同じバックアップ由来の別々の隔離 DB: DB 固有 ID が異なり、互いの操作 ID を受け付けない
      const text2 = (await backup.exportBackup(repo.db)).text; const f1 = await backup.restoreIntoFresh(n1, text2), f2 = await backup.restoreIntoFresh(n2, text2); o.fresh = [f1.ok, f2.ok];
      const r1 = await window.__openRepo(n1), r2 = await window.__openRepo(n2); const s1 = await r1.state(), s2 = await r2.state(), s0 = await repo.state();
      o.ids = [s1.dbId !== s2.dbId, s1.dbId !== s0.dbId, s1.epoch === s2.epoch]; const id1 = await r1.newOpId(); const snap2 = await window.__portable(n2);
      const idSrc = await repo.newOpId(); o.foreign = [await window.__call(() => r2.createDoc(window.__docArgs(id1))), await window.__call(() => r2.createDoc(window.__docArgs(idSrc)))]; o.foreignSame = snap2 === (await window.__portable(n2));
      o.own = (await window.__call(() => r1.createDoc(window.__docArgs(id1)))); const a = await r1.reviseDoc({ docId: (await r1.createDoc(window.__docArgs(await r1.newOpId()))).value.docId, expectedLatestRevNo: 1, title: 'x', body: 'y', opId: id1 }); o.reuseKind = a.code; // 同じ操作 ID を別種の操作に使うと衝突
      // 読み取り専用の過去結果照会は書き込みを発生させない
      const b4 = await window.__portable(db); const look = await repo.opResult(used); o.lookup = [look?.kind ?? null, b4 === (await window.__portable(db))];
      return o;
    }, { db, n1, n2 });
    eq(r.arbitrary, ['invalid_op_id', 'invalid_op_id', 'invalid_op_id', 'invalid_op_id'], '任意文字列の操作 ID は全入口で拒否: ' + JSON.stringify(r));
    eq([r.replay, r.conflict], [[true, true], 'op_conflict'], '冪等再送は維持・入力違いは衝突');
    eq([r.afterRestore, r.reconnect, r.rejectedSame, r.freshOk], [['stale_operation', 'stale_operation'], ['stale_operation', 'stale_operation'], true, true], '現地復元後は記録の有無・再接続に関わらず旧世代の ID を拒否（拒否は全ストア不変）: ' + JSON.stringify(r));
    eq(r.ids, [true, true, true], '同じバックアップ由来の別隔離 DB は DB 固有 ID が異なる（世代の数値は同じでも区別される）');
    eq([r.foreign, r.foreignSame], [['foreign_operation', 'foreign_operation'], true], '別 DB の操作 ID は拒否（全ストア不変）: ' + JSON.stringify(r));
    eq([r.own, r.reuseKind, r.lookup], ['ok', 'op_conflict', ['doc.create', true]], '自 DB の操作は成功・別種への流用は衝突・照会は読み取り専用');
  });

  // ===================== H-G03 / HR-03・S-06: 下書きセッション =====================
  test('HD01', [6, 9], 'HR-03/S-06: 終了済みセッションは、終了前バックアップの現地復元・再接続・新規隔離復元のいずれでも書き込みを再開できない。復元した下書きの内容は参照でき、再編集は正当な新規セッションで行う', async (env) => {
    const { p } = await prep(env); const db = env.uniq(); const nf = env.uniq() + '_hd1';
    const r = await p.evaluate(async ({ db, nf }) => {
      const { h, backup } = window.proto; await h.mk(db); const repo = h.repo(db); const o = {};
      const docId = (await h.doc(repo, 'dd')).value.docId; const s1 = await repo.newSessionId(); const args = (sid, extra = {}) => ({ sessionId: sid, docId, baseRevNo: 1, title: 't', body: 'b', ...extra });
      o.save = (await repo.saveDraft(args(s1))).ok; const pre = (await backup.exportBackup(repo.db)).text;
      o.end = (await repo.endDraft(s1)).ok; o.late = await window.__call(() => repo.saveDraft(args(s1))); const post = (await backup.exportBackup(repo.db)).text;
      window.__rawIds = true; o.raw = [await window.__call(() => repo.saveDraft(args('s1'))), await window.__call(() => repo.saveDraft(args(42))), await window.__call(() => repo.endDraft(7))]; window.__rawIds = false;
      // 終了前のバックアップを現地復元
      o.ip1 = (await window.__ip(repo, pre)).ok; const verify1 = await repo.verifyAll(); await repo.load();
      const st = await window.__snapAll(db); o.draftContent = st.drafts.some((d) => d.id === s1 && d.body === 'b'); // 内容は参照できる
      o.after1 = await window.__call(() => repo.saveDraft(args(s1))); const rr = await window.__openRepo(db); o.reconnect = await window.__call(() => rr.saveDraft(args(s1))); // 再接続しても復活しない
      const s2 = await rr.newSessionId(); o.newSession = (await rr.saveDraft(args(s2, { body: 'edited' }))).ok;
      // 終了後のバックアップを現地復元（終了記録の保全）
      o.ip2 = (await window.__ip(rr, post)).ok; await rr.load(); o.after2 = await window.__call(() => rr.saveDraft(args(s1))); o.ended = (await window.__snapAll(db)).endedDrafts.some((e) => e.id === s1);
      // 新規隔離復元（別 DB のセッション）
      o.fresh = (await backup.restoreIntoFresh(nf, pre)).ok; const rf = await window.__openRepo(nf); o.freshOld = await window.__call(() => rf.saveDraft(args(s1))); o.freshContent = (await window.__snapAll(nf)).drafts.some((d) => d.id === s1);
      const sf = await rf.newSessionId(); o.freshNew = (await rf.saveDraft(args(sf))).ok; o.crossDb = await window.__call(() => rr.saveDraft(args(sf)));
      o.problems = [verify1.length, (await rf.verifyAll()).length, (await rr.verifyAll()).length];
      return o;
    }, { db, nf });
    eq([r.save, r.end, r.late], [true, true, 'session_ended'], '前提: 終了後の遅延保存は拒否: ' + JSON.stringify(r));
    eq(r.raw, ['invalid_session_id', 'bad_input', 'bad_input'], '任意文字列・数値のセッション ID は拒否（数値 ID は保存側で受理しない）');
    eq([r.ip1, r.draftContent, r.after1, r.reconnect, r.newSession], [true, true, 'stale_session', 'stale_session', true], '終了前バックアップの現地復元: 内容は参照でき、旧セッションは再開できず、新規セッションは保存できる: ' + JSON.stringify(r));
    eq([r.ip2, r.after2, r.ended], [true, 'stale_session', true], '終了後のバックアップ: 終了記録は保全され、旧セッションは再開できない');
    eq([r.fresh, r.freshOld, r.freshContent, r.freshNew, r.crossDb], [true, 'foreign_session', true, true, 'foreign_session'], '新規隔離復元: 旧セッションは別 DB として拒否・内容は参照可・新規セッションは保存可: ' + JSON.stringify(r));
    eq(r.problems, [0, 0, 0], '整合性検査は問題なし');
  });

  // ===================== H-G04 / HR-04・HR-06・S-08: 主キー・参照・保存値 =====================
  test('HR01', [6, 9], 'HR-04: 差し替えられた旧版パーサが不正な参照・主キーを返しても、新保存基盤が独立に検査して取り込みを拒否し（DB 不変）、正当なデータは取り込める', async (env) => {
    const { p } = await prep(env); const db = env.uniq();
    const r = await p.evaluate(async ({ db }) => {
      const { h, migrate } = window.proto; const o = {}; const iso = '2026-01-01T00:00:00.000Z';
      const text = JSON.stringify({ app: 'ai-dev-control', exportedAt: iso, data: { schemaVersion: 2 } });
      const P = { id: 'p1', name: 'P' }, A = { id: 'a1', name: 'A' };
      const fake = (data) => ({ parseBackup: () => ({ ok: true, data: { projects: [], agents: [], tasks: [], workSessions: [], ...data } }) });
      const cases = { taskProject: { tasks: [{ id: 't1', projectId: 'nope', title: 'x' }] }, assignee: { projects: [P], tasks: [{ id: 't1', projectId: 'p1', title: 'x', assigneeAgentId: 'ghost' }] }, wsAgent: { projects: [P], workSessions: [{ id: 'w1', projectId: 'p1', agentId: 'ghost' }] },
        wsTaskProject: { projects: [P, { id: 'p2', name: 'Q' }], agents: [A], tasks: [{ id: 't1', projectId: 'p2', title: 'x' }], workSessions: [{ id: 'w1', projectId: 'p1', agentId: 'a1', taskId: 't1' }] }, numericKey: { projects: [{ id: 7, name: 'N' }] }, emptyKey: { projects: [{ id: '', name: 'N' }] } };
      o.cases = {}; for (const [k, d] of Object.entries(cases)) { await h.mk(db + k, { seed: false }); const repo = h.repo(db + k); const b = await window.__portable(db + k); const x = await migrate.importV01(repo, text, { legacy: fake(d) }); o.cases[k] = [x.ok ? 'ok' : x.code, b === (await window.__portable(db + k))]; }
      await h.mk(db + 'ok', { seed: false }); o.control = (await migrate.importV01(h.repo(db + 'ok'), text, { legacy: fake({ projects: [P], agents: [A], tasks: [{ id: 't1', projectId: 'p1', title: 'x', assigneeAgentId: 'a1' }], workSessions: [{ id: 'w1', projectId: 'p1', agentId: 'a1', taskId: 't1' }] }) })).value?.status;
      return o;
    }, { db });
    for (const [k, v] of Object.entries(r.cases)) eq(v, ['integrity', true], `不正な参照・主キー（${k}）は独立検査で拒否され、DB は不変: ` + JSON.stringify(v));
    eq(r.control, 'imported', '正当なデータは取り込める');
  });

  test('HV01', [6, 9], 'HR-06/S-08: 配列の追加プロパティ・孤立サロゲート（値・キー）・非有限数等を全ての値受付入口が拒否し、正当な値（null・小数・Unicode・エスケープ）はバックアップ往復で同値。不正な epoch ヘッダは拒否する', async (env) => {
    const { p } = await prep(env); const db = env.uniq(); const nf = env.uniq() + '_hv1';
    const r = await p.evaluate(async ({ db, nf }) => {
      const { h, backup } = window.proto; await h.mk(db); const repo = h.repo(db); const o = {}; const C = window.__call;
      const arr = [1, 2]; arr.extra = 'x'; const bad = { 'arrayExtra': arr, 'loneValue': '\ud800', 'loneKey': { ['\udc00k']: 1 }, 'nan': NaN, 'negZero': -0, 'inf': Infinity, 'undef': undefined, 'big': 2 ** 60, 'bigint': 10n, 'fn': () => 1, 'date': new Date(0), 'map': new Map(), 'sparse': (() => { const a = [1]; a[2] = 3; return a; })() };
      o.put = {}; o.draft = {}; o.doc = {};
      for (const [k, v] of Object.entries(bad)) {
        o.put[k] = await C(() => repo.putEntity('projects', { id: 'pv_' + k, name: 'N', extra: v }));
        o.draft[k] = await C(async () => repo.saveDraft({ sessionId: await repo.newSessionId(), title: 't', body: 'b', extra: v }));
        o.doc[k] = await C(async () => repo.createDoc(window.__docArgs(await repo.newOpId(), { git: { ref: v } })));
      }
      o.loneTitle = await C(async () => repo.createDoc(window.__docArgs(await repo.newOpId(), { title: 'a\ud800b' })));
      // 正当な値の往復同値性
      const good = { n: null, d: 0.1, neg: -1.5, e: 'é日本語😀', esc: '\u0000\n\t"\\/', z: [0, 1, [2]], deep: { a: { b: [null] } } };
      o.goodPut = await C(() => repo.putEntity('projects', { id: 'good', name: 'G', ...good }));
      const text = (await backup.exportBackup(repo.db)).text; o.fresh = (await backup.restoreIntoFresh(nf, text)).ok;
      const a = (await window.__snapAll(db)).projects.find((x) => x.id === 'good'), b = (await window.__snapAll(nf)).projects.find((x) => x.id === 'good'); o.same = JSON.stringify(a) === JSON.stringify(b) && JSON.stringify(a) === JSON.stringify({ id: 'good', name: 'G', ...good });
      // header epoch
      o.epoch = {}; for (const [k, v] of Object.entries({ str: '5', neg: -1, frac: 1.5, huge: 2 ** 60, zero: 0, nul: null })) { const t = await window.__forge(text, ({ header }) => { header.epoch = v; }); o.epoch[k] = (await backup.restoreIntoFresh(nf + k, t)).code; }
      const t7 = await window.__forge(text, ({ header }) => { header.epoch = 7; }); const ok7 = await backup.restoreIntoFresh(nf + 'seven', t7); o.epoch7 = [ok7.ok, (await (await window.__openRepo(nf + 'seven')).state()).epoch];
      const t0 = await window.__forge(text, ({ header }) => { delete header.epoch; }); o.noEpoch = (await backup.restoreIntoFresh(nf + 'none', t0)).ok;
      o.problems = (await repo.verifyAll()).length;
      return o;
    }, { db, nf });
    for (const grp of ['put', 'draft', 'doc']) for (const [k, v] of Object.entries(r[grp])) assert(['bad_input', 'throw:bad_input'].includes(v), `${grp}: ${k} は拒否される（受理=${v}）`);
    assert(['bad_input', 'throw:bad_input'].includes(r.loneTitle), '孤立サロゲートを含む題名は拒否: ' + r.loneTitle);
    eq([r.goodPut, r.fresh, r.same], ['ok', true, true], '正当な値は往復で同値: ' + JSON.stringify(r));
    for (const [k, v] of Object.entries(r.epoch)) eq(v, 'invalid_epoch', `不正な epoch（${k}）は拒否`);
    eq([r.epoch7, r.noEpoch, r.problems], [[true, 8], true, 0], 'epoch が有効なら新しい世代は epoch+1、欠落でも復元できる');
  });

  // ===================== H-G06 / HR-07・S-04: 旧版由来の長い ID =====================
  test('HL01', [6, 9], 'HR-07/S-04: 旧版パーサ経由で取り込んだ 300 バイトの ID を、編集・参照・削除・出力・現地復元・隔離復元・再出力で保持する。新規の長い ID（257 バイト以上）は拒否し、互換扱いを新規 ID の迂回に使えない。上限超過の取り込みは原子的に拒否', async (env) => {
    env.requireLegacy(); const { p } = await prep(env); const db = env.uniq(); const nf = env.uniq() + '_hl1';
    const r = await p.evaluate(async ({ db, nf }) => {
      const { h, migrate, backup, legacy } = window.proto; const o = {}; const iso = '2026-01-01T00:00:00.000Z'; const L = (s) => 'あ'.repeat(100) + s; // 300 バイト + 接尾辞
      o.bytes = new TextEncoder().encode(L('')).length;
      const text = JSON.stringify({ app: 'ai-dev-control', exportedAt: iso, data: { schemaVersion: 2, projects: [{ id: L('p'), name: 'P', status: 'active', createdAt: iso, updatedAt: iso }], agents: [{ id: L('a'), name: 'A', kind: 'other', roles: ['developer'] }],
        tasks: [{ id: L('t'), projectId: L('p'), title: 'T', status: 'todo', links: {}, ownerApproved: false, createdAt: iso, updatedAt: iso, assigneeAgentId: L('a') }], workSessions: [{ id: L('w'), projectId: L('p'), agentId: L('a'), taskId: L('t'), source: 'manual', durationMinutes: 5 }] } });
      await h.mk(db, { seed: false }); const repo = h.repo(db); const imp = await migrate.importV01(repo, text, { legacy }); o.imp = imp.ok ? imp.value?.status : imp.code; await repo.load();
      o.edit = [await window.__call(() => repo.putEntity('projects', { id: L('p'), name: 'P2', status: 'active', createdAt: iso, updatedAt: iso })), await window.__call(() => repo.putEntity('tasks', { id: L('t'), projectId: L('p'), title: 'T2', assigneeAgentId: L('a') })), await window.__call(() => repo.putEntity('workSessions', { id: L('w'), projectId: L('p'), agentId: L('a'), taskId: L('t'), source: 'manual', durationMinutes: 6 }))];
      o.newLong = [await window.__call(() => repo.putEntity('projects', { id: L('new'), name: 'N' })), await window.__call(() => repo.putEntity('agents', { id: 'x'.repeat(257), name: 'N' })), await window.__call(() => repo.putEntity('agents', { id: 'x'.repeat(256), name: 'N' }))];
      const c = await repo.createDoc({ projectId: L('p'), taskId: L('t'), docType: 'instruction', title: 'T', body: 'B', opId: await repo.newOpId(), authorAgentId: L('a') }); o.doc = c.ok ? 'ok' : c.code;
      const sid = await repo.newSessionId(); o.draft = (await repo.saveDraft({ sessionId: sid, docId: c.value?.docId, baseRevNo: 1, title: 't', body: 'b' })).ok; o.verify = (await repo.verifyAll()).length;
      const ex = await backup.exportBackup(repo.db); o.export = ex.ok; const f = await backup.restoreIntoFresh(nf, ex.text); o.fresh = f.ok; const rf = await window.__openRepo(nf);
      o.same = (await window.__portable(db)).replace(/"epoch":\d+/g, '') === (await window.__portable(nf)).replace(/"epoch":\d+/g, '').replace(/g\d+\./g, 'g1.'); const ex2 = await backup.exportBackup(rf.db); o.reexport = ex2.ok; const f2 = await backup.restoreIntoFresh(nf + '2', ex2.text); o.refresh = f2.ok;
      o.ip = (await window.__ip(repo, ex.text)).ok; await repo.load(); o.afterIp = (await repo.verifyAll()).length;
      o.editFresh = [await window.__call(() => rf.putEntity('projects', { id: L('p'), name: 'P3', status: 'active', createdAt: iso, updatedAt: iso }))];
      // 削除（参照の逆順）
      const conf = await h.conf(rf); o.del = [await window.__call(() => rf.deleteDocFull(c.value.docId, { confirmed: conf })), await window.__call(() => rf.deleteEntity('workSessions', L('w'))), await window.__call(() => rf.deleteEntity('tasks', L('t'))), await window.__call(() => rf.deleteEntity('agents', L('a'))), await window.__call(() => rf.deleteEntity('projects', L('p')))];
      // 上限超過（レコード 8MiB 超）の取り込みは原子的に拒否
      await h.mk(db + 'big', { seed: false }); const rb = h.repo(db + 'big'); const b4 = await window.__portable(db + 'big');
      const huge = JSON.stringify({ app: 'ai-dev-control', exportedAt: iso, data: { schemaVersion: 2, projects: [{ id: L('p'), name: 'x'.repeat(8 * 1024 * 1024 + 10), status: 'active', createdAt: iso, updatedAt: iso }], agents: [], tasks: [], workSessions: [] } });
      const hx = await migrate.importV01(rb, huge, { legacy }); o.huge = [hx.ok ? 'ok' : hx.code, b4 === (await window.__portable(db + 'big'))];
      return o;
    }, { db, nf });
    eq([r.bytes, r.imp], [300, 'imported'], '前提: 300 バイト超の旧版 ID を旧版パーサ経由で取り込める: ' + JSON.stringify(r));
    eq(r.edit, ['ok', 'ok', 'ok'], '取り込んだ長い ID の編集（参照を維持した更新）が通る: ' + JSON.stringify(r));
    eq(r.newLong, ['id_too_long', 'id_too_long', 'ok'], '新規の長い ID は拒否（互換扱いは既存の記録の更新に限る）・256 バイトは許可');
    eq([r.doc, r.draft, r.verify, r.export, r.fresh, r.same, r.reexport, r.refresh, r.ip, r.afterIp], ['ok', true, 0, true, true, true, true, true, true, 0], '長い ID を含む文書・下書きの保存・出力・隔離復元・再出力・再復元・現地復元: ' + JSON.stringify(r));
    eq(r.del, ['ok', 'ok', 'ok', 'ok', 'ok'], '長い ID の削除（参照の逆順）: ' + JSON.stringify(r.del)); eq(r.huge, ['record_too_large', true], '上限超過の取り込みは原子的に拒否');
  });

  // ===================== H-G05 / HR-05: 派生行と容量 =====================
  test('HC01', [6, 9], 'HR-05: 8MiB ちょうどの操作結果を含むバックアップを復元しても、復元が既存行を書き換えて増やさず（retired 印を付けない）、復元成功後に通常出力でき、再復元できる。現地復元・隔離復元の双方', async (env) => {
    const { p } = await prep(env); const db = env.uniq(); const tgt = env.uniq(); const nf = env.uniq() + '_hc1';
    const r = await p.evaluate(async ({ db, tgt, nf }) => {
      const { h, backup, store } = window.proto; await h.mk(db); const repo = h.repo(db); const o = {}; const c = await repo.createDoc(window.__docArgs(await repo.newOpId())); const text = (await backup.exportBackup(repo.db)).text; const st = await repo.state();
      const value = (n) => ({ opId: `g${st.epoch}.${st.dbId}.big`, kind: 'doc.create', fingerprint: 'f', epoch: st.epoch, result: { docId: c.value.docId, pad: 'x'.repeat(n) }, createdSeq: 1 });
      const n = store.MAX_RECORD_LINE_BYTES - store.recordLineBytes('opResults', value(0)); const big = value(n); o.lineBytes = store.recordLineBytes('opResults', big);
      const forged = await window.__forge(text, ({ recs }) => { recs.push({ type: 'rec', store: 'opResults', value: big }); });
      // 隔離復元 → 通常出力 → 再復元
      o.fresh = (await backup.restoreIntoFresh(nf, forged)).ok; const rf = await window.__openRepo(nf); const e1 = await backup.exportBackup(rf.db); o.export1 = e1.ok ? 'ok' : e1.code; o.fresh2 = e1.ok ? (await backup.restoreIntoFresh(nf + '2', e1.text)).ok : null;
      // 現地復元: 既存の操作結果がある DB に復元し、行が書き換えられないこと
      await h.mk(tgt); const tr = h.repo(tgt); await tr.createDoc(window.__docArgs(await tr.newOpId('t1'))); o.ip = (await window.__ip(tr, forged)).ok; await tr.load();
      const rows = (await window.__snapAll(tgt)).opResults; o.retired = rows.filter((x) => x.retired).length; o.bigRow = rows.some((x) => store.recordLineBytes('opResults', x) === store.MAX_RECORD_LINE_BYTES);
      const e2 = await backup.exportBackup(tr.db); o.export2 = e2.ok ? 'ok' : e2.code; o.fresh3 = e2.ok ? (await backup.restoreIntoFresh(nf + '3', e2.text)).ok : null; o.problems = (await tr.verifyAll()).length;
      return o;
    }, { db, tgt, nf });
    eq(r.lineBytes, 8 * 1024 * 1024, '前提: 操作結果の行が 8MiB ちょうど');
    eq([r.fresh, r.export1, r.fresh2], [true, 'ok', true], '隔離復元後に通常出力でき、再復元できる: ' + JSON.stringify(r));
    eq([r.ip, r.retired, r.bigRow, r.export2, r.fresh3, r.problems], [true, 0, true, 'ok', true, 0], '現地復元は既存行を増やさず（retired 印なし）、通常出力・再復元できる: ' + JSON.stringify(r));
  });

  // ===================== H-G08 / HR-09・S-07: バックアップ互換・処理予算 =====================
  test('HB01', [6, 9], 'HR-09/S-07: UTF-8 計数は中間バッファなしで TextEncoder と一致する。旧形式（epoch 欠落・retired 付きの旧行）は読み取れ、バックアップは DB 固有 ID を持ち込まない。ダイジェスト不一致は拒否。予算超過は複製前に拒否', async (env) => {
    const { p } = await prep(env); const db = env.uniq(); const nf = env.uniq() + '_hb1';
    const r = await p.evaluate(async ({ db, nf }) => {
      const { backup, h } = window.proto; const { utf8Bytes } = await import('/tools/prototype/phase-2b0/lib/utf8.mjs'); const o = {};
      const samples = ['', 'abc', 'é', '日本語', '😀', 'a😀b', '\ud800', 'x\udc00', '\ud83d', '😀', '\u0000\u007f\u0080߿ࠀ￿', 'あ'.repeat(1000) + '😀'.repeat(500)];
      o.utf8 = samples.every((s) => utf8Bytes(s) === new TextEncoder().encode(s).length);
      const text = await window.__mkBackup(db); const hdr = JSON.parse(text.split('\n')[0]); o.headerKeys = Object.keys(hdr).filter((k) => /db|id/i.test(k));
      const a = await backup.restoreIntoFresh(nf + 'a', text), b = await backup.restoreIntoFresh(nf + 'b', text); const sa = await (await window.__openRepo(nf + 'a')).state(), sb = await (await window.__openRepo(nf + 'b')).state(); const s0 = await h.repo(db).state();
      o.dbIds = [a.ok, b.ok, sa.dbId !== sb.dbId, sa.dbId !== s0.dbId, sa.epoch === sb.epoch && sa.epoch > s0.epoch];
      const old = await window.__forge(text, ({ header, recs }) => { delete header.epoch; for (const x of recs) if (x.store === 'opResults') x.value.retired = true; }); const f = await backup.restoreIntoFresh(nf + 'old', old); o.old = [f.ok, (await window.__snapAll(nf + 'old')).opResults.every((x) => x.retired === true)];
      const tampered = text.replace('"title":"T g1"', '"title":"T g9"'); o.digest = [tampered !== text, (await backup.restoreIntoFresh(nf + 'dg', tampered)).code];
      const big = new Uint8Array(3 * 1024 * 1024); o.budget = (await backup.restoreIntoFresh(nf + 'bg', big, { budgetBytes: 1024 * 1024 })).code; o.noDb = !(await indexedDB.databases()).some((x) => x.name.startsWith(nf + 'bg'));
      return o;
    }, { db, nf });
    eq([r.utf8, r.headerKeys], [true, []], 'UTF-8 計数の一致・バックアップに DB 固有 ID を含めない: ' + JSON.stringify(r));
    eq(r.dbIds, [true, true, true, true, true], '同じバックアップから作った隔離 DB は互いに異なる DB 固有 ID・元より後の世代を持つ');
    eq(r.old, [true, true], '旧形式（epoch 欠落・retired 付きの旧行）を読み取れる'); eq(r.digest, [true, 'digest_mismatch'], 'ダイジェスト不一致は拒否'); eq([r.budget, r.noDb], ['over_budget', true], '予算超過は拒否され、領域も作られない');
  });

  // ===================== 内部レビュー指摘の回帰（2B-0H） =====================
  test('HX01', [6, 9], '内部レビュー: カタログ DB 名・予約接頭辞・文字列でない名前は論理名にできない。何も作らなかった失敗で名前を退役させない。release は他の論理名の生きている物理 DB を回収対象にしない', async (env) => {
    const { p } = await prep(env); const a = env.uniq(), b = env.uniq();
    const r = await p.evaluate(async ({ a, b }) => {
      const { store, backup, catalog } = window.proto; const o = {};
      o.names = [];
      for (const bad of ['adc-catalog', 'adc-x', '', 5, ['x'], null]) o.names.push([await window.__err(async () => (await store.openDb(bad)).close()), (await backup.createIsolatedForTest(bad)).code]);
      o.catalogUntouched = !(await catalog.entryOf('adc-catalog'));
      const ia = await backup.createIsolatedForTest(a); ia.db.close(); const ib = await backup.createIsolatedForTest(b); ib.db.close();
      await catalog.release(a, ib.physical); // 他の論理名の物理名での不正な release
      o.guard = [await catalog.isGarbage(ib.physical), await catalog.physicalOf(b) === ib.physical];
      return o;
    }, { a, b });
    eq(r.names.every(([x, y]) => x === 'InvalidName' && y === 'invalid_name'), true, '不正な論理名は拒否: ' + JSON.stringify(r.names)); eq(r.catalogUntouched, true, 'カタログ自身の名前を確保しない');
    eq(r.guard, [false, true], '他の論理名の物理名を release しても garbage に入らない');
  });
  test('HX02', [6, 9], '内部レビュー: 保存後の再直列化で行が上限を超えるファイル（1e9 表記）・null 行は検証で拒否される（例外にしない）', async (env) => {
    const { p } = await prep(env); const db = env.uniq();
    const r = await p.evaluate(async ({ db }) => {
      const { backup } = window.proto; const text = await window.__mkBackup(db); const o = {};
      const lines = text.split('\n'); lines.pop(); const header = JSON.parse(lines[0]); const recs = lines.slice(1, -1).map((l) => JSON.parse(l));
      const pad = '[' + Array(900000).fill('1e9').join(',') + ']'; // ファイル上は約 3.6MiB、保存後（1000000000）は約 9.9MiB
      recs.push({ type: 'rec', store: 'projects', value: { id: 'big', name: 'B', pad: ['__PAD__'] } }); const counts = {}; for (const s of header.stores) counts[s] = 0; for (const x of recs) counts[x.store]++; header.counts = counts;
      const body = JSON.stringify(header) + '\n' + recs.map((x) => JSON.stringify(x).replace('["__PAD__"]', pad) + '\n').join('');
      const forged = body + JSON.stringify({ type: 'footer', complete: true, counts, sha256: await window.proto.canon.sha256Hex(body) }) + '\n';
      o.rawLineBytes = Math.max(...forged.split('\n').map((l) => l.length));
      o.exp = (await backup.validateBackup(forged)).code;
      o.nulls = []; for (const t of ['null\nnull\n', '[]\n[]\n', '1\n2\n']) o.nulls.push(await window.__call(() => backup.validateBackup(t)));
      const hdr = JSON.stringify(header);
      for (const rec of ['null', '[]', '5']) { const b2 = hdr + '\n' + rec + '\n'; const t2 = b2 + JSON.stringify({ type: 'footer', complete: true, counts: header.counts, sha256: await window.proto.canon.sha256Hex(b2) }) + '\n'; o.nulls.push(await window.__call(() => backup.validateBackup(t2))); }
      return o;
    }, { db });
    eq(r.rawLineBytes < 8 * 1024 * 1024, true, 'ファイル上の行は上限未満（保存後に超える入力）: ' + r.rawLineBytes); eq(r.exp, 'line_too_large', '保存後の行長で拒否する');
    eq(r.nulls.every((x) => !x.startsWith('throw:')), true, 'null・配列・数値の行で例外にしない: ' + JSON.stringify(r.nulls));
  });
}
