// Phase 2B-0K 追加（L-04〜L-06）: 旧操作 ID 由来の ID（操作結果・ev_・ap_）の限定互換契約と、JR-01 の履歴判定の安全性の反証・回帰試験。合成データのみ。
// 入力は旧試作 30fdf45 の正規 API が出力した無加工のバックアップ（fixtures/legacy-30fdf45-2b0m。生成は fixtures/gen-legacy-2b0m.mjs）。
import fs from 'node:fs'; import path from 'node:path'; import { fileURLToPath } from 'node:url';
import { SETUP } from './tests-2b0d.mjs';
const FX = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures/legacy-30fdf45-2b0m');
const fxIndex = JSON.parse(fs.readFileSync(path.join(FX, 'index.json'), 'utf8')).files;
export function register({ test, assert, eq }) {
const HELP = `
    window.__ip = async (repo, text) => { const { backup, h } = window.proto; const conf = await h.conf(repo); const L = await backup.acquireRestoreLease(repo, 'own', { ttlMs: 60000 }); const r = await backup.applyRestore(repo, text, { token: L.value.token, confirmed: conf }); if (!r.ok) await backup.releaseRestoreLease(repo, L.value.token); return r; };
    window.__call = async (f) => { try { const r = await f(); return r?.ok === true ? 'ok' : (r?.code ?? 'no_code'); } catch (e) { return 'throw:' + (e?.code ?? e?.name ?? String(e)); } };
    window.__docArgs = (opId, extra = {}) => ({ projectId: 'p1', taskId: 't1', docType: 'instruction', title: 'T', body: 'B', opId, ...extra });
    window.__all = async (name) => { const s = await window.__snapAll(name); const o = {}; for (const k of window.proto.backup.PORTABLE) o[k] = s[k]; return JSON.stringify(o); };
    window.__sem = async (name) => { const s = await window.__snapAll(name); const o = {}; for (const k of window.proto.backup.PORTABLE) o[k] = (s[k] ?? []).filter((r) => !(k === 'events' && String(r.id).startsWith('evrestore/'))); return JSON.stringify(o); };
    window.__roundtrip = async (repo, name, label) => { /* 出力 → 検証 → 隔離復元 → 再出力 → 再復元 → 意味比較 */
      const { backup } = window.proto; const ex = await backup.exportBackup(repo.db); if (!ex.ok) return label + ':export:' + ex.code; const v = await backup.validateBackup(ex.text); if (!v.ok) return label + ':validate:' + v.code + JSON.stringify(v.detail ?? '').slice(0, 160);
      window.__rtn = (window.__rtn ?? 0) + 1; const a = name + '_rt1_' + window.__rtn, b = name + '_rt2_' + window.__rtn; const r1 = await backup.restoreIntoFresh(a, ex.text); if (!r1.ok) return label + ':fresh1:' + r1.code;
      const ra = await window.__openRepo(a); const ex2 = await backup.exportBackup(ra.db); if (!ex2.ok) return label + ':export2:' + ex2.code; const r2 = await backup.restoreIntoFresh(b, ex2.text); if (!r2.ok) return label + ':fresh2:' + r2.code;
      const s0 = await window.__sem(a), s1 = await window.__sem(b); if (s0 !== s1) return label + ':semantic_diff'; return 'ok'; };
    window.__draftRow = (id, extra = {}) => ({ id, docId: null, baseRevNo: null, title: 'imported', body: 'draft body kept', updatedSeq: 1, ...extra });`;
  const prep = async (env) => { const c = await env.ctx(); const p = await env.page(c); await p.evaluate(SETUP + HELP + ';0'); return { c, p }; };
  const LEG = (n) => fs.readFileSync(path.join(FX, n + '.ndjson'), 'utf8');

  // ===================== L-04 / JR-02 残件: 旧操作 ID 由来の ID（操作結果・ev_・ap_）の限定互換契約 =====================
  test('KC01', [6, 7, 9], 'JR-02 残件（旧操作結果 ID・ev_・ap_）: 旧試作 30fdf45 の正規 API が出力した、操作 ID が長い（513〜2000 バイト。操作結果・ev_・ap_ が 512 を超える）無加工のバックアップが、検証・隔離復元・現地復元でき、ID は変更されない。再送・再実行は拒否され（実行資格なし）、照会は成功し、通常の操作・出力・再検証・再復元・往復（文書集合を空へ置換した後の独立復旧を含む）が成立する', async (env) => {
    const { p } = await prep(env); const db = env.uniq();
    const files = fxIndex.map((x) => ({ name: x.name, L: x.L, docId: x.docId, opIds: x.opIds, ops: x.ops, oldValidate: x.oldValidate, text: LEG(x.name) }));
    const r = await p.evaluate(async ({ db, files }) => {
      const { backup, h } = window.proto; window.__rawIds = true; const code = (x) => (x.ok ? 'ok' : x.code); const out = [];
      await h.mk(db + '_empty'); const empty = (await backup.exportBackup(h.repo(db + '_empty').db)).text;
      for (const f of files) {
        const T = f.text; const nm = db + '_' + f.name; const rec = { name: f.name, L: f.L, oldValidate: f.oldValidate }; const ids = Object.values(f.opIds);
        const q = async (rp) => JSON.stringify(await Promise.all(ids.map((i) => rp.opResult(i))));
        rec.validate = code(await backup.validateBackup(T)); rec.fresh = code(await backup.restoreIntoFresh(nm + 'F', T)); await h.mk(nm); const repo = h.repo(nm); const a = await window.__ip(repo, T); await repo.load(); rec.inPlace = code(a);
        const snap = await window.__snapAll(nm + 'F'); rec.idsKept = JSON.stringify([f.docId ? snap.documents.some((d) => d.id === f.docId) : true, ids.every((i) => snap.opResults.some((o) => o.opId === i)), ids.every((i) => i === f.opIds.create || snap.events.some((e) => e.id === 'ev_' + i))]);
        const rf = await window.__openRepo(nm + 'F'); rec.verifyFresh = JSON.stringify((await rf.verifyAll()).map((x) => x.code)); rec.verifyIn = JSON.stringify((await repo.verifyAll()).map((x) => x.code));
        const q0 = await q(rf); rec.queried = JSON.parse(q0).every((x) => x && x.opId); rec.queryIn = (await q(repo)) === q0;
        // 実行資格なし: 再送・再実行は拒否される（旧操作が現行の操作として復活しない）
        const allBefore = await window.__all(nm + 'F');
        rec.replay = JSON.stringify([await window.__call(() => rf.createDoc(window.__docArgs(f.opIds.create))), ...(f.opIds.revise ? [await window.__call(() => rf.reviseDoc({ docId: f.docId, expectedLatestRevNo: 2, title: 'x', body: 'x', opId: f.opIds.revise })), await window.__call(() => rf.approve({ docId: f.docId, revNo: 1, opId: f.opIds.approve })), await window.__call(() => rf.revoke({ docId: f.docId, revNo: 1, approvalId: 'x', opId: f.opIds.revoke }))] : [])]);
        rec.afterReplaySame = allBefore === (await window.__all(nm + 'F')) && (await q(rf)) === q0; // 拒否は何も書かない
        window.__rawIds = false;
        rec.normal = await window.__call(async () => rf.createDoc(window.__docArgs(await rf.newOpId())));
        if (f.ops.revoke) { const ap = await rf.approve({ docId: f.docId, revNo: 1, opId: await rf.newOpId() }); rec.reApprove = code(ap); // 現行の ID（短い）で承認・承認取消・改訂・リンク・下書き
          rec.revise = code(await rf.reviseDoc({ docId: f.docId, expectedLatestRevNo: 2, title: 'n', body: 'n', opId: await rf.newOpId() })); }
        if (f.ops.approve && f.ops.revoke) rec.deleteRefused = code(await rf.deleteDocFull(f.docId, { confirmed: await h.conf(rf) }));
        if (f.ops.delete) { rec.redelete = code(await rf.deleteDocFull(f.docId, { confirmed: await h.conf(rf) })); rec.tomb = (await window.__snapAll(nm + 'F')).documents.some((d) => d.id === f.docId && d.tombstone); rec.evdel = (await window.__snapAll(nm + 'F')).events.some((e) => e.id === 'evdel/' + f.docId); }
        window.__rawIds = true;
        rec.rt = await window.__roundtrip(rf, nm + 'F', 'KC01' + f.name);
        // 文書集合を空へ置換（対象を失う）→ 出力 → 元の DB に依存しない隔離復元 → 通常利用 → 往復（JR-01 と同じ連鎖）
        const e1 = await window.__ip(repo, empty); await repo.load(); rec.emptied = code(e1); const ex = await backup.exportBackup(repo.db); rec.exportEmptied = code(ex); rec.validateEmptied = code(await backup.validateBackup(ex.text)); rec.freshEmptied = code(await backup.restoreIntoFresh(nm + 'E', ex.text));
        rec.queryEmptied = (await q(repo)) === q0; rec.verifyEmptied = JSON.stringify((await repo.verifyAll()).map((x) => x.code));
        out.push(rec); window.__rawIds = true;
      }
      return out;
    }, { db, files });
    for (const x of r) {
      eq([x.oldValidate, x.validate, x.fresh, x.inPlace, x.idsKept, x.verifyFresh, x.verifyIn, x.queried, x.queryIn, x.afterReplaySame, x.normal], ['ok', 'ok', 'ok', 'ok', '[true,true,true]', '[]', '[]', true, true, true, 'ok'], x.name + ': 旧正規データの検証・両復元・ID 保存（操作結果・ev_・文書）・照会・通常利用: ' + JSON.stringify(x));
      assert(JSON.parse(x.replay).every((c) => c === 'invalid_op_id' || c === 'id_too_long'), x.name + ': 旧操作の再送・再実行は拒否される（256 バイトを超える操作 ID は id_too_long、それ以外は invalid_op_id。いずれも書き込まない）: ' + x.replay);
      eq([x.rt, x.emptied, x.exportEmptied, x.validateEmptied, x.freshEmptied, x.queryEmptied, x.verifyEmptied], ['ok', 'ok', 'ok', 'ok', 'ok', true, '[]'], x.name + ': 往復と、文書集合を空へ置換した後の独立復旧: ' + JSON.stringify(x));
      if (x.name.startsWith('chain')) eq([x.reApprove, x.revise, x.deleteRefused], ['ok', 'ok', 'has_approvals'], x.name + ': 承認・改訂・承認ありの完全削除拒否: ' + JSON.stringify(x));
      if (x.name.startsWith('deleted')) eq([x.redelete, x.tomb, x.evdel], ['doc_missing', true, true], x.name + ': 削除済みの墓標・evdel/ を保全: ' + JSON.stringify(x));
    }
  });

  test('KC02', [6, 7, 9], '旧操作 ID 由来の ID の限定契約は構造の相互一致に限る: 操作結果・イベント・承認が旧生成規則（ev_＋操作 ID・ap_＋操作 ID・doc_＋操作 ID）と一致しない 513 バイト以上の ID（種別・連番・対象の不一致、片方の欠落、世代つき操作 ID、対応の無い長い ID、接頭辞だけの偽装）は、検証・現地・隔離のすべてで拒否され、現在の DB は不変で隔離 DB も残らない。新規 ID の 256／通常の内部 ID の 512 は不変', async (env) => {
    const { p } = await prep(env); const db = env.uniq(); const base = LEG('shortdoc600'); const chain = LEG('chain600'); const ix = Object.fromEntries(fxIndex.map((x) => [x.name, x]));
    const r = await p.evaluate(async ({ db, base, chain, opIds, docId }) => {
      const { backup, h } = window.proto; const code = (x) => (x.ok ? 'ok' : x.code); const o = { cases: {} }; const BAD = 'a'.repeat(64);
      await h.mk(db + '_t'); const t = h.repo(db + '_t'); const before = await window.__all(db + '_t');
      const ok0 = await backup.validateBackup(base); o.baseOk = code(ok0);
      const ev = (recs, id) => recs.find((x) => x.store === 'events' && x.value.id === id)?.value; const op = (recs, id) => recs.find((x) => x.store === 'opResults' && x.value.opId === id)?.value; const ap = (recs) => recs.find((x) => x.store === 'approvals' && x.value.id === 'ap_' + opIds.approve)?.value;
      const U = (uuid) => 'g1.' + uuid + '.' + 'z'.repeat(560);
      const mut = {
        ev_kind: (recs) => { ev(recs, 'ev_' + opIds.revise).kind = 'doc.create'; },
        ev_createdSeq: (recs) => { ev(recs, 'ev_' + opIds.revise).createdSeq += 1000; },
        ev_entity: (recs) => { ev(recs, 'ev_' + opIds.revise).entityId = 'doc_other'; },
        op_missing: (recs) => { recs.splice(recs.findIndex((x) => x.store === 'opResults' && x.value.opId === opIds.revise), 1); },
        ap_approvalId: (recs) => { op(recs, opIds.approve).result.approvalId = 'ap_' + opIds.revoke; },
        ap_kind: (recs) => { ap(recs).kind = 'revoke'; },
        ap_createdSeq: (recs) => { ap(recs).createdSeq += 1000; },
        ap_docId: (recs) => { ap(recs).docId = 'doc_other'; },
        ap_orphan_event: (recs) => { recs.splice(recs.findIndex((x) => x.store === 'opResults' && x.value.opId === opIds.approve), 1); },
        create_docId_mismatch: (recs) => { recs.push({ type: 'rec', store: 'opResults', value: { opId: 'q'.repeat(600), kind: 'doc.create', fingerprint: BAD, epoch: 1, result: { docId: 'doc_other', revNo: 1, docNo: 1, contentHash: BAD, createdSeq: 1 }, createdSeq: 1 } }); },
        approve_id_mismatch: (recs) => { recs.push({ type: 'rec', store: 'opResults', value: { opId: 'q'.repeat(600), kind: 'doc.approve', fingerprint: BAD, epoch: 1, result: { approvalId: 'ap_other', createdSeq: 1 }, createdSeq: 1 } }); },
        tagged_long: (recs) => { const u = '12345678-1234-4234-8234-123456789abc'; const row = { ...op(recs, opIds.revise), opId: U(u) }; recs.push({ type: 'rec', store: 'opResults', value: row }); recs.push({ type: 'rec', store: 'events', value: { ...ev(recs, 'ev_' + opIds.revise), id: 'ev_' + U(u) } }); },
        prefix_only: (recs) => { recs.push({ type: 'rec', store: 'events', value: { id: 'ev_' + 'q'.repeat(600), createdSeq: 99999, kind: 'doc.revise', entityId: docId } }); },
        ap_prefix_only: (recs) => { recs.push({ type: 'rec', store: 'approvals', value: { ...ap(recs), id: 'ap_' + 'q'.repeat(600) } }); },
        bad_fp: (recs) => { op(recs, opIds.revise).fingerprint = 'zz'; },
      };
      for (const [k, fn] of Object.entries(mut)) {
        const f = await window.__forge(base, ({ header, recs }) => { header.changeSeq = Math.max(header.changeSeq, 99999); fn(recs); });
        const v = await backup.validateBackup(f); const a = await window.__ip(t, f); await t.load(); const fr = await backup.restoreIntoFresh(db + '_r' + k, f); o.cases[k] = [code(v), code(a), code(fr), (await window.__exists(db + '_r' + k)) ? 'left' : 'none'].join('/'); }
      o.same = before === (await window.__all(db + '_t')); await t.load(); o.normalAfter = await window.__call(async () => t.createDoc(window.__docArgs(await t.newOpId())));
      // 新規生成 ID: 256 バイト（文書）・通常の内部 ID 512 は不変。境界値
      await h.mk(db + '_n'); const n = h.repo(db + '_n'); // 世代つき操作 ID は 256 バイト（`g<世代>.<dbId>.` が 40 バイト前後 → 識別部分 216 まで）。文書 ID は doc_+識別部分
      const sfx = (len) => 'o'.repeat(len); const doc = async (len) => window.__call(async () => n.createDoc(window.__docArgs(await n.newOpId(sfx(len)))));
      const opl = (await n.newOpId('')).length; o.newOp = JSON.stringify([await doc(256 - opl), await doc(257 - opl), await doc(300)]);
      const cr = await n.createDoc(window.__docArgs(await n.newOpId())); o.newOpIds = JSON.stringify([await window.__call(async () => n.reviseDoc({ docId: cr.value.docId, expectedLatestRevNo: 1, title: 'x', body: 'y', opId: await n.newOpId('r'.repeat(256 - opl)) })), await window.__call(async () => n.reviseDoc({ docId: cr.value.docId, expectedLatestRevNo: 2, title: 'x', body: 'y', opId: await n.newOpId('r'.repeat(257 - opl)) }))]);
      window.__rawIds = false; void BAD; void chain; return o;
    }, { db, base, chain, opIds: ix.shortdoc600.opIds, docId: ix.shortdoc600.docId });
    eq(r.baseOk, 'ok', '基準（無加工の旧正規データ）は受理される');
    for (const [k, v] of Object.entries(r.cases)) { const [va, ip, fr, left] = v.split('/'); assert(va === 'integrity' && ip === 'integrity' && fr === 'integrity' && left === 'none', k + ': 構造が一致しない長い ID は検証・現地・隔離のすべてで拒否され隔離 DB が残らない: ' + v); }
    eq([r.same, r.normalAfter], [true, 'ok'], '拒否時は現在の DB が不変で通常利用できる');
    eq(r.newOp, JSON.stringify(['ok', 'id_too_long', 'id_too_long']), '新規の操作 ID（文書作成）は 256 バイトまで、257 以上は拒否: ' + r.newOp);
    eq(r.newOpIds, JSON.stringify(['ok', 'id_too_long']), '新規の改訂の操作 ID も 256 まで: ' + r.newOpIds);
  });

  test('KC03', [6, 7, 9], 'JR-01 の履歴判定の安全性の再確認（L-05）: 不正なタグつき ID（世代 0・先頭 0・UUID 不正・大文字・種別違い s・接尾辞なし）と header.dbId の無い入力は、保存資格だけを得て実行資格を得ない（再送は invalid_op_id）。この DB を名乗る現在・未来世代の行は dbId の有無に依らず現地復元で拒否され（future_generation）、現在の DB は不変。偽造した操作結果（不正な形状）は拒否される。他 DB のタグは foreign_operation、旧世代の自 DB のタグは stale_operation', async (env) => {
    const { p } = await prep(env); const db = env.uniq();
    const r = await p.evaluate(async ({ db }) => {
      const { backup, h } = window.proto; const code = (x) => (x.ok ? 'ok' : x.code); const H = 'a'.repeat(64); const o = {};
      const base = await window.__mkBackup(db + '_b'); await h.mk(db + '_t'); const t = h.repo(db + '_t'); const U = '12345678-1234-4234-8234-123456789abc';
      const R = (opId, epoch) => ({ opId, kind: 'doc.create', fingerprint: H, epoch, result: { docId: 'doc_gone_' + opId.slice(0, 8), revNo: 1, docNo: 1, contentHash: H, createdSeq: 1 }, createdSeq: 1 });
      const mk = async (rows, dropDb) => window.__forge(base, ({ header, recs }) => { if (dropDb) delete header.dbId; for (const x of rows) recs.push({ type: 'rec', store: 'opResults', value: x }); });
      // 1. 不正な形式のタグ（正規表現に一致しない）: 保存資格のみ・実行不可
      const malformed = ['g0.' + U + '.x', 'g01.' + U + '.x', 'g1.' + U.slice(1) + '.x', 'g1.' + U.toUpperCase() + '.x', 's1.' + U + '.x', 'g1.' + U + '.', 'g1.' + U, 'g-1.' + U + '.x', 'g1.5.' + U + '.x', ' g1.' + U + '.x'];
      o.malformed = {}; window.__rawIds = true;
      for (const dropDb of [false, true]) { const f = await mk(malformed.map((m) => R(m, 1)), dropDb); const a = await window.__ip(t, f); await t.load(); const rep = []; for (const m of malformed) rep.push(await window.__call(() => t.createDoc(window.__docArgs(m)))); const vf = (await t.verifyAll()).map((x) => x.code); o.malformed[dropDb ? 'noDbId' : 'dbId'] = JSON.stringify([code(a), rep.every((x) => x === 'invalid_op_id'), vf]); }
      // 2. この DB を名乗る行: 現在・未来世代は現地復元で拒否（dbId の有無に依らない）。現在の DB は不変
      const cur = (await t.state()).epoch; o.own = {};
      for (const dropDb of [false, true]) for (const [lab, ep] of [['next', cur + 1], ['far', cur + 5], ['huge', Number.MAX_SAFE_INTEGER]]) { const before = await window.__all(db + '_t'); const f = await mk([R('g' + ep + '.' + (await t.state()).dbId + '.f', ep)], dropDb); const a = await window.__ip(t, f); await t.load(); o.own[(dropDb ? 'noDbId/' : 'dbId/') + lab] = [code(a), before === (await window.__all(db + '_t'))].join('/'); }
      // 3. 他 DB のタグ・旧世代の自 DB タグ: 履歴として保存でき、再送は拒否される
      const stNow = await t.state(); const oldOwn = 'g1.' + stNow.dbId + '.old'; const foreign = 'g9.' + U + '.f'; await mk([R(foreign, 9), R(oldOwn, 1)], false).then(async (f) => { const a = await window.__ip(t, f); await t.load(); o.hist = [code(a), await window.__call(() => t.createDoc(window.__docArgs(foreign))), await window.__call(() => t.createDoc(window.__docArgs(oldOwn)))].join('/'); });
      // 4. 偽造した形状の操作結果（履歴の資格にならない）
      const bad = R('legacy-x', 1); bad.fingerprint = 'zz'; const fb = await mk([bad], true); const before = await window.__all(db + '_t'); const vb = await backup.validateBackup(fb); const ab = await window.__ip(t, fb); await t.load(); o.forged = [code(vb), code(ab), before === (await window.__all(db + '_t'))].join('/');
      // 5. 隔離復元: 同じ入力（dbId 無し・他 DB タグ）は新しい dbId で復元され、再送は拒否される
      const ff = await mk([R(foreign, 9), R('legacy-1', 1)], true); const fr = await backup.restoreIntoFresh(db + '_f', ff); o.fresh = code(fr); if (fr.ok) { const rf = await window.__openRepo(db + '_f'); o.freshReplay = [await window.__call(() => rf.createDoc(window.__docArgs(foreign))), await window.__call(() => rf.createDoc(window.__docArgs('legacy-1')))].join('/'); o.freshVerify = JSON.stringify((await rf.verifyAll()).map((x) => x.code)); }
      window.__rawIds = false; return o;
    }, { db });
    for (const k of ['dbId', 'noDbId']) eq(r.malformed[k], JSON.stringify(['ok', true, []]), '不正な形式のタグ（' + k + '）: 受理されるが実行資格は無い: ' + r.malformed[k]);
    for (const [k, v] of Object.entries(r.own)) assert(/^(future_generation|integrity|final_state_invalid)\/true$/.test(v), 'この DB を名乗る現在・未来世代の行（' + k + '）は現地復元で拒否され現在の DB は不変: ' + v);
    eq(r.hist, 'ok/foreign_operation/stale_operation', '他 DB のタグ・旧世代の自 DB タグは履歴として保存でき、再送は拒否される: ' + r.hist);
    eq(r.forged, 'integrity/integrity/true', '偽造した形状は検証・現地復元で拒否され現在の DB は不変');
    eq([r.fresh, r.freshReplay, r.freshVerify], ['ok', 'foreign_operation/invalid_op_id', '[]'], '隔離復元（dbId 無し・他 DB タグ）: ' + JSON.stringify([r.fresh, r.freshReplay, r.freshVerify]));
  });
  test('KC04', [6, 7, 9], '容量: 旧操作 ID 由来の長い ID を含む旧バックアップは、総容量の上限（setTotalLimit で縮小）を超える復元を現地・隔離とも原子的に拒否し（現在の DB 不変・隔離 DB なし）、上限内なら受理される。長い操作結果の行が 8MiB を超える場合も拒否される', async (env) => {
    const { p } = await prep(env); const db = env.uniq(); const T = LEG('chain2000');
    const r = await p.evaluate(async ({ db, T }) => {
      const { backup, h, store } = window.proto; const code = (x) => (x.ok ? 'ok' : x.code); const o = {}; const size = new TextEncoder().encode(T).length;
      await h.mk(db + '_t'); const t = h.repo(db + '_t'); const before = await window.__all(db + '_t');
      store.testOnly.setTotalLimit(size - 1000); const a = await window.__ip(t, T); await t.load(); const fr = await backup.restoreIntoFresh(db + '_f1', T); store.testOnly.setTotalLimit(null);
      o.small = [code(a), code(fr), before === (await window.__all(db + '_t')), (await window.__exists(db + '_f1')) ? 'left' : 'none'].join('/');
      const a2 = await window.__ip(t, T); await t.load(); o.ok = [code(a2), JSON.stringify((await t.verifyAll()).map((x) => x.code)), code(await backup.restoreIntoFresh(db + '_f2', T))].join('/');
      // 8MiB を超える長い操作結果の行
      const H = 'a'.repeat(64); const big = { opId: 'q'.repeat(8388608), kind: 'doc.revise', fingerprint: H, epoch: 1, result: { docId: 'doc_x', revNo: 1, contentHash: H, createdSeq: 1 }, createdSeq: 1 };
      const f = await window.__forge(T, ({ recs }) => { recs.push({ type: 'rec', store: 'opResults', value: big }); }); const before2 = await window.__all(db + '_t'); const a3 = await window.__ip(t, f); await t.load(); const fr3 = await backup.restoreIntoFresh(db + '_f3', f);
      o.big = [code(await backup.validateBackup(f)), code(a3), code(fr3), before2 === (await window.__all(db + '_t')), (await window.__exists(db + '_f3')) ? 'left' : 'none'].join('/');
      return o;
    }, { db, T });
    assert(/^(capacity_exceeded|total_too_large|integrity|final_state_invalid)\/(capacity_exceeded|total_too_large|integrity|final_state_invalid)\/true\/none$/.test(r.small), '総容量を超える復元は両経路で原子的に拒否: ' + r.small); eq(r.ok, 'ok/[]/ok', '上限内なら受理: ' + r.ok);
    assert(/^[a-z_]+\/[a-z_]+\/[a-z_]+\/true\/none$/.test(r.big) && !r.big.startsWith('ok'), '8MiB を超える行は拒否され現在の DB は不変: ' + r.big);
  });
}
