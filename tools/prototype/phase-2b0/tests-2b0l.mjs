// Phase 2B-0K: 旧履歴の独立復旧（JR-01）と既存文書 ID の互換性・派生 ID の限定個別契約（JR-02）の反証・回帰試験。合成データのみ。
// 入力は、旧試作 30fdf45 の正規 API が出力した無加工のバックアップ（fixtures/legacy-30fdf45。fixtures/gen-legacy-2b0k.mjs で生成）と必要最小限の合成ファイル。
// 実装側の試験であり、Codex の原反証（docs/v0.2/handoff/phase-2b0jr-independent-review.zip）とは区別する。
import fs from 'node:fs'; import path from 'node:path'; import { fileURLToPath } from 'node:url';
import { SETUP } from './tests-2b0d.mjs';
const FX = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures/legacy-30fdf45');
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
  const ROWH = "'a'.repeat(64)";

  // ===================== K-02 / JR-01: タグなし旧世代の操作結果を含む正規バックアップの独立復旧 =====================
  test('KA01', [6, 7, 9], 'JR-01（Codex 反証の再現を含む）: 旧試作 30fdf45 の正規 API（世代 1・2・4・7 の作成・改訂・承認・承認取消）が出力した無加工のバックアップを、隔離復元→現地復元（文書集合を空に置換）→出力→再検証→元 DB に依存しない新規隔離復元→通常利用→再出力→再復元（3 回）しても成立する。旧操作の照会結果は不変で、再送・再実行は拒否される', async (env) => {
    const { p } = await prep(env); const db = env.uniq();
    const idx = fxIndex.filter((x) => /^ep\d+$/.test(x.name)); const files = Object.fromEntries(idx.map((x) => [x.name, LEG(x.name)])); const meta = Object.fromEntries(idx.map((x) => [x.name, { key: x.key, docId: x.docId, epoch: x.epoch }]));
    const r = await p.evaluate(async ({ db, files, meta }) => {
      const { backup, h } = window.proto; window.__rawIds = true; const o = {}; const code = (x) => (x.ok ? 'ok' : x.code);
      await h.mk(db + '_empty'); const empty = (await backup.exportBackup(h.repo(db + '_empty').db)).text;
      for (const [n, T] of Object.entries(files)) {
        const m = meta[n]; const ids = [m.key, m.key + '-rev', m.key + '-ap', m.key + '-rv']; const rec = { oldEpoch: m.epoch };
        const q = async (rp) => JSON.stringify(await Promise.all(ids.map((i) => rp.opResult(i))));
        const replay = async (rp) => { const x = JSON.stringify([await window.__call(() => rp.createDoc(window.__docArgs(ids[0]))), await window.__call(() => rp.reviseDoc({ docId: m.docId, expectedLatestRevNo: 2, title: 'x', body: 'x', opId: ids[1] })), await window.__call(() => rp.approve({ docId: m.docId, revNo: 1, opId: ids[2] })), await window.__call(() => rp.revoke({ docId: m.docId, revNo: 1, approvalId: 'x', opId: ids[3] }))]); return x; };
        rec.validate = code(await backup.validateBackup(T)); const A = db + '_' + n + 'A'; rec.fresh1 = code(await backup.restoreIntoFresh(A, T));
        const rA = await window.__openRepo(A); rec.verify1 = JSON.stringify((await rA.verifyAll()).map((x) => x.code)); const q0 = await q(rA); rec.queried = JSON.parse(q0).every((x) => x && x.opId); rec.replay1 = await replay(rA);
        const a = await window.__ip(rA, empty); await rA.load(); rec.inPlaceEmpty = code(a); rec.docsAfter = (await window.__snapAll(A)).documents.length; rec.query2 = (await q(rA)) === q0;
        rec.verify2 = JSON.stringify((await rA.verifyAll()).map((x) => x.code)); const ex = await backup.exportBackup(rA.db); rec.export = code(ex); rec.validate2 = code(await backup.validateBackup(ex.text));
        let text = ex.text; rec.rounds = [];
        for (let i = 0; i < 3; i++) { const nm = db + '_' + n + 'R' + i; const fr = await backup.restoreIntoFresh(nm, text); const rr = { fresh: code(fr) };
          if (fr.ok) { const rN = await window.__openRepo(nm); rr.verify = JSON.stringify((await rN.verifyAll()).map((x) => x.code)); rr.query = (await q(rN)) === q0; rr.replay = await replay(rN);
            rr.normal = await window.__call(async () => rN.createDoc(window.__docArgs(await rN.newOpId()))); const e2 = await backup.exportBackup(rN.db); rr.export = code(e2); rr.validate = code(await backup.validateBackup(e2.text));
            const ip = await window.__ip(rN, e2.text); await rN.load(); rr.inPlaceSelf = code(ip); rr.verifyAfter = JSON.stringify((await rN.verifyAll()).map((x) => x.code)); rr.queryAfter = (await q(rN)) === q0; text = (await backup.exportBackup(rN.db)).text; }
          rec.rounds.push(rr); }
        { const nm = db + '_' + n + 'P'; await h.mk(nm); const rp = h.repo(nm); const a1 = await window.__ip(rp, T); await rp.load(); const a2 = await window.__ip(rp, empty); await rp.load(); // 旧形式を現地復元 → 空へ現地復元
          const e3 = await backup.exportBackup(rp.db); rec.pop = JSON.stringify([code(a1), code(a2), code(e3), e3.ok ? code(await backup.validateBackup(e3.text)) : null, e3.ok ? code(await backup.restoreIntoFresh(nm + '_f', e3.text)) : null, (await q(rp)) === q0]); }
        o[n] = rec;
      }
      return o;
    }, { db, files, meta });
    const REJ = JSON.stringify(['invalid_op_id', 'invalid_op_id', 'invalid_op_id', 'invalid_op_id']);
    for (const [n, x] of Object.entries(r)) {
      eq([x.validate, x.fresh1, x.verify1, x.queried, x.replay1, x.inPlaceEmpty, x.docsAfter, x.query2, x.verify2, x.export, x.validate2], ['ok', 'ok', '[]', true, REJ, 'ok', 0, true, '[]', 'ok', 'ok'], n + ': 旧形式の隔離復元・現地復元（文書集合を空へ）・出力・再検証: ' + JSON.stringify(x));
      for (const [i, rr] of x.rounds.entries()) eq([rr.fresh, rr.verify, rr.query, rr.replay, rr.normal, rr.export, rr.validate, rr.inPlaceSelf, rr.verifyAfter, rr.queryAfter], ['ok', '[]', true, REJ, 'ok', 'ok', 'ok', 'ok', '[]', true], n + ' 独立復旧 ' + (i + 1) + ' 回目（元 DB 非依存）: ' + JSON.stringify(rr));
      eq(x.pop, JSON.stringify(['ok', 'ok', 'ok', 'ok', 'ok', true]), n + ': 旧形式ファイルの現地復元→空へ現地復元→出力→検証→隔離復元（照会不変）: ' + x.pop);
    }
  });

  test('KA02', [6, 7, 9], 'JR-01: 操作結果の履歴は、保存資格（形状・型・主キー・fingerprint・結果の検査）と実行資格（世代つき操作 ID）を分けて判定する。世代 1・7・安全整数の最大、タグなし／retired／他 DB タグ、対象あり／なし、作成・改訂・承認・取消、header.dbId の有無の全組合せで、受理した復元は検証・出力・再隔離復元が成立し履歴の行は不変。不正な形状・型・fingerprint は検証・両復元で拒否され、現在の DB は不変', async (env) => {
    const { p } = await prep(env); const db = env.uniq();
    const r = await p.evaluate(async ({ db }) => {
      const { backup, h } = window.proto; const o = { combos: 0, bad: [] }; const MAXS = Number.MAX_SAFE_INTEGER; const H = 'a'.repeat(64); const code = (x) => (x.ok ? 'ok' : x.code);
      const base = await window.__mkBackup(db + '_b'); const rows = base.split('\n').filter(Boolean).map((l) => JSON.parse(l)); const hdr = rows[0];
      const docId = rows.find((x) => x.store === 'documents').value.id; const apId = rows.find((x) => x.store === 'approvals')?.value.id ?? 'ap_none';
      await h.mk(db + '_t'); const tgt = h.repo(db + '_t'); const foreign = crypto.randomUUID();
      const mk = (form, epoch, kind, present, i) => { const opId = form === 'foreign' ? 'g' + epoch + '.' + foreign + '.x' + i : 'legacy-' + form + i; const ap = kind === 'doc.approve' || kind === 'doc.revoke';
        const result = ap ? { approvalId: present ? apId : 'ap_gone', createdSeq: 1 } : { docId: present ? docId : 'doc_gone', revNo: 1, ...(kind === 'doc.create' ? { docNo: 1 } : {}), contentHash: H, createdSeq: 1 };
        return form === 'retired' ? { opId, kind, fingerprint: H, result, createdSeq: 1, retired: true } : { opId, kind, fingerprint: H, epoch, result, createdSeq: 1 }; };
      let i = 0;
      for (const form of ['untagged', 'retired', 'foreign']) for (const epoch of (form === 'retired' ? [null] : [1, 7, MAXS])) for (const kind of ['doc.create', 'doc.revise', 'doc.approve', 'doc.revoke']) for (const present of [true, false]) {
        i++; const dropDb = i % 2 === 0; const row = mk(form, epoch, kind, present, i);
        const f = await window.__forge(base, ({ header, recs }) => { if (dropDb) delete header.dbId; recs.push({ type: 'rec', store: 'opResults', value: row }); });
        const tag = form + '/' + epoch + '/' + kind + '/' + (present ? 'target' : 'gone') + '/' + (dropDb ? 'noDbId' : 'dbId'); o.combos++;
        const v = await backup.validateBackup(f); if (!v.ok) { o.bad.push(tag + ': validate ' + v.code); continue; }
        const a = await window.__ip(tgt, f); await tgt.load(); if (!a.ok) o.bad.push(tag + ': in-place ' + a.code);
        else { const vf = (await tgt.verifyAll()).map((x) => x.code); if (vf.length) o.bad.push(tag + ': verify ' + vf);
          const ex = await backup.exportBackup(tgt.db); if (!ex.ok || !(await backup.validateBackup(ex.text)).ok) o.bad.push(tag + ': export/validate');
          const stored = (await window.__snapAll(db + '_t')).opResults.find((x) => x.opId === row.opId); if (JSON.stringify(stored) !== JSON.stringify(row)) o.bad.push(tag + ': history row changed'); }
        const fr = await backup.restoreIntoFresh(db + '_f' + i, f); if (!fr.ok) o.bad.push(tag + ': fresh ' + fr.code);
        else { const rf = await window.__openRepo(db + '_f' + i); const vv = (await rf.verifyAll()).map((x) => x.code); const e2 = await backup.exportBackup(rf.db); const fr2 = e2.ok ? await backup.restoreIntoFresh(db + '_g' + i, e2.text) : e2;
          if (vv.length || !e2.ok || !(await backup.validateBackup(e2.text)).ok || !fr2.ok) o.bad.push(tag + ': fresh-chain ' + vv + ' ' + code(e2) + ' ' + code(fr2)); }
      }
      const mut = { fingerprint: (x) => { x.fingerprint = 'zz'; }, epoch_frac: (x) => { x.epoch = 1.5; }, epoch_zero: (x) => { x.epoch = 0; }, unknown_key: (x) => { x.zz = 1; }, result_null: (x) => { x.result = null; }, kind: (x) => { x.kind = 'doc.bogus'; }, createdSeq: (x) => { x.createdSeq = -1; }, opId_empty: (x) => { x.opId = ''; }, result_fields: (x) => { delete x.result.contentHash; }, retired_false: (x) => { x.retired = false; } };
      o.mut = {}; const beforeT = await window.__all(db + '_t');
      for (const [k, fn] of Object.entries(mut)) { const row = mk('untagged', 7, 'doc.create', false, 900); fn(row); const f = await window.__forge(base, ({ recs }) => { recs.push({ type: 'rec', store: 'opResults', value: row }); });
        const v = await backup.validateBackup(f); const a = await window.__ip(tgt, f); await tgt.load(); const fr = await backup.restoreIntoFresh(db + '_m' + k, f); o.mut[k] = [code(v), code(a), code(fr)].join('/'); }
      o.mutSame = beforeT === (await window.__all(db + '_t'));
      { const row = mk('untagged', hdr.epoch, 'doc.create', false, 901); row.opId = 'g' + hdr.epoch + '.' + hdr.dbId + '.own'; const f = await window.__forge(base, ({ recs }) => { recs.push({ type: 'rec', store: 'opResults', value: row }); }); const v = await backup.validateBackup(f); o.ownCurrent = code(v) + ':' + JSON.stringify(v).slice(0, 200); }
      return o;
    }, { db });
    eq(r.bad, [], '全組合せ（' + r.combos + '）で、受理した履歴は現地・隔離の両復元・出力・再検証・再隔離復元が成立し履歴の行は不変: ' + JSON.stringify(r.bad.slice(0, 5)));
    eq(Object.values(r.mut).every((x) => /^integrity\/integrity\/integrity$/.test(x)), true, '不正な形状・型・fingerprint は検証・現地・隔離のすべてで拒否: ' + JSON.stringify(r.mut)); eq(r.mutSame, true, '拒否時は現在の DB が不変');
    assert(/^integrity/.test(r.ownCurrent), '世代つき（実行資格のある形式）で対象を失った行は履歴の根拠が無いので検証で拒否: ' + r.ownCurrent);
  });

  test('KA03', [6, 7, 9], 'JR-01: 履歴の保存資格は実行資格を与えない。復元した旧操作は、タグなし → invalid_op_id、他 DB タグ → foreign_operation、旧世代の自 DB タグ → stale_operation で再送・再実行とも拒否され、照会は読み取り専用で成功する。現行世代の正当な操作は冪等に再送できる。外部ファイルの世代は現在の実行世代にならない（現地復元は現在値+1、隔離復元は 2）', async (env) => {
    const { p } = await prep(env); const db = env.uniq();
    const r = await p.evaluate(async ({ db }) => {
      const { backup, h } = window.proto; const o = {}; const code = (x) => (x.ok ? 'ok' : x.code); const H = 'a'.repeat(64);
      const base = await window.__mkBackup(db + '_b'); window.__rawIds = true; const foreign = crypto.randomUUID();
      await h.mk(db + '_t'); const t = h.repo(db + '_t'); const st0 = await t.state(); const own = 'g1.' + st0.dbId + '.old';
      const R = (opId, epoch) => ({ opId, kind: 'doc.create', fingerprint: H, epoch, result: { docId: 'doc_gone', revNo: 1, docNo: 1, contentHash: H, createdSeq: 1 }, createdSeq: 1 });
      const ids = ['legacy-1', 'g7.' + foreign + '.f', own];
      const f = await window.__forge(base, ({ header, recs }) => { header.epoch = 40; for (const x of [R(ids[0], 7), R(ids[1], 7), R(ids[2], 1)]) recs.push({ type: 'rec', store: 'opResults', value: x }); });
      // 自 DB の旧世代タグ行は、現在の DB の世代が 1 より新しいときだけ stale になる。先に 1 回空の現地復元をして世代を 2 にする
      const empty = (await (async () => { await h.mk(db + '_e'); return backup.exportBackup(h.repo(db + '_e').db); })()).text; await window.__ip(t, empty); await t.load();
      const a = await window.__ip(t, f); await t.load(); o.restore = code(a); const st = await t.state(); o.epochOk = st.epoch === st0.epoch + 2; o.dbIdKept = st.dbId === st0.dbId;
      o.replays = JSON.stringify(await Promise.all(ids.map((i) => window.__call(() => t.createDoc(window.__docArgs(i))))));
      o.query = JSON.stringify(await Promise.all(ids.map(async (i) => (await t.opResult(i))?.opId ?? null)));
      const cur = await t.newOpId(); const c1 = await t.createDoc(window.__docArgs(cur)); const c2 = await t.createDoc(window.__docArgs(cur)); o.idempotent = JSON.stringify([code(c1), code(c2), c1.value?.docId === c2.value?.docId]);
      const fr = await backup.restoreIntoFresh(db + '_f', f); o.fresh = code(fr); if (fr.ok) { const rf = await window.__openRepo(db + '_f'); o.freshEpoch = (await rf.state()).epoch; o.freshReplay = await window.__call(() => rf.createDoc(window.__docArgs(ids[0]))); }
      o.ids = ids; return o;
    }, { db });
    eq([r.restore, r.epochOk, r.dbIdKept, r.replays, r.idempotent, r.fresh, r.freshEpoch, r.freshReplay], ['ok', true, true, JSON.stringify(['invalid_op_id', 'foreign_operation', 'stale_operation']), JSON.stringify(['ok', 'ok', true]), 'ok', 2, 'invalid_op_id'], '実行資格を復活させない・世代の契約を維持: ' + JSON.stringify(r));
    eq(r.query, JSON.stringify(r.ids), '履歴の照会は 3 件とも成功（読み取り専用）: ' + r.query);
  });

  test('KA04', [6, 7, 9], 'JR-01: 操作結果の履歴の行が 8MiB 以内なら現地・隔離の両方で復元でき、出力・再検証・再隔離復元が成立する。8MiB を 1 バイト超える行、総容量を超える組合せは全体拒否され、現在の DB・隔離領域に何も残らない', async (env) => {
    const { p } = await prep(env); const db = env.uniq();
    const r = await p.evaluate(async ({ db }) => {
      const { backup, h } = window.proto; const enc = new TextEncoder(); const LIM = 8388608; const H = 'a'.repeat(64); const code = (x) => (x.ok ? 'ok' : x.code); const o = {};
      const base = await window.__mkBackup(db + '_b'); await h.mk(db + '_t'); const t = h.repo(db + '_t'); await window.__ip(t, base); await t.load();
      const row = (n, pad) => ({ opId: 'legacy-big-' + n, kind: 'doc.create', fingerprint: H, epoch: 7, result: { docId: 'd' + pad, revNo: 1, docNo: 1, contentHash: H, createdSeq: 1 }, createdSeq: 1 });
      const bytes = (n, pad) => enc.encode(JSON.stringify({ type: 'rec', store: 'opResults', value: row(n, pad) })).length;
      const fileOf = async (targets) => window.__forge(base, ({ recs }) => { for (const [n, size] of targets) recs.push({ type: 'rec', store: 'opResults', value: row(n, 'x'.repeat(size - bytes(n, ''))) }); });
      o.cases = {};
      for (const [label, sizes] of [['limitMinus1', [[1, LIM - 1]]], ['limit', [[1, LIM]]], ['limitPlus1', [[1, LIM + 1]]], ['twoLimit', [[1, LIM], [2, LIM]]]]) {
        const f = await fileOf(sizes); const rec = {}; const before = await window.__all(db + '_t'); rec.validate = code(await backup.validateBackup(f));
        const a = await window.__ip(t, f); await t.load(); rec.inPlace = code(a); if (!a.ok) rec.same = before === (await window.__all(db + '_t')); else { rec.verify = JSON.stringify((await t.verifyAll()).map((x) => x.code)); const ex = await backup.exportBackup(t.db); rec.export = code(ex); if (ex.ok) { rec.revalidate = code(await backup.validateBackup(ex.text)); rec.fresh2 = code(await backup.restoreIntoFresh(db + '_x' + label, ex.text)); } await window.__ip(t, base); await t.load(); }
        const fr = await backup.restoreIntoFresh(db + '_f' + label, f); rec.fresh = code(fr); if (!fr.ok) rec.freshLeft = (await window.__exists(db + '_f' + label)) ? 'left' : 'none';
        o.cases[label] = rec; }
      return o;
    }, { db });
    const c = r.cases;
    for (const k of ['limitMinus1', 'limit']) eq([c[k].inPlace, c[k].verify, c[k].export, c[k].revalidate, c[k].fresh2, c[k].fresh], ['ok', '[]', 'ok', 'ok', 'ok', 'ok'], k + ': 8MiB 以内の履歴の行は両経路で復元でき往復が成立: ' + JSON.stringify(c[k]));
    for (const k of ['limitPlus1', 'twoLimit']) { assert(c[k].inPlace !== 'ok' && c[k].fresh !== 'ok', k + ': 上限超過は両経路で拒否: ' + JSON.stringify(c[k])); eq([c[k].same, c[k].freshLeft], [true, 'none'], k + ': 拒否時は現在の DB が不変で隔離領域も残らない: ' + JSON.stringify(c[k])); }
  });

  // ===================== K-03 / JR-02: 正当な既存文書 ID の互換性と、限定された派生 ID の個別契約 =====================
  test('KB01', [6, 7, 9], 'JR-02（Codex 反証の再現を含む）: 旧試作 30fdf45 の正規 API が出力した文書 ID 20〜513 バイト（および 607・2000）の無加工のバックアップが、検証・隔離復元・現地復元でき、ID は変更されない。改訂・承認・承認取消・リンク・下書き・完全削除（承認があれば拒否／無ければ evdel/ + 元の ID）・出力・再検証・再復元が成立する。派生 ID は元の ID + 34 / + 6 バイト以内', async (env) => {
    const { p } = await prep(env); const db = env.uniq();
    const files = fxIndex.filter((x) => /^(id|plain)\d+$/.test(x.name)).map((x) => ({ name: x.name, docId: x.docId, bytes: x.docIdBytes, ops: x.ops, oldValidate: x.oldValidate, text: LEG(x.name) }));
    const r = await p.evaluate(async ({ db, files }) => {
      const { backup, h } = window.proto; window.__rawIds = false; const enc = new TextEncoder(); const code = (x) => (x.ok ? 'ok' : x.code); const out = [];
      for (const f of files) {
        const docId = f.docId; const T = f.text; const rec = { name: f.name, bytes: f.bytes, ops: f.ops.join(','), oldValidate: f.oldValidate }; const nm = db + '_' + f.name;
        rec.validate = code(await backup.validateBackup(T)); rec.fresh = code(await backup.restoreIntoFresh(nm + 'F', T)); await h.mk(nm); const repo = h.repo(nm); const a = await window.__ip(repo, T); await repo.load(); rec.inPlace = code(a);
        rec.idKept = (await window.__snapAll(nm)).documents.some((d) => d.id === docId); rec.verify0 = JSON.stringify((await repo.verifyAll()).map((x) => x.code));
        if (rec.fresh === 'ok') { const rf = await window.__openRepo(nm + 'F'); rec.idKeptFresh = (await window.__snapAll(nm + 'F')).documents.some((d) => d.id === docId); rec.verifyFresh = JSON.stringify((await rf.verifyAll()).map((x) => x.code)); } else rec.freshDetail = JSON.stringify(await backup.restoreIntoFresh(nm + 'F', T)).slice(0, 300);
        if (f.ops.includes('revoke')) {
          const rv = await repo.reviseDoc({ docId, expectedLatestRevNo: 2, title: 'r3', body: 'r3', opId: await repo.newOpId(), links: [] }); rec.revise = code(rv);
          const ap = await repo.approve({ docId, revNo: 3, opId: await repo.newOpId() }); rec.approve = code(ap); rec.revoke = ap.ok ? code(await repo.revoke({ docId, revNo: 3, approvalId: ap.value.approvalId, opId: await repo.newOpId() })) : 'skip';
          const ln = await repo.createDoc(window.__docArgs(await repo.newOpId(), { links: [{ kind: 'responds_to', targetDocId: docId, targetRevNo: 1 }] })); rec.link = code(ln);
          const rl = await repo.reviseDoc({ docId, expectedLatestRevNo: 3, title: 'r4', body: 'r4', opId: await repo.newOpId(), links: [{ kind: 'responds_to', targetDocId: ln.value?.docId, targetRevNo: 1 }] }); rec.reviseLink = code(rl);
          rec.draft = await window.__call(async () => repo.saveDraft({ sessionId: await repo.newSessionId(), docId, baseRevNo: 4, title: 'd', body: 'b' }));
          rec.deleteRefused = code(await repo.deleteDocFull(docId, { confirmed: await h.conf(repo) }));
        } else if (f.name.startsWith('plain')) {
          rec.delete = code(await repo.deleteDocFull(docId, { confirmed: await h.conf(repo) })); const evs = (await window.__snapAll(nm)).events.filter((e) => e.id.startsWith('evdel/')); rec.evdel = evs.map((e) => enc.encode(e.id).length - enc.encode(docId).length).join(',');
        }
        const snap = await window.__snapAll(nm); const lens = snap.links.filter((l) => l.docId === docId).map((l) => enc.encode(l.id).length - enc.encode(docId).length); rec.linkExtra = lens.length ? Math.max(...lens) : null; rec.linkOver512 = snap.links.filter((l) => enc.encode(l.id).length > 512).length;
        rec.verify1 = JSON.stringify((await repo.verifyAll()).map((x) => x.code)); rec.rt = await window.__roundtrip(repo, nm, 'KB01' + f.name);
        const ex = await backup.exportBackup(repo.db); const ip2 = await window.__ip(repo, ex.text); await repo.load(); rec.again = code(ip2); rec.verify2 = JSON.stringify((await repo.verifyAll()).map((x) => x.code)); rec.fresh3 = code(await backup.restoreIntoFresh(nm + 'G', ex.text));
        out.push(rec);
      }
      return out;
    }, { db, files });
    for (const x of r) {
      if (x.bytes > 513) { // 承認範囲（Codex 反証の 479・506・507・512・513 バイト）の外。作成操作 ID（文書 ID と同長）自体が操作結果・イベントの ID 上限 512 を超えるため、従来どおり拒否される（残存事項: 未承認の ID 例外が必要になるため、家主判断まで保留）
        eq([x.oldValidate, x.validate, x.fresh, x.inPlace, x.idKept], ['ok', 'integrity', 'integrity', 'integrity', false], x.name + '（' + x.bytes + ' バイト・承認範囲外）: 従来どおり原子的に拒否（現状維持）: ' + JSON.stringify(x)); continue; }
      eq([x.oldValidate, x.validate, x.fresh, x.inPlace, x.idKept, x.idKeptFresh, x.verify0, x.verifyFresh, x.verify1, x.again, x.verify2, x.fresh3], ['ok', 'ok', 'ok', 'ok', true, true, '[]', '[]', '[]', 'ok', '[]', 'ok'], x.name + '（' + x.bytes + ' バイト）: 旧正規データの検証・両復元・ID 保存・往復: ' + JSON.stringify(x));
      assert(x.rt === 'ok' || x.rt === undefined || String(x.rt).startsWith('ok') || x.rt === true, x.name + ': 往復（出力→検証→隔離復元→再出力→再復元）: ' + JSON.stringify(x.rt));
      if (x.ops.includes('revoke')) { eq([x.revise, x.approve, x.revoke, x.link, x.reviseLink, x.draft, x.deleteRefused], ['ok', 'ok', 'ok', 'ok', 'ok', 'ok', 'has_approvals'], x.name + ': 改訂・承認・承認取消・リンク・下書き・完全削除の拒否: ' + JSON.stringify(x)); assert(x.linkExtra === null || x.linkExtra <= 34, x.name + ': リンク ID は元の ID + 34 バイト以内: ' + x.linkExtra); if (x.bytes >= 512) assert(x.linkOver512 > 0, x.name + ': 512 バイト以上ではリンク ID が 512 を超える実例（限定契約が必要な範囲）を含む: ' + x.linkOver512); }
      if (x.name.startsWith('plain')) eq([x.delete, x.evdel], ['ok', '6'], x.name + ': 完全削除と evdel/ + 元の ID（+6 バイト）: ' + JSON.stringify(x));
    }
  });

  test('KB02', [6, 7, 9], 'JR-02: 例外は限定的。構造が一致するリンク ID・完全削除イベント ID だけが元の ID + 34 / + 6 バイトまで許され、構造が一致しない 513 バイト以上のリンク・イベント・承認・下書き・操作結果の ID は従来どおり拒否される。新規文書 ID は 256 バイトを超えて生成できない。容量を超える派生行は原子的に拒否される', async (env) => {
    const { p } = await prep(env); const db = env.uniq();
    const r = await p.evaluate(async ({ db, plain }) => {
      const { backup, h, store } = window.proto; const code = (x) => (x.ok ? 'ok' : x.code); const o = { rej: {} };
      const base = await window.__mkBackup(db + '_b'); const rows = base.split('\n').filter(Boolean).map((l) => JSON.parse(l)); const link = rows.find((x) => x.store === 'links')?.value; const ev = rows.find((x) => x.store === 'events')?.value; const ap = rows.find((x) => x.store === 'approvals')?.value;
      o.have = [!!link, !!ev, !!ap]; const long = 'q'.repeat(600); const attempts = {};
      if (link) { attempts.link_bad_structure = (rs) => rs.push({ type: 'rec', store: 'links', value: { ...link, id: link.docId + ':' + link.revNo + ':x' + long } }); attempts.link_wrong_doc_prefix = (rs) => rs.push({ type: 'rec', store: 'links', value: { ...link, id: long + ':1:7' } }); }
      if (ev) { attempts.event_ev = (rs) => rs.push({ type: 'rec', store: 'events', value: { ...ev, id: 'ev_' + long } }); attempts.event_evdel_mismatch = (rs) => rs.push({ type: 'rec', store: 'events', value: { ...ev, id: 'evdel/' + long, kind: 'doc.delete', entityId: 'other' } }); }
      if (ap) attempts.approval = (rs) => rs.push({ type: 'rec', store: 'approvals', value: { ...ap, id: 'ap_' + long } });
      attempts.opresult_id = (rs) => rs.push({ type: 'rec', store: 'opResults', value: { opId: 'legacy-' + long, kind: 'doc.create', fingerprint: 'a'.repeat(64), epoch: 1, result: { docId: 'doc_gone', revNo: 1, docNo: 1, contentHash: 'a'.repeat(64), createdSeq: 1 }, createdSeq: 1 } });
      attempts.draft_id = (rs) => rs.push({ type: 'rec', store: 'drafts', value: window.__draftRow('legacy-' + long) });
      await h.mk(db + '_t'); const t = h.repo(db + '_t'); const before = await window.__all(db + '_t');
      for (const [k, fn] of Object.entries(attempts)) { const f = await window.__forge(base, ({ header, recs }) => { header.draftSeq = Math.max(header.draftSeq, 1); fn(recs); }); const v = await backup.validateBackup(f); const a = await window.__ip(t, f); await t.load(); const fr = await backup.restoreIntoFresh(db + '_r' + k, f); o.rej[k] = [code(v), code(a), code(fr)].join('/'); }
      o.same = before === (await window.__all(db + '_t'));
      await h.mk(db + '_n'); const n = h.repo(db + '_n'); window.__rawIds = true; o.newLong = await window.__call(async () => n.createDoc(window.__docArgs('x'.repeat(260)))); window.__rawIds = false; o.newOk = await window.__call(async () => n.createDoc(window.__docArgs(await n.newOpId())));
      await h.mk(db + '_c'); const c = h.repo(db + '_c'); const ipc = await window.__ip(c, plain); await c.load(); o.ipc = code(ipc); const docId = (await window.__snapAll(db + '_c')).documents[0]?.id;
      const tgt = await c.createDoc(window.__docArgs(await c.newOpId())); const sizeNow = new TextEncoder().encode((await backup.exportBackup(c.db)).text).length; const b2 = await window.__all(db + '_c');
      store.testOnly.setTotalLimit(sizeNow - 2000); const rv = await c.reviseDoc({ docId, expectedLatestRevNo: 1, title: 'x', body: 'y', opId: await c.newOpId(), links: [{ kind: 'responds_to', targetDocId: tgt.value.docId, targetRevNo: 1 }] }); store.testOnly.setTotalLimit(null);
      o.capacity = code(rv); o.capSame = b2 === (await window.__all(db + '_c')); o.capVerify = JSON.stringify((await c.verifyAll()).map((x) => x.code));
      const rv2 = await c.reviseDoc({ docId, expectedLatestRevNo: 1, title: 'x', body: 'y', opId: await c.newOpId(), links: [{ kind: 'responds_to', targetDocId: tgt.value.docId, targetRevNo: 1 }] }); o.revNormal = code(rv2); o.revVerify = JSON.stringify((await c.verifyAll()).map((x) => x.code));
      return o;
    }, { db, plain: LEG('plain513') });
    for (const [k, v] of Object.entries(r.rej)) eq(v, 'integrity/integrity/integrity', k + ': 構造が一致しない 513 バイト以上の ID は検証・現地・隔離のすべてで拒否（例外を自動拡大しない）: ' + v);
    eq([r.same, r.newLong, r.newOk], [true, 'id_too_long', 'ok'], '拒否時は現在の DB が不変。新規 ID は 256 バイトのまま: ' + JSON.stringify([r.same, r.newLong, r.newOk]));
    eq([r.capacity, r.capSame, r.capVerify, r.revNormal, r.revVerify], ['capacity_exceeded', true, '[]', 'ok', '[]'], '容量超過の派生行は原子的に拒否され、通常の改訂（元の ID + 34 バイトのリンク）は成立する: ' + JSON.stringify(r));
  });
}
