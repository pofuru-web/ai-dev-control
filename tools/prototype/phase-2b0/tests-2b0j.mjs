// Phase 2B-0I: 安全境界の最終補正（I-H01・I-M01〜I-M06・I-L*）に対する反証・回帰試験（I-G01〜I-G08）。合成データのみ。
// 単一の反例ではなく「入力分類（V01〜V20。docs/v0.2/storage-invalid-input-matrix.md）× 全書き込み入口」で検査する。
// 拒否の試験は拒否コードだけでなく、拒否前後の全ストア・メタの不変（P-08）を確認する。正常データを過剰に拒否しないことも同じ試験で確認する。
import { SETUP } from './tests-2b0d.mjs';
export function register({ test, assert, eq }) {
  const HELP = `
    window.__ip = async (repo, text) => { const { backup, h } = window.proto; const conf = await h.conf(repo); const L = await backup.acquireRestoreLease(repo, 'own', { ttlMs: 60000 }); const r = await backup.applyRestore(repo, text, { token: L.value.token, confirmed: conf }); if (!r.ok) await backup.releaseRestoreLease(repo, L.value.token); return r; };
    window.__call = async (f) => { try { const r = await f(); return r?.ok === true ? 'ok' : (r?.code ?? 'no_code'); } catch (e) { return 'throw:' + (e?.code ?? e?.name ?? String(e)); } };
    window.__docArgs = (opId, extra = {}) => ({ projectId: 'p1', taskId: 't1', docType: 'instruction', title: 'T', body: 'B', opId, ...extra });
    window.__same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
    window.__all = async (name) => { const s = await window.__snapAll(name); const o = {}; for (const k of window.proto.backup.PORTABLE) o[k] = s[k]; return JSON.stringify(o); }; /* 可搬ストアの全内容（復元のリース操作によるメタの変化は含めない） */
    /* 往復の意味比較: 世代・DB 固有 ID・復元イベント・メタを除いた可搬ストアの内容 */
    window.__sem = async (name) => { const s = await window.__snapAll(name); const o = {}; for (const k of window.proto.backup.PORTABLE) o[k] = (s[k] ?? []).filter((r) => !(k === 'events' && String(r.id).startsWith('evrestore/'))); return JSON.stringify(o); };
    window.__roundtrip = async (repo, name, label) => { /* 出力 → 検証 → 隔離復元 → 再出力 → 再復元 → 意味比較 */
      const { backup } = window.proto; const ex = await backup.exportBackup(repo.db); if (!ex.ok) return label + ':export:' + ex.code; const v = await backup.validateBackup(ex.text); if (!v.ok) return label + ':validate:' + v.code + JSON.stringify(v.detail ?? '').slice(0, 120);
      window.__rtn = (window.__rtn ?? 0) + 1; const a = name + '_rt1_' + window.__rtn, b = name + '_rt2_' + window.__rtn; const r1 = await backup.restoreIntoFresh(a, ex.text); if (!r1.ok) return label + ':fresh1:' + r1.code;
      const ra = await window.__openRepo(a); const ex2 = await backup.exportBackup(ra.db); if (!ex2.ok) return label + ':export2:' + ex2.code; const r2 = await backup.restoreIntoFresh(b, ex2.text); if (!r2.ok) return label + ':fresh2:' + r2.code;
      const s0 = await window.__sem(a), s1 = await window.__sem(b); if (s0 !== s1) return label + ':semantic_diff'; return 'ok'; };`;
  const prep = async (env) => { const c = await env.ctx(); const p = await env.page(c); await p.evaluate(SETUP + HELP + ';0'); return { c, p }; };

  // ===================== I-G01 / I-H01・I-01: 全 ID 項目の型・空値検査（入力分類 V01〜V05・V09・V11） =====================
  test('IA01', [6, 9], 'I-H01/I-01: 全ての書き込み入口が、ID・参照項目の不正な型・空値（"" ・0・false・数値・配列・オブジェクト・孤立サロゲート）を拒否し、拒否前後で全ストアが不変。null/省略が許される任意参照と正常な ID は受理し、成功後のバックアップ往復が成立する', async (env) => {
    const { p } = await prep(env); const db = env.uniq();
    const r = await p.evaluate(async ({ db }) => {
      const { h, backup } = window.proto; await h.mk(db); const repo = h.repo(db); const o = { rejected: [], accepted: [] }; window.__rawIds = true; // ハーネスの ID 変換を止める（発行済みの正規 ID だけを使い、不正値はそのまま本体へ渡す）
      const d0 = await repo.createDoc(window.__docArgs(await repo.newOpId())); const docId = d0.value.docId; const apr = await repo.approve({ docId, revNo: 1, opId: await repo.newOpId() });
      const bad = ['', 0, false, 1, true, [], {}, ['x'], 'a\uD800b', undefined]; // undefined は「省略」と同じなので、必須項目だけで拒否を期待する
      const snapBefore = await window.__all(db);
      const expectBad = async (label, fn) => { const code = await window.__call(fn); const same = (await window.__all(db)) === snapBefore; if (code === 'ok' || !same) o.rejected.push([label, code, same]); else o.accepted.push(label + ':' + code); };
      const sid = () => repo.newSessionId();
      { const s0 = await repo.state(); const fut = 's' + (s0.epoch + 1) + '.' + s0.dbId + '.x'; o.futureEnd = await window.__call(() => repo.endDraft(fut)); } // 未来世代のセッションは終了もできない
      for (const v of bad) {
        const tag = typeof v + ':' + JSON.stringify(v === undefined ? 'undef' : v);
        if (v !== undefined) {
          await expectBad('saveDraft.docId ' + tag, async () => repo.saveDraft({ sessionId: await sid(), docId: v, baseRevNo: 1, title: 't', body: 'b' }));
          await expectBad('createDoc.taskId ' + tag, async () => repo.createDoc(window.__docArgs(await repo.newOpId(), { taskId: v })));
          await expectBad('createDoc.authorAgentId ' + tag, async () => repo.createDoc(window.__docArgs(await repo.newOpId(), { authorAgentId: v })));
          await expectBad('putEntity.task.assignee ' + tag, async () => repo.putEntity('tasks', { id: 't9', projectId: 'p1', title: 'x', assigneeAgentId: v }));
          await expectBad('putEntity.ws.taskId ' + tag, async () => repo.putEntity('workSessions', { id: 'w9', projectId: 'p1', agentId: 'a1', taskId: v }));
        }
        await expectBad('createDoc.projectId ' + tag, async () => repo.createDoc(window.__docArgs(await repo.newOpId(), { projectId: v })));
        await expectBad('reviseDoc.docId ' + tag, async () => repo.reviseDoc({ docId: v, expectedLatestRevNo: 1, title: 't', body: 'b', opId: await repo.newOpId() }));
        await expectBad('approve.docId ' + tag, async () => repo.approve({ docId: v, revNo: 1, opId: await repo.newOpId() }));
        await expectBad('revoke.approvalId ' + tag, async () => repo.revoke({ docId, revNo: 1, approvalId: v, opId: await repo.newOpId() }));
        await expectBad('saveDraft.sessionId ' + tag, async () => repo.saveDraft({ sessionId: v, title: 't', body: 'b' }));
        await expectBad('endDraft ' + tag, async () => repo.endDraft(v));
        await expectBad('deleteDocFull.docId ' + tag, async () => repo.deleteDocFull(v, { confirmed: await h.conf(repo) }));
        await expectBad('putEntity.task.projectId ' + tag, async () => repo.putEntity('tasks', { id: 't9', projectId: v, title: 'x' }));
        await expectBad('putEntity.ws.agentId ' + tag, async () => repo.putEntity('workSessions', { id: 'w9', projectId: 'p1', agentId: v }));
        await expectBad('createDoc.links.target ' + tag, async () => repo.createDoc(window.__docArgs(await repo.newOpId(), { links: [{ kind: 'responds_to', targetDocId: v, targetRevNo: 1 }] })));
      }
      await expectBad('saveDraft.title non-string', async () => repo.saveDraft({ sessionId: await sid(), title: 5, body: 'b' }));
      await expectBad('saveDraft.body non-string', async () => repo.saveDraft({ sessionId: await sid(), title: 't', body: null }));
      await expectBad('saveDraft.baseRevNo without doc', async () => repo.saveDraft({ sessionId: await sid(), baseRevNo: 1, title: 't', body: 'b' }));
      void apr;
      // 正常: 任意参照の null・省略、日本語・絵文字・256 バイトの ID は受理される（過剰拒否しない）
      const okCalls = {
        draftNull: async () => repo.saveDraft({ sessionId: await sid(), docId: null, title: '', body: '' }),
        draftOmit: async () => repo.saveDraft({ sessionId: await sid(), title: 't', body: 'b' }),
        draftDoc: async () => repo.saveDraft({ sessionId: await sid(), docId, baseRevNo: 1, title: 't', body: 'b' }),
        docNulls: async () => repo.createDoc(window.__docArgs(await repo.newOpId(), { taskId: null, authorAgentId: null })),
        docOmit: async () => repo.createDoc({ projectId: 'p1', docType: 'instruction', title: 'T', body: 'B', opId: await repo.newOpId() }),
        jpEntity: async () => repo.putEntity('projects', { id: 'プロジェクト😀', name: 'JP' }),
        id256: async () => repo.putEntity('agents', { id: 'x'.repeat(256), name: 'long' }),
        taskAssigneeNull: async () => repo.putEntity('tasks', { id: 't8', projectId: 'p1', title: 'x', assigneeAgentId: null }),
        wsTaskNull: async () => repo.putEntity('workSessions', { id: 'w8', projectId: 'p1', agentId: 'a1', taskId: null }),
      };
      o.ok = {}; for (const [k, f] of Object.entries(okCalls)) o.ok[k] = await window.__call(f);
      o.roundtrip = await window.__roundtrip(repo, db, 'IA01');
      o.verify = JSON.stringify(await repo.verifyAll()); void backup;
      return o;
    }, { db });
    eq(r.futureEnd, 'stale_session', '未来世代のセッションの終了は拒否: ' + r.futureEnd);
    eq(r.rejected, [], '不正な ID・参照は全入口で拒否され、拒否前後で全ストアが不変: ' + JSON.stringify(r.rejected).slice(0, 700));
    assert(r.accepted.length > 100, '分類×入口の組を十分に実行した: ' + r.accepted.length);
    eq(Object.values(r.ok).every((x) => x === 'ok'), true, '正常な ID・任意参照の null/省略は受理: ' + JSON.stringify(r.ok));
    eq([r.roundtrip, r.verify], ['ok', '[]'], '受理されたデータでバックアップ往復が成立し、自己検証に不整合がない: ' + r.roundtrip + r.verify);
  });

  test('IA02', [6, 9], 'I-H01/I-01: 復元（バックアップ検証）側も、falsy・不正型の参照 ID（下書きの docId・タスクの projectId・文書の taskId 等）と、不正な形の操作結果を明示的に拒否し、検証が例外を投げない', async (env) => {
    const { p } = await prep(env); const db = env.uniq();
    const r = await p.evaluate(async ({ db }) => {
      const { backup, store, h } = window.proto; await h.mk(db); const repo = h.repo(db); const d = await repo.createDoc(window.__docArgs(await repo.newOpId())); await repo.saveDraft({ sessionId: await repo.newSessionId(), docId: d.value.docId, baseRevNo: 1, title: 't', body: 'b' });
      const text = (await backup.exportBackup(repo.db)).text; const o = {};
      const mutate = async (label, fn) => { const forged = await window.__forge(text, fn); const v = await backup.validateBackup(forged); o[label] = v.ok ? 'accepted' : v.code; };
      for (const [label, val] of [['empty', ''], ['zero', 0], ['false', false], ['num', 5], ['obj', {}]]) {
        await mutate('draft.docId ' + label, ({ recs }) => { for (const x of recs) if (x.store === 'drafts') x.value.docId = val; });
        await mutate('task.projectId ' + label, ({ recs }) => { for (const x of recs) if (x.store === 'tasks') x.value.projectId = val; });
        await mutate('doc.taskId ' + label, ({ recs }) => { for (const x of recs) if (x.store === 'documents') x.value.taskId = val; });
        await mutate('doc.authorAgentId ' + label, ({ recs }) => { for (const x of recs) if (x.store === 'documents') x.value.authorAgentId = val; });
      }
      const opShape = {
        notObject: () => 5, kindNumber: (v) => ({ ...v, kind: 7 }), kindUnknown: (v) => ({ ...v, kind: 'doc.explode' }), noResult: (v) => { const { result, ...q } = v; void result; return q; }, resultNull: (v) => ({ ...v, result: null }),
        badFingerprint: (v) => ({ ...v, fingerprint: 'zz' }), epochString: (v) => ({ ...v, epoch: '1' }), epochZero: (v) => ({ ...v, epoch: 0 }), extraKey: (v) => ({ ...v, extra: 1 }), resultNoDoc: (v) => ({ ...v, result: { ...v.result, docId: 0 } }),
        oldEpochGarbage: (v) => ({ ...v, epoch: 1, result: 'x' }),
      };
      for (const [label, f] of Object.entries(opShape)) await mutate('op.' + label, ({ recs }) => { for (const x of recs) if (x.store === 'opResults') x.value = f(x.value); });
      // 正当な過去の履歴: 旧世代で、対象の文書が完全削除されて存在しない操作結果は、保存データとして有効（履歴は現存を要求しない）
      const hist = await window.__forge(text, ({ header, recs }) => { header.epoch = 5; for (const x of recs) if (x.store === 'opResults') x.value.result = { ...x.value.result, docId: 'doc_gone' }; });
      const hv = await backup.validateBackup(hist); o.legitOldHistory = hv.ok ? 'accepted' : hv.code + JSON.stringify(hv.detail ?? '').slice(0, 100);
      // 検証関数が例外を投げない（想定外の形も {code} の配列で返す）
      o.noThrow = await (async () => { try { const pr = await store.verifySnapshot({ opResults: [{ opId: 'x', kind: { toString() { throw new Error('boom'); } } }, null, 5], drafts: [null], tasks: [{ id: 't', projectId: 7 }] }); return Array.isArray(pr) && pr.length > 0; } catch (e) { return 'threw:' + e.message; } })();
      return o;
    }, { db });
    const accepted = Object.entries(r).filter(([k, v]) => k !== 'noThrow' && k !== 'legitOldHistory' && v === 'accepted').map(([k]) => k);
    eq(accepted, [], '不正な参照型・不正な操作結果は検証で拒否される: ' + JSON.stringify(r));
    eq([r.legitOldHistory, r.noThrow], ['accepted', true], '正当な旧世代の履歴（対象が現存しない）は受理し、検証は想定外の形でも例外を投げない: ' + JSON.stringify([r.legitOldHistory, r.noThrow]));
  });

  test('IA03', [6, 9], '内部レビュー A: 破壊操作のフラグ（force）は真偽値だけ・falsy な reviewOutcome/acceptanceResult は黙って null にせず拒否・復元で取り込んだ別 DB／形式外の下書きも終了（削除）できるが保存はできない', async (env) => {
    const { p } = await prep(env); const db = env.uniq();
    const r = await p.evaluate(async ({ db }) => {
      const { h, backup } = window.proto; await h.mk(db); const repo = h.repo(db); const o = {}; window.__rawIds = true;
      const c = await repo.createDoc(window.__docArgs(await repo.newOpId())); await repo.approve({ docId: c.value.docId, revNo: 1, opId: await repo.newOpId() });
      const before = await window.__all(db);
      o.force = await window.__call(async () => repo.deleteDocFull(c.value.docId, { force: 'no', confirmed: await h.conf(repo) })); o.forceSame = before === (await window.__all(db));
      o.outcome = []; for (const v of ['', 0, false]) { o.outcome.push(await window.__call(async () => repo.createDoc(window.__docArgs(await repo.newOpId(), { reviewOutcome: v })))); o.outcome.push(await window.__call(async () => repo.createDoc(window.__docArgs(await repo.newOpId(), { acceptanceResult: v })))); }
      o.outcomeSame = before === (await window.__all(db));
      // 別 DB のセッション ID の下書きを持つバックアップを復元 → 終了でき、保存はできない
      await h.mk(db + '_src'); const src = h.repo(db + '_src'); const sid = await src.newSessionId(); await src.saveDraft({ sessionId: sid, title: 't', body: 'b' }); const text = (await backup.exportBackup(src.db)).text;
      o.fresh = (await backup.restoreIntoFresh(db + '_f', text)).ok; const rf = await window.__openRepo(db + '_f');
      o.save = await window.__call(() => rf.saveDraft({ sessionId: sid, title: 'x', body: 'y' })); o.end = await window.__call(() => rf.endDraft(sid)); const sn = await window.__snapAll(db + '_f');
      o.gone = [sn.drafts.length, sn.endedDrafts.length]; o.verify = JSON.stringify(await rf.verifyAll()); o.rt = await window.__roundtrip(rf, db, 'IA03');
      o.unknownEnd = await window.__call(() => rf.endDraft('nonexistent'));
      return o;
    }, { db });
    eq([r.force, r.forceSame, r.outcome, r.outcomeSame], ['bad_input', true, ['bad_input', 'bad_input', 'bad_input', 'bad_input', 'bad_input', 'bad_input'], true], '真偽値以外の force・falsy な結果項目は拒否され不変: ' + JSON.stringify(r));
    eq([r.fresh, r.save, r.end, r.gone, r.verify, r.rt, r.unknownEnd], [true, 'foreign_session', 'ok', [0, 1], '[]', 'ok', 'invalid_session_id'], '取り込んだ別 DB の下書きは終了できるが保存できず、存在しない ID の終了は拒否: ' + JSON.stringify(r));
  });

  test('IC02', [6, 9], '内部レビュー B: 別 DB・別世代で発行された履歴・下書き（終了記録つき・対象が現存しない操作結果）を含む有効なバックアップは、隔離復元・世代の低い DB への現地復元の後も、自身の出力が検証・再復元できる', async (env) => {
    const { p } = await prep(env); const db = env.uniq();
    const r = await p.evaluate(async ({ db }) => {
      const { backup, h } = window.proto; const o = {};
      await h.mk(db + '_a'); const A = h.repo(db + '_a'); const sid = await A.newSessionId(); await A.saveDraft({ sessionId: sid, title: 't', body: 'b' });
      const pre = (await backup.exportBackup(A.db)).text; await A.endDraft(sid); // 終了前
      const ip = await window.__ip(A, pre); await A.load(); o.ipA = ip.ok; // A は世代 2: 下書き s1・終了記録あり
      for (let i = 0; i < 2; i++) { const ex = (await backup.exportBackup(A.db)).text; await window.__ip(A, ex); await A.load(); } // 世代 4 まで進める
      const ex = (await backup.exportBackup(A.db)).text; o.validA = (await backup.validateBackup(ex)).ok;
      o.fresh = (await backup.restoreIntoFresh(db + '_f', ex)).ok; const rf = await window.__openRepo(db + '_f'); o.rtFresh = await window.__roundtrip(rf, db, 'IC02f'); o.verifyFresh = JSON.stringify(await rf.verifyAll());
      await h.mk(db + '_t'); const T = h.repo(db + '_t'); const ipT = await window.__ip(T, ex); o.ipT = ipT.ok ? 'ok' : ipT.code; await T.load(); o.rtT = await window.__roundtrip(T, db, 'IC02t'); o.verifyT = JSON.stringify(await T.verifyAll());
      // 履歴: 対象が現存しない旧世代の操作結果が積み重なっても、自身の出力を復元できる
      await h.mk(db + '_h'); const H = h.repo(db + '_h'); const old = (await backup.exportBackup(H.db)).text;
      await H.createDoc(window.__docArgs(await H.newOpId())); await window.__ip(H, old); await H.load(); await H.createDoc(window.__docArgs(await H.newOpId())); await window.__ip(H, old); await H.load();
      o.rtH = await window.__roundtrip(H, db, 'IC02h'); o.verifyH = JSON.stringify(await H.verifyAll());
      // verifySnapshot は不正な第 2 引数でも例外を投げない
      o.nullOpts = await (async () => { try { await window.proto.store.verifySnapshot({}, null); return 'ok'; } catch { return 'threw'; } })();
      return o;
    }, { db });
    eq([r.ipA, r.validA, r.fresh, r.rtFresh, r.verifyFresh, r.ipT, r.rtT, r.verifyT, r.rtH, r.verifyH, r.nullOpts], [true, true, true, 'ok', '[]', 'ok', 'ok', '[]', 'ok', '[]', 'ok'], '別 DB・別世代の履歴を含むバックアップの往復が成立: ' + JSON.stringify(r));
  });

  // ===================== I-G02 / I-M01・I-M02・I-02: 派生 ID の有界化と 512 バイト条件 =====================
  test('IB01', [6, 7, 9], 'I-M01/I-02: 新規生成の文書 ID は 256 バイト以内、復元が受理する既存の文書 ID は、暫定的な実装状態として 478 バイト（派生 ID が 512 以内に収まる範囲。正式な互換性上限ではない）まで。256 バイトの操作 ID から作る全派生 ID（文書・版・リンク・承認・イベント・完全削除イベント）が 512 バイト以内で、出力→検証→復元→再出力が成立する。479 バイト以上の文書 ID を持つファイルは（保留として）拒否し（拒否は全ストア不変）、257〜478 バイトの既存 ID は受理する', async (env) => {
    const { p } = await prep(env); const db = env.uniq();
    const r = await p.evaluate(async ({ db }) => {
      const { backup, store, h } = window.proto; await h.mk(db); const repo = h.repo(db); const o = {};
      const st = await repo.state(); const pre = 'g' + st.epoch + '.' + st.dbId + '.'; const maxSfx = (n) => 'あ'.repeat(0) + 'x'.repeat(n - pre.length); // 256 バイトちょうどの操作 ID
      const op1 = pre + maxSfx(256).slice(0); o.opBytes = new TextEncoder().encode(op1).length;
      window.__rawIds = true; const a = await repo.createDoc(window.__docArgs(op1)); o.createMax = a.ok ? 'ok' : a.code; const dA = a.value?.docId;
      o.docIdBytes = dA ? new TextEncoder().encode(dA).length : null;
      const op2 = pre + 'y'.repeat(256 - pre.length); const b = await repo.createDoc(window.__docArgs(op2, { links: [{ kind: 'responds_to', targetDocId: dA, targetRevNo: 1 }] })); o.createLinked = b.ok ? 'ok' : b.code;
      const op3 = pre + 'z'.repeat(256 - pre.length); const rv = await repo.reviseDoc({ docId: b.value.docId, expectedLatestRevNo: 1, title: 'r', body: 'r', opId: op3, links: [{ kind: 'responds_to', targetDocId: dA, targetRevNo: 1 }] }); o.revise = rv.ok ? 'ok' : rv.code;
      const op4 = pre + 'w'.repeat(256 - pre.length); const ap = await repo.approve({ docId: dA, revNo: 1, opId: op4 }); o.approve = ap.ok ? 'ok' : ap.code;
      window.__rawIds = false;
      o.roundtrip1 = await window.__roundtrip(repo, db, 'IB01a');
      const del = await repo.deleteDocFull(b.value.docId, { confirmed: await h.conf(repo) }); o.delete = del.ok ? 'ok' : del.code; // b は承認なし・被参照なし（a を参照する側）
      o.roundtrip2 = await window.__roundtrip(repo, db, 'IB01b');
      const maxLen = {}; const snap = await window.__snapAll(db); for (const s of ['documents', 'approvals', 'events', 'links']) maxLen[s] = Math.max(...snap[s].map((x) => new TextEncoder().encode(x.id).length));
      o.maxLen = maxLen; o.verify = JSON.stringify(await repo.verifyAll());
      // 文書 ID が N バイトのファイルを、ハッシュを再計算して整合させて作る（版の contentHash は docId を含むため、単純な書き換えは別の理由で拒否されてしまう）。
      await h.mk(db + '_m'); const rm = h.repo(db + '_m'); const dm = await rm.createDoc(window.__docArgs(await rm.newOpId())); const textM = (await backup.exportBackup(rm.db)).text;
      const revRow = textM.split('\n').filter(Boolean).map((l) => JSON.parse(l)).find((x) => x.type === 'rec' && x.store === 'revisions').value;
      const withDocId = async (n) => { const old = dm.value.docId; const nid = old + 'q'.repeat(n - new TextEncoder().encode(old).length);
        const { contentHash, hashVersion, createdSeq, opId, ...f } = revRow; void contentHash; void hashVersion; void createdSeq; void opId; const newHash = await window.proto.canon.hashRevision({ ...f, docId: nid, links: [] });
        return window.__forge(textM, ({ recs }) => { for (const x of recs) { const v = x.value; if (x.store === 'documents' && v.id === old) v.id = nid; if (x.store === 'events' && v.entityId === old) v.entityId = nid; if (x.store === 'opResults' && v.result?.docId === old) v.result.docId = nid; if (x.store === 'revisions' && v.docId === old) { v.docId = nid; v.contentHash = newHash; } } }); };
      const v256 = await backup.validateBackup(await withDocId(256)); o.ok256 = v256.ok ? 'ok' : v256.code + JSON.stringify(v256.detail ?? '').slice(0, 200);
      const v257 = await backup.validateBackup(await withDocId(257)); o.ok257 = v257.ok ? 'ok' : v257.code; // 過去の試作（'doc_' + 256 バイトの操作 ID）が生成した正当な文書 ID の長さ
      const v260 = await backup.validateBackup(await withDocId(260)); o.ok260 = v260.ok ? 'ok' : v260.code;
      const ip260 = await window.__ip(rm, await withDocId(260)); o.ip260 = ip260.ok ? 'ok' : ip260.code; await rm.load(); o.verify260 = JSON.stringify(await rm.verifyAll());
      o.rt260 = await window.__roundtrip(rm, db + '_m', 'IB01c');
      const opAp = await rm.newOpId();
      { const id260 = (await window.__snapAll(db + '_m')).documents[0].id; o.id260Bytes = new TextEncoder().encode(id260).length; window.__rawIds = true; // 260 バイトの既存文書 ID に対する通常操作（承認・改訂・完全削除）
        o.ops260 = [await window.__call(() => rm.approve({ docId: id260, revNo: 1, opId: opAp })), await window.__call(async () => rm.reviseDoc({ docId: id260, expectedLatestRevNo: 1, title: 'r', body: 'r', opId: await rm.newOpId() }))]; window.__rawIds = false;
        const dl = await rm.deleteDocFull(id260, { confirmed: await h.conf(rm), allowReferenced: false }); o.del260 = dl.ok ? 'ok' : dl.code; /* 承認のある文書の完全削除は既存契約どおり拒否される */ o.verifyAfter260 = JSON.stringify(await rm.verifyAll()); }
      o.fresh260 = (await backup.restoreIntoFresh(db + '_f0', await withDocId(260))).code ?? 'ok';
      { const v261 = await backup.validateBackup(await withDocId(261)); o.ok261 = v261.ok ? 'ok' : v261.code; const v478 = await backup.validateBackup(await withDocId(478)); o.ok478 = v478.ok ? 'ok' : v478.code; } // 261〜478 は派生 ID が 512 以内に収まる範囲（2B-0J: 260 は 2B-0F 以降の通常生成の最大にすぎず上限ではない）
      const long = await withDocId(479); const v = await backup.validateBackup(long); o.long479 = v.ok ? 'accepted' : v.code;
      const before = await window.__all(db + '_m'); const ip = await window.__ip(rm, long); o.ip479 = ip.code ?? 'ok'; o.ipSame = before === (await window.__all(db + '_m'));
      o.fresh479 = (await backup.restoreIntoFresh(db + '_f', long)).code ?? 'ok';
      o.long512 = (await backup.validateBackup(await withDocId(512))).code ?? 'accepted';
      void store;
      return o;
    }, { db });
    eq([r.opBytes, r.createMax, r.createLinked, r.revise, r.approve, r.delete], [256, 'ok', 'ok', 'ok', 'ok', 'ok'], '256 バイトの操作 ID から全操作が成功: ' + JSON.stringify(r));
    assert(r.docIdBytes <= 256, '文書 ID は 256 バイト以内: ' + r.docIdBytes);
    eq([r.roundtrip1, r.roundtrip2, r.verify], ['ok', 'ok', '[]'], '最大長の派生 ID を含むデータでバックアップ往復が成立: ' + JSON.stringify(r));
    for (const [s, n] of Object.entries(r.maxLen)) assert(n <= 512, s + ' の ID は 512 バイト以内: ' + n);
    eq([r.ok256, r.ok257, r.ok260, r.ip260, r.verify260, r.rt260, r.fresh260, r.id260Bytes, r.ops260, r.del260, r.verifyAfter260], ['ok', 'ok', 'ok', 'ok', '[]', 'ok', 'ok', 260, ['ok', 'ok'], 'has_approvals', '[]'], '過去の試作が生成し得た 257〜260 バイトの正当な文書 ID は検証・現地復元・隔離復元・往復が成立: ' + JSON.stringify(r));
    eq([r.ok261, r.ok478, r.long479, r.ip479, r.ipSame, r.fresh479, r.long512], ['ok', 'ok', 'accepted', 'ok', false, 'ok', 'accepted'], '【2B-0K で期待値を変更（承認: Phase 2B-0K §2・JR-02 案 1）】261〜512 バイトの既存文書 ID は、型・形式・参照整合・行サイズ・総容量の既存契約の範囲で受理される（旧期待: 479 バイト以上は integrity で保留拒否）。実在の旧 API 出力での検証は KB01: ' + JSON.stringify(r));
  });

  test('IB02', [6, 7, 9], 'I-M02: evrestore の衝突回避は有界（末尾に /<n>、n≤64）で、復元イベント ID は常に短く、復元直後の出力・検証・再復元が成立する。候補が尽きたら既存データを変更せず拒否する。反復復元でも ID は伸びない', async (env) => {
    const { p } = await prep(env); const db = env.uniq();
    const r = await p.evaluate(async ({ db }) => {
      const { backup, h } = window.proto; await h.mk(db); const repo = h.repo(db); await h.doc(repo, 'g1'); const o = {};
      const text = (await backup.exportBackup(repo.db)).text; const st0 = await repo.state(); const hdr = JSON.parse(text.split('\n')[0]);
      const nextSeq = Math.max(st0.changeSeq, hdr.changeSeq) + 1; const eid = (k) => 'evrestore/' + (st0.epoch + 1) + '/' + nextSeq + (k ? '/' + k : '');
      const withEv = async (n) => window.__forge(text, ({ recs }) => { for (let k = 0; k < n; k++) recs.push({ type: 'rec', store: 'events', value: { id: eid(k), createdSeq: 1, kind: 'restore', entityId: null } }); });
      const f3 = await withEv(3); o.v3 = (await backup.validateBackup(f3)).ok; const ip = await window.__ip(repo, f3); o.ip3 = ip.ok ? 'ok' : ip.code; await repo.load();
      const evs = (await window.__snapAll(db)).events.map((e) => e.id).filter((i) => i.startsWith('evrestore/')); o.ids = evs; o.maxIdLen = Math.max(...evs.map((i) => i.length));
      o.exported = await window.__roundtrip(repo, db, 'IB02');
      // 反復復元: 同じバックアップを何度復元しても、イベント ID は有界
      for (let i = 0; i < 4; i++) { const ex = await backup.exportBackup(repo.db); const rr = await window.__ip(repo, ex.text); if (!rr.ok) o['rep' + i] = rr.code; await repo.load(); }
      o.afterRepeat = Math.max(...(await window.__snapAll(db)).events.map((e) => e.id.length));
      // 候補を使い切る（k=0..64 の 65 件）: 復元全体を拒否して不変
      const st1 = await repo.state(); const hdr1 = JSON.parse((await backup.exportBackup(repo.db)).text.split('\n')[0]); const ns = Math.max(st1.changeSeq, hdr1.changeSeq) + 1; const e2 = (k) => 'evrestore/' + (st1.epoch + 1) + '/' + ns + (k ? '/' + k : '');
      const t2 = (await backup.exportBackup(repo.db)).text; const f65 = await window.__forge(t2, ({ recs }) => { for (let k = 0; k <= 64; k++) recs.push({ type: 'rec', store: 'events', value: { id: e2(k), createdSeq: 1, kind: 'restore', entityId: null } }); });
      const before = await window.__all(db); const ex65 = await window.__ip(repo, f65); o.exhausted = ex65.code ?? 'ok'; o.exhaustedSame = before === (await window.__all(db));
      return o;
    }, { db });
    eq([r.v3, r.ip3, r.exported, r.maxIdLen <= 48, r.afterRepeat <= 48], [true, 'ok', 'ok', true, true], '衝突しても ID は短く、復元後の往復が成立: ' + JSON.stringify(r));
    eq([r.exhausted, r.exhaustedSame], ['event_id_unavailable', true], '候補が尽きたら安全に拒否し、全ストア不変: ' + JSON.stringify([r.exhausted, r.exhaustedSame]));
    assert(!Object.keys(r).some((k) => k.startsWith('rep')), '反復復元が全て成功: ' + JSON.stringify(r));
  });

  // ===================== I-G03 / I-M03・I-03: 終了記録・下書き・履歴の保全 =====================
  test('IC01', [6, 9], 'I-M03/I-03: 終了前のバックアップの現地復元は、現在の終了記録を失わず、終了済みセッションを復活させない。取り込まれた旧世代の下書きは内容を参照でき、保存はできず、終了できる（終了記録は残る）。履歴の操作結果は保持される。現在の世代で終了済みと下書きが共存する状態は不整合として拒否する', async (env) => {
    const { p } = await prep(env); const db = env.uniq();
    const r = await p.evaluate(async ({ db }) => {
      const { backup, h } = window.proto; await h.mk(db); const repo = h.repo(db); const o = {};
      const sid = await repo.newSessionId(); await repo.saveDraft({ sessionId: sid, title: 'draft', body: 'b' }); const op = await repo.newOpId(); await repo.createDoc(window.__docArgs(op));
      const pre = (await backup.exportBackup(repo.db)).text; // 終了前（下書きあり）
      o.end = (await repo.endDraft(sid)).ok;
      const ip = await window.__ip(repo, pre); o.ip = ip.ok ? 'ok' : ip.code; await repo.load();
      let snap = await window.__snapAll(db); o.endedKept = snap.endedDrafts.some((e) => e.id === sid); o.draftVisible = snap.drafts.some((d) => d.id === sid && d.body === 'b');
      o.saveStale = await window.__call(() => repo.saveDraft({ sessionId: sid, title: 'x', body: 'y' })); o.verifyBefore = JSON.stringify(await repo.verifyAll()); o.rtBefore = await window.__roundtrip(repo, db, 'IC01a');
      o.endZombie = await window.__call(() => repo.endDraft(sid)); snap = await window.__snapAll(db);
      o.zombieGone = !snap.drafts.some((d) => d.id === sid); o.endedStill = snap.endedDrafts.some((e) => e.id === sid); o.saveAfter = await window.__call(() => repo.saveDraft({ sessionId: sid, title: 'x', body: 'y' }));
      o.verifyAfter = JSON.stringify(await repo.verifyAll()); o.rtAfter = await window.__roundtrip(repo, db, 'IC01b');
      // 現在の世代で、終了済みと下書きが共存するファイルは拒否される（終了済みの復活）
      const cur = await repo.newSessionId(); await repo.saveDraft({ sessionId: cur, title: 'c', body: 'c' }); await backup.exportBackup(repo.db);
      { const snap = await window.__snapAll(db); const all = {}; for (const k of window.proto.backup.PORTABLE) all[k] = snap[k]; all.endedDrafts = [...all.endedDrafts, { id: cur }]; const st = await repo.state();
        o.liveEnded = (await window.proto.store.verifySnapshot(all, { epoch: st.epoch, dbId: st.dbId })).map((x) => x.code).join(','); } // 検証先が分かる（この DB・現在の世代）とき、現世代の終了済み＋下書きは不整合
      // 隔離復元は、下書き本体を持つ旧世代の状態として取り込める（別 DB のセッションなので書き込めない）
      const fr = await backup.restoreIntoFresh(db + '_f', pre); o.fresh = fr.ok; const rf = await window.__openRepo(db + '_f'); o.freshSave = await window.__call(() => rf.saveDraft({ sessionId: sid, title: 'x', body: 'y' }));
      o.history = (await repo.opResult(op))?.kind ?? null; o.replayOld = await window.__call(async () => { window.__rawIds = true; try { return await repo.createDoc(window.__docArgs(op)); } finally { window.__rawIds = false; } });
      return o;
    }, { db });
    eq([r.end, r.ip, r.endedKept, r.draftVisible, r.saveStale, r.verifyBefore, r.rtBefore], [true, 'ok', true, true, 'stale_session', '[]', 'ok'], '終了前バックアップの現地復元: 終了記録は保全され、旧世代の下書きは参照でき保存できず、自己検証・往復が成立: ' + JSON.stringify(r));
    eq([r.endZombie, r.zombieGone, r.endedStill, r.saveAfter, r.verifyAfter, r.rtAfter], ['ok', true, true, 'stale_session', '[]', 'ok'], '旧世代の下書きは終了でき（終了記録は残る）、復活しない: ' + JSON.stringify(r));
    eq([r.liveEnded, r.fresh, r.freshSave, r.history, r.replayOld], ['draft_session_ended', true, 'foreign_session', 'doc.create', 'stale_operation'], '現世代の終了済み＋下書きは不整合・隔離復元は取り込める・履歴は保持され旧世代の再送は拒否: ' + JSON.stringify(r));
  });

  // ===================== I-G04 / I-M04・I-04: バックアップ世代と実行世代の分離 =====================
  test('ID01', [6, 7, 9], 'I-M04/I-04: header.epoch・行の epoch（履歴の世代情報）は実行世代に採用されない。現地復元後の世代は常に現在+1、隔離復元は初期値+1。巨大な header.epoch でも世代は枯渇せず復元を反復できる。この DB を名乗る未来世代の操作 ID・セッション ID の行は拒否する', async (env) => {
    const { p } = await prep(env); const db = env.uniq();
    const r = await p.evaluate(async ({ db }) => {
      const { backup, h } = window.proto; await h.mk(db); const repo = h.repo(db); await h.doc(repo, 'g1'); const o = {};
      const text = (await backup.exportBackup(repo.db)).text; const e0 = (await repo.state()).epoch;
      const big = Number.MAX_SAFE_INTEGER - 1;
      const forge = (epoch) => window.__forge(text, ({ header }) => { if (epoch === undefined) delete header.epoch; else header.epoch = epoch; });
      o.validate = {}; for (const [k, v] of [['absent', undefined], ['normal', 3], ['big', big], ['max', Number.MAX_SAFE_INTEGER], ['neg', -1], ['frac', 1.5], ['str', '2']]) { const f = await forge(v); const rv = await backup.validateBackup(f); o.validate[k] = rv.ok ? 'ok' : rv.code; }
      const fBig = await forge(big); const ip = await window.__ip(repo, fBig); o.ipBig = ip.ok ? 'ok' : ip.code; await repo.load(); o.epochAfterBig = (await repo.state()).epoch - e0;
      for (let i = 0; i < 3; i++) { const ex = await backup.exportBackup(repo.db); const rr = await window.__ip(repo, ex.text); if (!rr.ok) o['again' + i] = rr.code; await repo.load(); }
      o.epochAfterAgain = (await repo.state()).epoch - e0;
      o.freshBig = (await backup.restoreIntoFresh(db + '_fb', fBig)).ok; o.freshEpoch = (await (await window.__openRepo(db + '_fb')).state()).epoch;
      o.freshNormalEpoch = await (async () => { await backup.restoreIntoFresh(db + '_fn', text); return (await (await window.__openRepo(db + '_fn')).state()).epoch; })();
      // この DB を名乗る未来世代の操作 ID・セッション ID・行 epoch の偽の履歴は拒否（再送として通用し得る）
      const st = await repo.state(); const future = st.epoch + 1; const fakeFp = 'a'.repeat(64);
      const existing = (await window.__snapAll(db)).documents[0].id; const opRow = (opId, epoch) => ({ opId, kind: 'doc.create', fingerprint: fakeFp, epoch, result: { docId: existing, docNo: 1, revNo: 1, createdSeq: 1, contentHash: fakeFp }, createdSeq: 1 });
      const cur = (await backup.exportBackup(repo.db)).text;
      const variants = {
        futureOpId: ({ recs }) => recs.push({ type: 'rec', store: 'opResults', value: opRow('g' + future + '.' + st.dbId + '.x', 1) }),
        futureRowEpoch: ({ recs }) => recs.push({ type: 'rec', store: 'opResults', value: opRow('g1.' + st.dbId + '.x', future) }),
        futureSession: ({ recs }) => recs.push({ type: 'rec', store: 'drafts', value: { id: 's' + future + '.' + st.dbId + '.x', docId: null, baseRevNo: null, title: '', body: '', updatedSeq: 1 } }),
        foreignFutureOk: ({ recs }) => recs.push({ type: 'rec', store: 'opResults', value: opRow('g' + (future + 9) + '.' + crypto.randomUUID() + '.x', 1) }), // 別 DB の履歴は世代が何であれ履歴として保持できる
      };
      o.future = {}; for (const [k, f] of Object.entries(variants)) { const forged = await window.__forge(cur, f); const before = await window.__all(db); const rr = await window.__ip(repo, forged); o.future[k] = [rr.ok ? 'ok' : rr.code, rr.ok ? null : before === (await window.__all(db))]; await repo.load(); }
      return o;
    }, { db });
    eq(r.validate, { absent: 'ok', normal: 'ok', big: 'ok', max: 'ok', neg: 'invalid_epoch', frac: 'invalid_epoch', str: 'invalid_epoch' }, 'ヘッダ epoch の妥当性検査は維持（不正な型・負数・小数は拒否）: ' + JSON.stringify(r.validate));
    eq([r.ipBig, r.epochAfterBig, r.epochAfterAgain], ['ok', 1, 4], '巨大な header.epoch でも実行世代は現在+1 だけ進み、復元を反復できる: ' + JSON.stringify(r));
    eq([r.freshBig, r.freshEpoch, r.freshNormalEpoch], [true, 2, 2], '隔離復元の実行世代は初期値+1（ファイルの世代に依らない）: ' + JSON.stringify(r));
    eq(r.future, { futureOpId: ['future_generation', true], futureRowEpoch: ['future_generation', true], futureSession: ['future_generation', true], foreignFutureOk: ['ok', null] }, 'この DB を名乗る未来世代の行は拒否・別 DB の履歴は保持: ' + JSON.stringify(r.future));
  });

  // ===================== I-G05 / I-M05・I-05: DB 識別子の正規形 =====================
  test('IE01', [6, 9], 'I-M05/I-05: 操作 ID・セッション ID は小文字の DB 識別子の正規形だけを受け付け、大文字・混在・空白付き・世代の別表記は文字列の拒否コード（0 ではない）で拒否される。終了済みセッションの別表記で保存・終了できない。拒否は全ストア不変', async (env) => {
    const { p } = await prep(env); const db = env.uniq();
    const r = await p.evaluate(async ({ db }) => {
      const { h } = window.proto; await h.mk(db); const repo = h.repo(db); const o = {}; const st = await repo.state(); window.__rawIds = true;
      const sid = await repo.newSessionId(); await repo.saveDraft({ sessionId: sid, title: 'd', body: 'b' }); await repo.endDraft(sid);
      const alias = (id) => ({ upper: id.replace(st.dbId, st.dbId.toUpperCase()), mixed: id.replace(st.dbId, st.dbId.slice(0, 8).toUpperCase() + st.dbId.slice(8)), space: id.replace(st.dbId, ' ' + st.dbId), epoch0: id.replace(/^s1/, 's01'), epochPlus: id.replace(/^s1/, 's+1') });
      const before = await window.__all(db); o.session = {};
      for (const [k, a] of Object.entries(alias(sid))) o.session[k] = [await window.__call(() => repo.saveDraft({ sessionId: a, title: 'revive', body: 'x' })), await window.__call(() => repo.endDraft(a))];
      o.sessionSame = before === (await window.__all(db));
      const op = await repo.newOpId(); const opAlias = alias(op.replace(/^g/, 's')); o.op = {};
      for (const k of ['upper', 'mixed', 'space']) { const a = opAlias[k].replace(/^s/, 'g'); o.op[k] = await window.__call(() => repo.createDoc(window.__docArgs(a))); }
      window.__rawIds = false; o.opSame = before === (await window.__all(db));
      o.canonical = await window.__call(() => repo.createDoc(window.__docArgs(op)));
      return o;
    }, { db });
    for (const k of ['upper', 'mixed', 'space']) assert(r.session[k][0] === 'invalid_session_id' && r.session[k][1] === 'invalid_session_id', '非正規形のセッション ID は保存も終了も拒否: ' + JSON.stringify(r.session));
    eq([r.sessionSame, r.opSame, r.op.upper, r.op.mixed, r.op.space, r.canonical], [true, true, 'invalid_op_id', 'invalid_op_id', 'invalid_op_id', 'ok'], '非正規形の操作 ID は文字列コードで拒否・拒否は不変・正規形は成功: ' + JSON.stringify(r));
  });

  // ===================== I-G08 / I-08: 正常保存・取り込み・復元後のバックアップ往復 =====================
  test('IG01', [6, 9], 'I-08/§29: 通常の保存・旧版互換の長い ID・復元の各状態から、出力→検証→隔離復元→意味比較→再出力→再復元が成立する（現地復元も同様）。長い互換 ID（300 バイト）・日本語・絵文字・null 項目も過剰拒否されない', async (env) => {
    const { p } = await prep(env); const db = env.uniq();
    const r = await p.evaluate(async ({ db }) => {
      const { backup, h } = window.proto; await h.mk(db); const repo = h.repo(db); const o = {};
      // 新規の長い ID（257 バイト以上）は通常保存で拒否される（S-04 は旧版由来の既存 ID だけ）
      o.newLong = await window.__call(() => repo.putEntity('projects', { id: 'N'.repeat(257), name: 'x' }));
      await repo.putEntity('agents', { id: 'エージェント😀', name: 'jp' });
      await repo.putEntity('projects', { id: 'px', name: 'doc project' }); const d0 = await repo.createDoc(window.__docArgs(await repo.newOpId(), { projectId: 'px', taskId: null, authorAgentId: 'エージェント😀', title: '日本語😀', body: 'line\n"quote"\u2028' })); o.create0 = d0.ok ? 'ok' : d0.code;
      await repo.saveDraft({ sessionId: await repo.newSessionId(), docId: d0.value?.docId, baseRevNo: 1, title: 'd', body: 'b' });
      await repo.approve({ docId: d0.value?.docId, revNo: 1, opId: await repo.newOpId() });
      // 旧版由来の長い ID（300 バイト）を持つデータを、復元（互換入口）で取り込み、以後は通常保存する
      const base = (await backup.exportBackup(repo.db)).text; const LONG = 'L'.repeat(300);
      const legacy = await window.__forge(base, ({ recs }) => { for (const x of recs) { const v = x.value; if (x.store === 'projects') { if (v.id === 'p1') v.id = LONG; } if ('projectId' in v && v.projectId === 'p1') v.projectId = LONG; if (x.store === 'counters') v.key = v.key.replace('p1', LONG); if (x.store === 'tasks' && v.id === 't1') v.id = 'T'.repeat(300); if ('taskId' in v && v.taskId === 't1') v.taskId = 'T'.repeat(300); } });
      const lv = await backup.validateBackup(legacy); o.legacyValidate = lv.ok ? 'ok' : lv.code + JSON.stringify(lv.detail ?? '').slice(0, 300);
      const ip = await window.__ip(repo, legacy); o.ip = ip.ok ? 'ok' : ip.code; await repo.load();
      o.rt1 = await window.__roundtrip(repo, db, 'rt1');
      const d1 = await repo.createDoc(window.__docArgs(await repo.newOpId(), { projectId: LONG, taskId: 'T'.repeat(300) })); o.createLong = d1.ok ? 'ok' : d1.code;
      const ent = await repo.putEntity('projects', { id: LONG, name: 'renamed legacy' }); o.updateLong = ent.ok ? 'ok' : ent.code; // 既存の長い ID の更新は許される
      const rv = await repo.reviseDoc({ docId: d1.value.docId, expectedLatestRevNo: 1, title: 'rev2', body: 'b2', opId: await repo.newOpId() }); o.revise = rv.ok ? 'ok' : rv.code;
      o.rt2 = await window.__roundtrip(repo, db, 'rt2'); o.verify = JSON.stringify(await repo.verifyAll());
      const ip2 = await window.__ip(repo, (await backup.exportBackup(repo.db)).text); o.ip2 = ip2.ok ? 'ok' : ip2.code; await repo.load();
      o.rt3 = await window.__roundtrip(repo, db, 'rt3');
      const sem0 = await window.__sem(db); await backup.restoreIntoFresh(db + '_s', (await backup.exportBackup(repo.db)).text); o.semantic = sem0 === (await window.__sem(db + '_s'));
      return o;
    }, { db });
    eq([r.newLong, r.create0, r.legacyValidate, r.ip, r.rt1, r.createLong, r.updateLong, r.revise, r.rt2, r.verify, r.ip2, r.rt3, r.semantic], ['id_too_long', 'ok', 'ok', 'ok', 'ok', 'ok', 'ok', 'ok', 'ok', '[]', 'ok', 'ok', true], '各状態でバックアップ往復が成立し、旧版由来の長い ID は互換のまま受理: ' + JSON.stringify(r));
  });

  // ===================== I-G07 / I-L: 低水準・入力境界・取り込み =====================
  test('IL01', [6, 9], 'I-L03/I-L09: 低水準の名前確保は予約名（adc-catalog）・空・非文字列を拒否する。深い入れ子の入力は {ok:false} で拒否され例外にならない（状態は不変）。run() の拒否コードは文字列', async (env) => {
    const { p } = await prep(env); const db = env.uniq();
    const r = await p.evaluate(async ({ db }) => {
      const { catalog, store, h } = window.proto; await h.mk(db); const repo = h.repo(db); const o = {};
      o.claim = [await catalog.claim('adc-catalog', 'adc-catalog~x', 't'), await catalog.claim('', 'x', 't'), await catalog.claim(5, 'x', 't')].map((x) => x.code);
      o.claimPlain = [await window.__call(() => catalog.claimPlain('adc-catalog')), await window.__call(() => catalog.claimPlain(''))];
      o.entryNone = (await catalog.entryOf('adc-catalog')) ?? null;
      let deep = { v: 1 }; for (let i = 0; i < 5000; i++) deep = { n: deep };
      const before = await window.__all(db);
      o.deep = [await window.__call(() => repo.putEntity('projects', { id: 'pd', name: 'x', deep })), await window.__call(() => repo.createDoc(window.__docArgs('x', { git: deep }))), await window.__call(() => repo.saveDraft({ sessionId: 'x', title: deep, body: '' }))];
      o.deepSame = before === (await window.__all(db));
      let ok = { v: 1 }; for (let i = 0; i < 150; i++) ok = { n: ok };
      o.nested150 = await window.__call(() => repo.putEntity('projects', { id: 'pn', name: 'x', ok }));
      const rr = await store.run(repo.db, ['meta'], async () => { throw Object.assign(new Error('x'), { code: 0 }); }); o.runCode = [rr.ok, typeof rr.code];
      return o;
    }, { db });
    eq(r.claim, ['invalid_name', 'invalid_name', 'invalid_name'], '低水準 claim は予約名・空・非文字列を拒否: ' + JSON.stringify(r));
    eq([r.entryNone, r.deepSame, r.nested150], [null, true, 'ok'], '予約名の確保は残らない・深い入れ子は不変・適度な入れ子は受理: ' + JSON.stringify(r));
    eq(r.deep.map((x) => x.replace('throw:', '')), ['bad_input', 'bad_input', 'bad_input'], '深い入れ子は RangeError にならず制御された bad_input（createDoc は従来どおり例外で通知）: ' + JSON.stringify(r.deep));
    eq([r.runCode[0], r.runCode[1]], [false, 'string'], 'run() の拒否コードは常に文字列（数値 0 を理由にしない）: ' + JSON.stringify(r));
  });

  // ===================== PB5: 異常入力の独立モデル（I-07。falsy・不正型・存在しない参照・不正 Unicode を全入口に混ぜる） =====================
  // 既存の PB1〜PB4 は正常な入力しか生成しなかったため、falsy な docId（I-H01）を検出できなかった。ここでは値の「受理すべきか」を
  // モデル自身の規則（空でない整形式の文字列・モデルが知る実在の参照だけ。実装の検査関数は使わない）で決め、受理した状態が常にバックアップ往復できることも検査する。
  test('PB5', [6, 9, 10], 'I-PBT: 異常入力の独立モデル（シード 1〜20 と 4001〜4080 の 100 シード × 30 操作）。期待結果は「null/省略か、モデルが知る実在の ID だけ受理」というモデル自身の規則で決め、拒否は全ストア不変、受理後は常に出力→検証→隔離復元が成立する', async (env) => {
    const SEEDS = process.env.ADC_PBT_SEEDS ? process.env.ADC_PBT_SEEDS.split(',').map(Number).filter(Number.isFinite) : [...Array.from({ length: 20 }, (_, i) => i + 1), ...Array.from({ length: 80 }, (_, i) => 4001 + i)]; const OPS = 30;
    const c = await env.ctx(); const pg = await env.page(c); await pg.evaluate(SETUP + HELP + ';0'); const base = env.uniq();
    const out = await pg.evaluate(async ({ SEEDS, OPS, base }) => {
      const { h, backup } = window.proto; const failures = []; const stat = { ops: 0, accepted: 0, rejected: 0, entries: {} }; window.__rawIds = true;
      const rng = (seed) => { let a = seed >>> 0; return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; };
      const BAD = ['', 0, false, true, 7, [], {}, ['x'], 'a\uD800b', 'ghost'];
      for (const seed of SEEDS) {
        const R = rng(seed); const pick = (a) => a[Math.floor(R() * a.length)]; const name = base + '_s' + seed; await h.mk(name); const repo = h.repo(name); const ops = []; let fail = null;
        const rec = (step, prop, expected, actual) => { if (!fail) fail = { seed, step, prop, expected, actual, ops: ops.slice(-6), repro: 'ADC_PBT_SEEDS=' + seed + ' (PB5)' }; };
        const docs = []; const sessions = []; let n = 0;
        const known = (v, list) => typeof v === 'string' && list.includes(v);
        // モデルの規則: 必須の参照はモデルが知る実在の ID、任意の参照は null/省略かモデルが知る実在の ID。それ以外は全て不受理
        const reqOk = (v, list) => known(v, list); const optOk = (v, list) => v === null || v === undefined || known(v, list);
        const attempt = async (entry, expectAccept, fn) => {
          stat.ops++; stat.entries[entry] = (stat.entries[entry] ?? 0) + 1; ops.push(entry + (expectAccept ? '+' : '-'));
          const before = await window.__all(name); let code; try { const r = await fn(); code = r?.ok === true ? 'ok' : (r?.code ?? 'no_code'); } catch (e) { code = 'throw:' + (e?.code ?? e?.name); }
          if (expectAccept) { stat.accepted++; if (code !== 'ok') rec(stat.ops, entry + ': valid input accepted', 'ok', code); } else { stat.rejected++; if (code === 'ok') rec(stat.ops, entry + ': invalid input rejected', 'rejected', 'ok'); else if ((await window.__all(name)) !== before) rec(stat.ops, entry + ': rejected input leaves stores unchanged', 'unchanged', 'changed'); }
          return code;
        };
        for (let i = 0; i < OPS && !fail; i++) {
          const k = Math.floor(R() * 8);
          if (k === 0) { // saveDraft: docId の取り得る値
            const docId = pick([null, undefined, ...BAD, ...docs, ...docs]); const ok = optOk(docId, docs); const args = { sessionId: await repo.newSessionId(), title: 't', body: 'b' };
            if (docId !== undefined) args.docId = docId; if (known(docId, docs)) args.baseRevNo = 1;
            await attempt('saveDraft.docId', ok, () => repo.saveDraft(args));
          } else if (k === 1) { // createDoc: 参照 3 項目
            const projectId = pick(['p1', 'p1', ...BAD, null]); const taskId = pick([undefined, null, 't1', ...BAD]); const authorAgentId = pick([undefined, null, 'a1', ...BAD]);
            const ok = reqOk(projectId, ['p1']) && optOk(taskId, ['t1']) && optOk(authorAgentId, ['a1']);
            const args = { projectId, docType: 'instruction', title: 'T' + i, body: 'B' + i, opId: await repo.newOpId() }; if (taskId !== undefined) args.taskId = taskId; if (authorAgentId !== undefined) args.authorAgentId = authorAgentId;
            let docId = null; const code = await attempt('createDoc.refs', ok, async () => { const r = await repo.createDoc(args); if (r.ok) docId = r.value.docId; return r; }); if (code === 'ok' && docId) docs.push(docId);
          } else if (k === 2) { // tasks の担当者・所属
            const projectId = pick(['p1', ...BAD]); const assigneeAgentId = pick([undefined, null, 'a1', ...BAD]); const id = 'tk' + (n++);
            const obj = { id, projectId, title: 'x' }; if (assigneeAgentId !== undefined) obj.assigneeAgentId = assigneeAgentId;
            await attempt('putEntity.task.refs', reqOk(projectId, ['p1']) && optOk(assigneeAgentId, ['a1']), () => repo.putEntity('tasks', obj));
          } else if (k === 3) { // workSessions の参照 3 項目
            const projectId = pick(['p1', ...BAD]); const agentId = pick(['a1', ...BAD]); const taskId = pick([undefined, null, 't1', ...BAD]); const id = 'ws' + (n++);
            const obj = { id, projectId, agentId }; if (taskId !== undefined) obj.taskId = taskId;
            await attempt('putEntity.ws.refs', reqOk(projectId, ['p1']) && reqOk(agentId, ['a1']) && optOk(taskId, ['t1']), () => repo.putEntity('workSessions', obj));
          } else if (k === 4 && docs.length) { // reviseDoc / approve の docId
            const docId = pick([...BAD, ...docs, ...docs]); const approve = R() < 0.5 && !known(docId, docs); // 同じ版の重複承認は別の契約（承認の畳み込み）なので、有効な docId での承認は対象外
            if (approve) await attempt('approve.docId', false, async () => repo.approve({ docId, revNo: 1, opId: await repo.newOpId() }));
            else await attempt('reviseDoc.docId', reqOk(docId, docs), async () => { const st = await window.__snapAll(name); const d = st.documents.find((x) => x.id === docId); return repo.reviseDoc({ docId, expectedLatestRevNo: d ? d.currentRevisionNo : 1, title: 'r', body: 'r', opId: await repo.newOpId() }); });
          } else if (k === 5) { // endDraft: 発行済みの生きたセッション、または不正値
            const bad = R() < 0.6; const sid = bad ? pick(BAD) : await repo.newSessionId(); if (!bad) sessions.push(sid);
            await attempt('endDraft', !bad, () => repo.endDraft(sid));
          } else if (k === 6) { // 受理された状態は、いつでも出力→検証→隔離復元ができる（I-H01 の本質）
            const ex = await backup.exportBackup(repo.db); if (!ex.ok) { rec(i, 'export', 'ok', ex.code); continue; } const v = await backup.validateBackup(ex.text); if (!v.ok) { rec(i, 'own export validates', 'ok', v.code + JSON.stringify(v.detail ?? '').slice(0, 100)); continue; }
            const f = await backup.restoreIntoFresh(name + '_f' + i, ex.text); if (!f.ok) rec(i, 'fresh restore of own export', 'ok', f.code);
          } else if (k === 7) { // 現地復元（世代が進む）。以後も同じ規則
            const ex = await backup.exportBackup(repo.db); const r = await window.__ip(repo, ex.text); if (!r.ok) rec(i, 'in-place restore of own export', 'ok', r.code); else await repo.load();
          }
        }
        if (!fail) { const pr = await repo.verifyAll(); if (pr.length) rec(OPS, 'verifyAll', [], pr.map((x) => x.code)); }
        if (!fail) { const rt = await window.__roundtrip(repo, name, 'PB5'); if (rt !== 'ok') rec(OPS, 'final roundtrip', 'ok', rt); }
        if (fail) failures.push(fail);
      }
      return { failures, stat };
    }, { SEEDS, OPS, base });
    if (out.failures.length) (await import('node:fs')).writeFileSync(new URL('./results/pbt-failure-PB5.json', import.meta.url), JSON.stringify(out.failures, null, 2));
    eq(out.failures, [], `PB5 held for ${SEEDS.length} seeds × ${OPS} ops (${out.stat.ops} attempts: ${out.stat.accepted} accepted, ${out.stat.rejected} rejected)`);
    assert(out.stat.accepted >= 2 * SEEDS.length && out.stat.rejected >= 2 * SEEDS.length, '受理・拒否の両方が十分に実行された: ' + JSON.stringify(out.stat)); return { seeds: SEEDS.length, opsPerSeed: OPS, ...out.stat, independentModel: true };
  });

  // ===================== 追加完了（IC-01〜IC-04）: header.dbId・DB 識別子と世代・派生 ID の最大長 =====================
  test('IJ01', [6, 7, 9], 'IC-01: バックアップ header の任意 dbId。無い旧形式は受理して復元でき、ある場合は小文字 UUID だけ。null・空・数値・真偽・配列・大文字・過大・孤立サロゲート・UUID 以外は拒否。header の dbId 変更はダイジェストで検出され、ダイジェストを再計算した偽造でも、他の DB の履歴は履歴として保持され、この DB を名乗る未来世代の履歴は実行資格を得られない', async (env) => {
    const { p } = await prep(env); const db = env.uniq();
    const r = await p.evaluate(async ({ db }) => {
      const { backup, h } = window.proto; await h.mk(db); const repo = h.repo(db); await h.doc(repo, 'g1'); const o = {};
      const text = (await backup.exportBackup(repo.db)).text; const st = await repo.state(); o.hasDbId = JSON.parse(text.split('\n')[0]).dbId === st.dbId;
      const withH = (fn) => window.__forge(text, ({ header }) => fn(header));
      const verdict = async (f) => { const v = await backup.validateBackup(f); return v.ok ? 'ok' : v.code; };
      o.absent = await verdict(await withH((hd) => { delete hd.dbId; })); // 旧形式（dbId なし）
      o.other = await verdict(await withH((hd) => { hd.dbId = crypto.randomUUID(); })); // 別 DB のバックアップ
      o.bad = {}; for (const [k, v] of [['null', null], ['empty', ''], ['num', 5], ['bool', true], ['arr', ['x']], ['obj', {}], ['upper', st.dbId.toUpperCase()], ['space', ' ' + st.dbId], ['long', 'a'.repeat(100000)], ['lone', 'a\uD800b'], ['nonuuid', 'not-a-uuid']]) o.bad[k] = await verdict(await withH((hd) => { hd.dbId = v; }));
      // ダイジェスト: header の dbId だけを書き換えて、ダイジェストを再計算しない場合
      const lines = text.split('\n'); const hdr = JSON.parse(lines[0]); hdr.dbId = crypto.randomUUID(); lines[0] = JSON.stringify(hdr); o.digest = await verdict(lines.join('\n'));
      // 旧形式（dbId なし）を現地復元・隔離復元できる。復元後も出力→検証→再復元が成立
      const old = await withH((hd) => { delete hd.dbId; }); const ip = await window.__ip(repo, old); o.ipOld = ip.ok ? 'ok' : ip.code; await repo.load(); o.rtOld = await window.__roundtrip(repo, db, 'IJ01a');
      o.freshOld = (await backup.restoreIntoFresh(db + '_o', old)).code ?? 'ok';
      // ダイジェストを再計算した偽造: header.dbId をこの DB に偽装して、他 DB の履歴を現在世代として通用させようとする
      const st2 = await repo.state(); const fakeFp = 'a'.repeat(64); const existing = (await window.__snapAll(db)).documents[0].id;
      const opRow = (opId) => ({ opId, kind: 'doc.create', fingerprint: fakeFp, epoch: 1, result: { docId: existing, docNo: 1, revNo: 1, createdSeq: 1, contentHash: fakeFp }, createdSeq: 1 });
      const cur = (await backup.exportBackup(repo.db)).text; const foreign = crypto.randomUUID();
      const forgedA = await window.__forge(cur, ({ header, recs }) => { header.dbId = st2.dbId; recs.push({ type: 'rec', store: 'opResults', value: opRow('g1.' + foreign + '.x') }); }); // 他 DB の履歴 + header は自 DB を名乗る
      const before = await window.__all(db); const ra = await window.__ip(repo, forgedA); o.foreignWithOwnHeader = ra.ok ? 'ok' : ra.code; await repo.load();
      const opsA = (await window.__snapAll(db)).opResults.filter((x) => x.opId === 'g1.' + foreign + '.x'); o.foreignKeptAsHistory = opsA.length === 1;
      const fut = (await repo.state()).epoch + 1; const st3 = await repo.state();
      const forgedB = await window.__forge(cur, ({ header, recs }) => { header.dbId = foreign; recs.push({ type: 'rec', store: 'opResults', value: opRow('g' + (st3.epoch + 5) + '.' + st3.dbId + '.y') }); }); // header は他 DB を名乗り、履歴はこの DB の未来世代
      const before2 = await window.__all(db); const rb = await window.__ip(repo, forgedB); o.futureWithForeignHeader = rb.ok ? 'ok' : rb.code; o.futureSame = before2 === (await window.__all(db)); void before; void fut;
      return o;
    }, { db });
    eq([r.hasDbId, r.absent, r.other, r.ipOld, r.rtOld, r.freshOld, r.digest], [true, 'ok', 'ok', 'ok', 'ok', 'ok', 'digest_mismatch'], 'dbId の有無・別 DB・旧形式・ダイジェスト: ' + JSON.stringify(r));
    for (const [k, v] of Object.entries(r.bad)) assert(v === 'invalid_dbid', 'header.dbId=' + k + ' は拒否: ' + v);
    eq([r.foreignWithOwnHeader, r.foreignKeptAsHistory], ['ok', true], '自 DB を名乗る header でも、他 DB の履歴は現在の実行資格にならず履歴として保持される: ' + JSON.stringify(r));
    eq([r.futureWithForeignHeader, r.futureSame], ['future_generation', true], 'header が他 DB を名乗っても、自 DB の未来世代の履歴は拒否され全ストア不変: ' + JSON.stringify(r));
  });

  test('IJ02', [6, 7, 9], 'IC-02: DB 識別子と実行世代。再 open は dbId・世代とも維持。現地復元は dbId を維持し世代を現在+1にし、旧操作 ID・旧セッション ID は再実行できず過去結果は読める。隔離復元は新しい dbId と世代 2 を作り、同じバックアップから作った別 DB 同士は分離される。復元失敗は dbId・世代・全データを変えない', async (env) => {
    const { p } = await prep(env); const db = env.uniq();
    const r = await p.evaluate(async ({ db }) => {
      const { backup, h } = window.proto; await h.mk(db); const repo = h.repo(db); const o = {};
      const opOld = await repo.newOpId(); const dOld = await repo.createDoc(window.__docArgs(opOld)); const sOld = await repo.newSessionId(); await repo.saveDraft({ sessionId: sOld, title: 'd', body: 'b' }); await repo.endDraft(sOld);
      const s0 = await repo.state(); const reopened = await window.__openRepo(db); const s1 = await reopened.state(); o.reopen = [s0.dbId === s1.dbId, s0.epoch === s1.epoch];
      const text = (await backup.exportBackup(repo.db)).text;
      // 復元失敗（不正なファイル）は dbId・世代・データを変えない
      const bad = text.replace('"complete":true', '"complete":false'); const before = await window.__all(db); const f = await window.__ip(repo, bad); o.failCode = f.ok ? 'ok' : f.code; await repo.load(); const s2 = await repo.state(); o.failSame = [before === (await window.__all(db)), s2.dbId === s0.dbId, s2.epoch === s0.epoch];
      // 現地復元
      const ip = await window.__ip(repo, text); o.ip = ip.ok ? 'ok' : ip.code; await repo.load(); const s3 = await repo.state(); o.inPlace = [s3.dbId === s0.dbId, s3.epoch - s0.epoch];
      window.__rawIds = true; o.replayOld = await window.__call(() => repo.createDoc(window.__docArgs(opOld))); o.reviveOld = [await window.__call(() => repo.saveDraft({ sessionId: sOld, title: 'x', body: 'y' })), await window.__call(() => repo.endDraft(sOld))]; window.__rawIds = false;
      { const sn = await window.__snapAll(db); o.endedStill = sn.endedDrafts.some((x) => x.id === sOld); o.draftRevived = sn.drafts.some((x) => x.id === sOld); }
      o.pastResult = JSON.stringify(((await window.__snapAll(db)).opResults.find((x) => x.opId === opOld) ?? {}).result?.docId === dOld.value.docId);
      o.newOpWorks = await window.__call(async () => repo.createDoc(window.__docArgs(await repo.newOpId())));
      // 隔離復元: 新しい dbId・世代 2。同じバックアップから 2 つ作ると互いに分離
      const t2 = (await backup.exportBackup(repo.db)).text; await backup.restoreIntoFresh(db + '_a', t2); await backup.restoreIntoFresh(db + '_b', t2); const A = await (await window.__openRepo(db + '_a')).state(); const B = await (await window.__openRepo(db + '_b')).state(); const S = await repo.state();
      o.fresh = [A.epoch, B.epoch, A.dbId !== S.dbId, B.dbId !== S.dbId, A.dbId !== B.dbId];
      const ra = await window.__openRepo(db + '_a'); window.__rawIds = true; o.freshReplayOpFromSource = await window.__call(() => ra.createDoc(window.__docArgs(opOld))); o.freshReplayCurrentSourceOp = await window.__call(async () => ra.createDoc(window.__docArgs(await repo.newOpId()))); window.__rawIds = false;
      return o;
    }, { db });
    eq([r.reopen, r.failSame, r.ip], [[true, true], [true, true, true], 'ok'], '再 open と復元失敗は dbId・世代・データを変えない: ' + JSON.stringify(r));
    assert(r.failCode !== 'ok' && typeof r.failCode === 'string', '不正なファイルの現地復元は拒否: ' + r.failCode);
    eq(r.inPlace, [true, 1], '現地復元は dbId を維持し世代を +1: ' + JSON.stringify(r));
    assert(r.replayOld !== 'ok' && r.reviveOld[0] !== 'ok' && r.endedStill && !r.draftRevived, '旧世代の操作 ID の再実行・終了済みセッションの復活（保存）は拒否され、終了記録は残り下書きは復活しない（終了の再実行は冪等で可）: ' + JSON.stringify(r));
    eq([r.pastResult, r.newOpWorks], ['true', 'ok'], '過去結果の読み取りは維持され、新世代の操作は成功: ' + JSON.stringify(r));
    eq(r.fresh, [2, 2, true, true, true], '隔離復元は世代 2 と新しい dbId。同じバックアップから作った 2 つの DB も互いに別の dbId: ' + JSON.stringify(r));
    assert(r.freshReplayOpFromSource !== 'ok' && r.freshReplayCurrentSourceOp !== 'ok', '隔離復元した DB は、元 DB の操作 ID（旧世代・現行世代とも）を実行資格として受け付けない: ' + JSON.stringify(r));
  });

  test('IJ03', [6, 7, 9], 'IC-04: 派生 ID 全種類の最大長。最大長の入力（256 バイトの操作 ID・絵文字のセッション ID・複数のリンクと 13 版）から作られる文書・版・リンク・承認・イベント・完全削除イベント・復元イベント・下書き・終了記録・操作結果の ID が全て 512 バイト以内で、出力→検証→復元→再出力が成立する。実測最大長を記録する', async (env) => {
    const { p } = await prep(env); const db = env.uniq();
    const r = await p.evaluate(async ({ db }) => {
      const { backup, h } = window.proto; await h.mk(db); const repo = h.repo(db); const o = {}; const enc = (x) => new TextEncoder().encode(x).length;
      const st = await repo.state(); const pre = 'g' + st.epoch + '.' + st.dbId + '.'; window.__rawIds = true;
      const mkOp = (ch) => pre + ch.repeat(256 - pre.length); const sess = 's' + st.epoch + '.' + st.dbId + '.' + '😀'.repeat(Math.floor((256 - ('s' + st.epoch + '.' + st.dbId + '.').length) / 4));
      const a = await repo.createDoc(window.__docArgs(mkOp('x'))); const b = await repo.createDoc(window.__docArgs(mkOp('y'), { links: [{ kind: 'responds_to', targetDocId: a.value.docId, targetRevNo: 1 }] }));
      let rev; for (let i = 0; i < 12; i++) rev = await repo.reviseDoc({ docId: b.value.docId, expectedLatestRevNo: 1 + i, title: 'r' + i, body: 'r', opId: pre + (String(i) + 'z'.repeat(256)).slice(0, 256 - pre.length), links: [{ kind: 'responds_to', targetDocId: a.value.docId, targetRevNo: 1 }] });
      o.revise = rev.ok ? 'ok' : rev.code; const ap = await repo.approve({ docId: a.value.docId, revNo: 1, opId: mkOp('w') }); o.approve = ap.ok ? 'ok' : ap.code;
      o.draft = await window.__call(() => repo.saveDraft({ sessionId: sess, title: 't', body: 'b' })); o.end = await window.__call(() => repo.endDraft(sess)); window.__rawIds = false;
      const meas = async () => { const sn = await window.__snapAll(db); const m = {}; for (const [k, f] of [['documents', 'id'], ['approvals', 'id'], ['events', 'id'], ['links', 'id'], ['drafts', 'id'], ['endedDrafts', 'id'], ['opResults', 'opId']]) m[k] = Math.max(0, ...(sn[k] ?? []).map((x) => enc(x[f]))); return m; };
      const m0 = await meas(); // 削除前（リンクが残っている間）の最大長
      o.del = (await repo.deleteDocFull(b.value.docId, { confirmed: await h.conf(repo) })).ok ? 'ok' : 'fail';
      const text = (await backup.exportBackup(repo.db)).text; const ip = await window.__ip(repo, text); o.ip = ip.ok ? 'ok' : ip.code; await repo.load();
      o.rt = await window.__roundtrip(repo, db, 'IJ03');
      const snap = await window.__snapAll(db); const m1 = await meas(); o.max = {}; for (const k of Object.keys(m0)) o.max[k] = Math.max(m0[k], m1[k]);
      o.evrestore = Math.max(0, ...snap.events.filter((e) => e.id.startsWith('evrestore/')).map((e) => enc(e.id))); o.evdel = Math.max(0, ...snap.events.filter((e) => e.id.startsWith('evdel/')).map((e) => enc(e.id)));
      o.verify = JSON.stringify(await repo.verifyAll()); return o;
    }, { db });
    eq([r.revise, r.approve, r.draft, r.end, r.del, r.ip, r.rt, r.verify], ['ok', 'ok', 'ok', 'ok', 'ok', 'ok', 'ok', '[]'], '最大長の入力から全操作が成功し往復が成立: ' + JSON.stringify(r));
    for (const [s, n] of Object.entries(r.max)) assert(n <= 512, s + ' の ID は 512 バイト以内: ' + n);
    assert(r.evrestore <= 512 && r.evdel <= 512 && r.evdel > 0, '復元イベント・完全削除イベントの ID は 512 バイト以内: ' + r.evrestore + '/' + r.evdel);
  });
}
