// Phase 2B-0J: 復元整合性・ID 契約の限定修正（IR-H01・IR-H02・IR-M01・IR-M02）に対する反証・回帰試験（J-G01〜J-G10）。合成データのみ。
// 修正前（2aefdcf）で失敗し、修正後に成立することを確認する。拒否の試験は、拒否前後の可搬ストア全体の不変（P-08）と、拒否後に現在の DB を通常利用できることも確認する。
import { SETUP } from './tests-2b0d.mjs';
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


  // ===================== AC-05: 正常な旧形式の不必要な拒否の調査と、整合できない場合の原子的拒否（現地・隔離の両経路） =====================
  test('JE01', [6, 7, 9], 'AC-05: タグなしの旧形式（下書き・操作結果）は、安全に整合できる限り現地・隔離のどちらでも受理され、復元後の検証・出力・往復が成立する。安全に整合できない入力（対象を失ったタグなしの操作結果が復元先の世代より新しく、復元後の検証が失敗する）は、現地復元・隔離復元のどちらでも全体拒否され、現在の DB は不変。同じ入力は十分に進んだ世代の DB へなら現地復元できる（一律拒否ではない）', async (env) => {
    const { p } = await prep(env); const db = env.uniq();
    const r = await p.evaluate(async ({ db }) => {
      const { backup, h } = window.proto; await h.mk(db); const repo = h.repo(db); await h.doc(repo, 'g1'); window.__rawIds = true; const o = {};
      const base = (await backup.exportBackup(repo.db)).text; const foreign = crypto.randomUUID(); const doc = (await window.__snapAll(db)).documents[0].id;
      const H = 'a'.repeat(64); const opr = (opId, epoch, docId, extra = {}) => ({ opId, kind: 'doc.create', fingerprint: H, epoch, result: { docId, revNo: 1, docNo: 1, contentHash: H, createdSeq: 1 }, createdSeq: 1, ...extra });
      const cases = {
        draftOnly: (x) => x.recs.push({ type: 'rec', store: 'drafts', value: window.__draftRow('legacy-s1') }),
        opTargetExists: (x) => x.recs.push({ type: 'rec', store: 'opResults', value: opr('legacy-op1', 1, doc) }),
        opMissingLowEpoch: (x) => x.recs.push({ type: 'rec', store: 'opResults', value: opr('legacy-op2', 1, 'doc_gone') }),
        opMissingHiEpoch_hdr9: (x) => { x.header.epoch = 9; x.recs.push({ type: 'rec', store: 'opResults', value: opr('legacy-op4', 6, 'doc_gone') }); },
        opRetired: (x) => x.recs.push({ type: 'rec', store: 'opResults', value: opr('legacy-op6', undefined, 'doc_gone', { retired: true }) }),
        opForeignTag: (x) => x.recs.push({ type: 'rec', store: 'opResults', value: opr('g6.' + foreign + '.x', 6, 'doc_gone') }),
      };
      o.cases = {}; const files = {};
      for (const [k, fn] of Object.entries(cases)) {
        const f = await window.__forge(base, (x) => { x.header.draftSeq = Math.max(x.header.draftSeq, 1); fn(x); }); files[k] = f;
        const v = await backup.validateBackup(f); const rec = { validate: v.ok ? 'ok' : v.code };
        if (v.ok) {
          const before = await window.__all(db); const a = await window.__ip(repo, f); await repo.load(); rec.inPlace = a.ok ? 'ok' : a.code; rec.verifyIn = JSON.stringify((await repo.verifyAll()).map((x) => x.code));
          if (!a.ok) rec.sameAfterReject = before === (await window.__all(db));
          rec.rtIn = a.ok ? await window.__roundtrip(repo, db + '_in' + k, 'JE01in' + k) : 'n/a';
          const fr = await backup.restoreIntoFresh(db + '_f' + k, f); rec.fresh = fr.ok ? 'ok' : fr.code;
          if (fr.ok) { const rf = await window.__openRepo(db + '_f' + k); rec.verifyF = JSON.stringify((await rf.verifyAll()).map((x) => x.code)); const e = await backup.exportBackup(rf.db); rec.exF = e.ok ? 'ok' : e.code; if (e.ok) rec.valF = (await backup.validateBackup(e.text)).ok ? 'ok' : 'bad'; }
          else rec.freshLeft = (await window.__exists(db + '_f' + k)) ? 'left' : 'none';
          rec.normalOp = await window.__call(async () => repo.createDoc(window.__docArgs(await repo.newOpId())));
          await window.__ip(repo, base); await repo.load();
        }
        o.cases[k] = rec;
      }
      // 同じ入力を、十分に進んだ世代（新しい世代 9 以上）の DB へ現地復元する（一律拒否ではないこと）
      await h.mk(db + '_hi'); const hi = h.repo(db + '_hi'); const baseHi = (await backup.exportBackup(hi.db)).text;
      for (let i = 0; i < 8; i++) { const a = await window.__ip(hi, baseHi); await hi.load(); if (!a.ok) { o.bump = a.code; break; } }
      o.hiEpoch = (await hi.state()).epoch; const fhi = files.opMissingHiEpoch_hdr9.replace(/"epoch":9/, '"epoch":9');
      const ah = await window.__ip(hi, fhi); await hi.load(); o.hi = { restore: ah.ok ? 'ok' : ah.code, epoch: (await hi.state()).epoch, verify: JSON.stringify((await hi.verifyAll()).map((x) => x.code)) };
      if (ah.ok) { const ex = await backup.exportBackup(hi.db); o.hi.export = ex.ok ? 'ok' : ex.code; if (ex.ok) { o.hi.validate = (await backup.validateBackup(ex.text)).ok ? 'ok' : 'bad'; const fr = await backup.restoreIntoFresh(db + '_hirt', ex.text); o.hi.fresh = fr.ok ? 'ok' : fr.code; o.hi.inPlaceAgain = await (async () => { const a2 = await window.__ip(hi, ex.text); await hi.load(); return a2.ok ? 'ok' : a2.code; })(); o.hi.verifyAgain = JSON.stringify((await hi.verifyAll()).map((x) => x.code)); } }
      return o;
    }, { db });
    const c = r.cases;
    for (const k of ['draftOnly', 'opTargetExists', 'opRetired', 'opForeignTag']) eq([c[k].validate, c[k].inPlace, c[k].verifyIn, c[k].rtIn, c[k].fresh, c[k].verifyF, c[k].exF, c[k].valF, c[k].normalOp], ['ok', 'ok', '[]', 'ok', 'ok', '[]', 'ok', 'ok', 'ok'], k + ': 正常な旧形式・履歴は両経路で受理され、復元後の検証・出力・往復が成立: ' + JSON.stringify(c[k]));
    eq(c.opMissingLowEpoch.validate, 'ok', '【2B-0K で期待値を変更（承認: Phase 2B-0K §2・JR-01）】対象を失ったタグなしの旧形式の操作結果は、実行資格が無い（常に invalid_op_id）ので履歴として受理する。旧期待: integrity');
    const u = c.opMissingHiEpoch_hdr9; eq([u.validate, u.inPlace, u.fresh, u.normalOp], ['ok', 'ok', 'ok', 'ok'], '【2B-0K で期待値を変更（承認: Phase 2B-0K §2・JR-01）】対象を失ったタグなしの旧世代の操作結果は、復元先の世代に依らず履歴として受理される（旧期待: 現地・隔離とも final_state_invalid）。復元後に通常利用できる: ' + JSON.stringify(u));
    eq([r.bump ?? null, r.hi?.restore, r.hi?.verify, r.hi?.export, r.hi?.validate, r.hi?.inPlaceAgain, r.hi?.verifyAgain, r.hi?.fresh], [null, 'ok', '[]', 'ok', 'ok', 'ok', '[]', 'ok'], '【2B-0K で期待値を変更（承認: Phase 2B-0K §2・JR-01）】同じ入力は十分に進んだ世代の DB へ現地復元でき、その出力を新しい隔離 DB（世代 2）へ復元しても成立する（旧期待: 隔離復元は final_state_invalid。JR-01 の修正）: ' + JSON.stringify(r.hi) + ' hiEpoch=' + r.hiEpoch);
  });

  test('JC02', [6, 7, 9], 'AC-07: 採番値の枯渇はキー長の問題と別: 採番値が安全整数の上限のとき、文書の作成は sequence_exhausted で拒否され（書き込み前）、現在の DB は不変で、出力・検証が成立する。採番キー自体は値に依らず "docSeq:"+ID のまま', async (env) => {
    const { p } = await prep(env); const db = env.uniq();
    const r = await p.evaluate(async ({ db }) => {
      const { backup, h } = window.proto; await h.mk(db); const repo = h.repo(db); const o = {};
      const base = (await backup.exportBackup(repo.db)).text; const MAX = Number.MAX_SAFE_INTEGER;
      const f = await window.__forge(base, ({ recs }) => { recs.push({ type: 'rec', store: 'counters', value: { key: 'docSeq:p1', value: MAX } }); });
      const a = await window.__ip(repo, f); await repo.load(); o.restore = a.ok ? 'ok' : a.code;
      o.create = await window.__call(async () => repo.createDoc(window.__docArgs(await repo.newOpId())));
      o.docs = (await window.__snapAll(db)).documents.length; o.ctr = (await window.__snapAll(db)).counters.map((c) => c.key + '=' + c.value);
      o.verify = JSON.stringify((await repo.verifyAll()).map((x) => x.code)); const ex = await backup.exportBackup(repo.db); o.export = ex.ok ? 'ok' : ex.code; if (ex.ok) { const v = await backup.validateBackup(ex.text); o.validate = v.ok ? 'ok' : v.code; }
      return o;
    }, { db });
    eq([r.restore, r.create, r.docs, r.ctr, r.verify, r.export, r.validate], ['ok', 'sequence_exhausted', 0, ['docSeq:p1=9007199254740991'], '[]', 'ok', 'ok'], '採番値の枯渇は書き込み前に拒否され、状態不変: ' + JSON.stringify(r));
  });

  // ===================== J-G01・J-G04 / IR-H01: 終了前バックアップの現地復元（終了記録と下書きの整合） =====================
  test('JA01', [6, 7, 9], 'IR-H01: 旧形式（タグなし）の下書きを終了した後に、終了前のバックアップを現地復元しても、成功を返した後に出力が検証で失敗する状態（draft_session_ended）を作らない。矛盾する復元は全体を原子的に拒否し、現在の DB（終了記録・下書き・履歴・世代）は不変で、拒否後も通常利用できる。タグ付きの旧世代・他 DB 由来の下書きは履歴として従来どおり復元でき、復元後の出力・検証・再復元が成立する', async (env) => {
    const { p } = await prep(env); const db = env.uniq();
    const r = await p.evaluate(async ({ db }) => {
      const { backup, h } = window.proto; await h.mk(db); const repo = h.repo(db); const o = {}; await h.doc(repo, 'g1'); window.__rawIds = true; // 不正・旧形式の ID をそのまま本体へ渡す
      const base = (await backup.exportBackup(repo.db)).text; const st0 = await repo.state(); const foreignDb = crypto.randomUUID();
      const variants = { untagged: 'legacy-session-1', foreign: 's' + (st0.epoch + 3) + '.' + foreignDb + '.x', ownStale: 's' + st0.epoch + '.' + st0.dbId + '.' + crypto.randomUUID() };
      o.v = {};
      for (const [k, sid] of Object.entries(variants)) {
        const pre = await window.__forge(base, ({ header, recs }) => { header.draftSeq = Math.max(header.draftSeq, 1); recs.push({ type: 'rec', store: 'drafts', value: window.__draftRow(sid) }); }); // 終了前のバックアップ（下書き本体を含む）
        const a = await window.__ip(repo, pre); await repo.load(); const rec = { import: a.ok ? 'ok' : a.code };
        const e1 = await repo.endDraft(sid); rec.end = e1.ok ? 'ok' : e1.code; // 取り込んだ下書きの終了（終了記録を作り、下書きを消す）
        rec.endedAfterEnd = (await window.__snapAll(db)).endedDrafts.map((x) => x.id); const before = await window.__all(db); const s1 = await repo.state();
        const b = await window.__ip(repo, pre); await repo.load(); rec.again = b.ok ? 'ok' : b.code; // 終了前のバックアップを再び現地復元する
        const s2 = await repo.state(); const snap = await window.__snapAll(db);
        rec.endedKept = snap.endedDrafts.some((x) => x.id === sid); rec.draftThere = snap.drafts.some((x) => x.id === sid);
        rec.same = before === (await window.__all(db)); rec.epochSame = s1.epoch === s2.epoch && s1.changeSeq === s2.changeSeq && s1.draftSeq === s2.draftSeq;
        rec.verify = JSON.stringify((await repo.verifyAll()).map((x) => x.code));
        const ex = await backup.exportBackup(repo.db); rec.export = ex.ok ? 'ok' : ex.code; if (ex.ok) { const v = await backup.validateBackup(ex.text); rec.validate = v.ok ? 'ok' : v.code; }
        rec.rt = await window.__roundtrip(repo, db + '_' + k, 'JA01' + k);
        rec.normalOp = await window.__call(async () => repo.createDoc(window.__docArgs(await repo.newOpId())));
        window.__rawIds = true; rec.revive = await window.__call(() => repo.saveDraft({ sessionId: sid, title: 'x', body: 'y' })); window.__rawIds = false;
        o.v[k] = rec;
      }
      return o;
    }, { db });
    const u = r.v.untagged;
    eq([u.import, u.end, u.again, u.endedKept, u.draftThere, u.same, u.epochSame], ['ok', 'ok', 'ended_session_conflict', true, false, true, true], '終了済みの旧形式セッションの終了前バックアップは、現地復元が全体拒否され、現在の DB は不変（終了記録は保持）: ' + JSON.stringify(u));
    eq([u.verify, u.export, u.validate, u.rt, u.normalOp], ['[]', 'ok', 'ok', 'ok', 'ok'], '拒否後も出力・検証・往復・通常保存が成立: ' + JSON.stringify(u));
    for (const k of ['foreign', 'ownStale']) { const x = r.v[k]; eq([x.import, x.end, x.again, x.endedKept, x.verify, x.export, x.validate, x.rt, x.normalOp], ['ok', 'ok', 'ok', true, '[]', 'ok', 'ok', 'ok', 'ok'], k + ': 履歴として復元でき、復元後の出力・検証・往復が成立: ' + JSON.stringify(x)); }
    for (const [k, x] of Object.entries(r.v)) assert(x.revive !== 'ok', k + ': 終了済みセッションを保存で復活させない: ' + x.revive);
  });

  // ===================== J-G02・J-G03 / IR-H02: 復元で統合した行が 8MiB を超えない =====================
  test('JB01', [6, 7, 9], 'IR-H02: 8MiB ちょうどのカウンター行を含む有効なバックアップを、より高い採番値を持つ DB へ現地復元しても、統合後の行が 8MiB を超えて「復元は成功したが次の出力が record_too_large」になる状態を作らない。統合後の最終保存状態を検査し、超える復元は全体拒否（現在の DB・世代・採番値は不変）。上限ちょうど・未満の復元は成功し、往復が成立する', async (env) => {
    const { p } = await prep(env); const db = env.uniq();
    const r = await p.evaluate(async ({ db }) => {
      const { backup, h } = window.proto; const enc = new TextEncoder(); const LIM = 8388608; const o = {};
      await h.mk(db); const repo = h.repo(db); for (let i = 0; i < 9; i++) await repo.createDoc(window.__docArgs(await repo.newOpId())); // 現在の採番値 docSeq:p1 = 10
      const cur = (await window.__snapAll(db)).counters.find((c) => c.key === 'docSeq:p1')?.value; o.curCounter = cur;
      await h.mk(db + '_src'); const src = h.repo(db + '_src'); const srcText = (await backup.exportBackup(src.db)).text;
      const line = (pad, value) => JSON.stringify({ type: 'rec', store: 'counters', value: { key: 'docSeq:p1', value, pad } });
      const fileWith = async (bytes, value) => { const empty = enc.encode(line('', value)).length; return window.__forge(srcText, ({ recs }) => { recs.push({ type: 'rec', store: 'counters', value: { key: 'docSeq:p1', value, pad: 'x'.repeat(bytes - empty) } }); }); };
      o.cases = {};
      for (const [label, bytes] of [['limitMinus1', LIM - 1], ['limit', LIM], ['limitPlus1', LIM + 1]]) {
        const f = await fileWith(bytes, 9); const v = await backup.validateBackup(f); const rec = { validate: v.ok ? 'ok' : v.code };
        if (v.ok) {
          const before = await window.__all(db); const s0 = await repo.state(); const a = await window.__ip(repo, f); await repo.load(); rec.restore = a.ok ? 'ok' : a.code; const s1 = await repo.state();
          const row = (await window.__snapAll(db)).counters.find((c) => c.key === 'docSeq:p1'); rec.mergedValue = row?.value; rec.rowBytes = row ? enc.encode(line(row.pad ?? '', row.value)).length : null;
          const ex = await backup.exportBackup(repo.db); rec.export = ex.ok ? 'ok' : ex.code; if (ex.ok) { const vv = await backup.validateBackup(ex.text); rec.revalidate = vv.ok ? 'ok' : vv.code; rec.rt = await window.__roundtrip(repo, db + '_' + label, 'JB01' + label); }
          if (!a.ok) { rec.same = before === (await window.__all(db)); rec.stateSame = s0.epoch === s1.epoch && s0.changeSeq === s1.changeSeq && s0.draftSeq === s1.draftSeq; }
          rec.normalOp = await window.__call(async () => repo.createDoc(window.__docArgs(await repo.newOpId())));
          // 次の試験のために元の状態へ戻す（行のパディングを取り除いた現在値の DB を作り直す）
          await window.__ip(repo, srcText); await repo.load();
          for (let i = 0; i < 9; i++) await repo.createDoc(window.__docArgs(await repo.newOpId()));
        }
        o.cases[label] = rec;
      }
      return o;
    }, { db });
    const c = r.cases; eq(r.curCounter, 10, '現在の採番値');
    eq([c.limitMinus1.validate, c.limitMinus1.restore, c.limitMinus1.export, c.limitMinus1.revalidate, c.limitMinus1.rt], ['ok', 'ok', 'ok', 'ok', 'ok'], '8MiB 未満（統合で +1 しても上限内）は復元でき、往復が成立: ' + JSON.stringify(c.limitMinus1));
    eq([c.limit.validate, c.limit.restore, c.limit.same, c.limit.stateSame, c.limit.normalOp], ['ok', 'record_too_large', true, true, 'ok'], '8MiB ちょうど＋統合で +1 は、復元が全体拒否され、現在の DB・世代・採番値は不変、拒否後も通常保存できる: ' + JSON.stringify(c.limit));
    assert(c.limitPlus1.validate !== 'ok', '8MiB を超える入力は検証で拒否: ' + JSON.stringify(c.limitPlus1));
  });

  // ===================== J-G05 / IR-M01: 既存 ID 由来のカウンターキー（'docSeq:' + 旧版由来のプロジェクト ID） =====================
  test('JC01', [6, 7, 9], 'IR-M01・J-03: 旧版由来の長いプロジェクト ID（Codex 実測 607 バイトのキーを含む 511/512/513/607/2000 バイト、日本語・区切り文字入り）の採番キー "docSeq:"+ID は、ID より常に 7 バイト長いだけ（増加量は固定）で、通常の採番・出力・検証・繰り返し現地復元・隔離復元・往復が成立し、キーの長さは復元の反復で伸びない。ID の別キーとの衝突はない。採番行が 1 行 8MiB を超える ID では、文書の作成が（書き込み前に）拒否され、出力不能な行を作らない', async (env) => {
    const { p } = await prep(env); const db = env.uniq();
    const r = await p.evaluate(async ({ db }) => {
      const { backup, h } = window.proto; const enc = new TextEncoder(); const o = { cases: [] };
      const LONGS = [['k511', 'a'.repeat(504)], ['k512', 'b'.repeat(505)], ['k513', 'c'.repeat(506)], ['k607', 'd'.repeat(600)], ['k2000', 'e'.repeat(1993)], ['jp', 'プロジェクト😀'.repeat(60)], ['delim', ('docSeq:x:y/z' + '.'.repeat(30)).repeat(8)]];
      window.__rawIds = true;
      for (const [label, pid] of LONGS) {
        const name = db + '_' + label; await h.mk(name); const repo = h.repo(name); const rec = { label, keyBytes: enc.encode('docSeq:' + pid).length, idBytes: enc.encode(pid).length };
        const base = (await backup.exportBackup(repo.db)).text; const projRow = (await window.__snapAll(name)).projects[0];
        const f = await window.__forge(base, ({ recs }) => { recs.push({ type: 'rec', store: 'projects', value: { ...projRow, id: pid, name: 'long ' + label } }); });
        const a = await window.__ip(repo, f); await repo.load(); rec.import = a.ok ? 'ok' : a.code;
        const c1 = await repo.createDoc(window.__docArgs(await repo.newOpId(), { projectId: pid, taskId: null })); const c2 = await repo.createDoc(window.__docArgs(await repo.newOpId(), { projectId: pid, taskId: null }));
        rec.create = [c1.ok ? c1.value.docNo : c1.code, c2.ok ? c2.value.docNo : c2.code];
        let snap = await window.__snapAll(name); const key = 'docSeq:' + pid; rec.counter = snap.counters.filter((x) => x.key === key).map((x) => x.value); rec.keys = snap.counters.length;
        rec.verify = JSON.stringify((await repo.verifyAll()).map((x) => x.code));
        const sizes = []; for (let i = 0; i < 3; i++) { const ex = await backup.exportBackup(repo.db); if (!ex.ok) { rec.export = ex.code; break; } const ip = await window.__ip(repo, ex.text); if (!ip.ok) { rec.again = ip.code; break; } await repo.load(); const k = (await window.__snapAll(name)).counters.map((x) => enc.encode(x.key).length); sizes.push(Math.max(...k)); }
        rec.keyLenAfterRestores = sizes; rec.rt = await window.__roundtrip(repo, name, 'JC01' + label);
        const c3 = await repo.createDoc(window.__docArgs(await repo.newOpId(), { projectId: pid, taskId: null })); rec.afterRestore = c3.ok ? c3.value.docNo : c3.code; // 復元後も番号が戻らない
        o.cases.push(rec);
      }
      // 衝突: 'docSeq:' を含む別のプロジェクト ID と、接頭辞・接尾辞の関係にある ID は別のキーになる
      o.keys = new Set(['a', 'docSeq:a', 'a:', 'a:b', 'docSeq:docSeq:a'].map((x) => 'docSeq:' + x)).size;
      // 採番行の行長: プロジェクト行は 8MiB 以内でも、'docSeq:' + ID の採番行が 8MiB を超える ID では、作成が拒否される
      const LIM = 8388608; await h.mk(db + '_big'); const big = h.repo(db + '_big'); const baseB = (await backup.exportBackup(big.db)).text; const projB = (await window.__snapAll(db + '_big')).projects[0];
      const projLine = (id) => JSON.stringify({ type: 'rec', store: 'projects', value: { ...projB, id, name: 'big' } }); const ctrLine = (id, v) => JSON.stringify({ type: 'rec', store: 'counters', value: { key: 'docSeq:' + id, value: v } });
      const over = projLine('').length; const maxId = LIM - over; const pid = 'z'.repeat(maxId); // プロジェクト行がちょうど 8MiB
      o.bigLines = [enc.encode(projLine(pid)).length, enc.encode(ctrLine(pid, 2)).length, LIM];
      const fB = await window.__forge(baseB, ({ recs }) => { recs.push({ type: 'rec', store: 'projects', value: { ...projB, id: pid, name: 'big' } }); });
      const ib = await window.__ip(big, fB); await big.load(); o.bigImport = ib.ok ? 'ok' : ib.code;
      const before = await window.__all(db + '_big'); const cb = await big.createDoc(window.__docArgs(await big.newOpId(), { projectId: pid, taskId: null })); o.bigCreate = cb.ok ? 'ok' : cb.code;
      o.bigSame = before === (await window.__all(db + '_big')); const ex = await backup.exportBackup(big.db); o.bigExport = ex.ok ? 'ok' : ex.code; o.bigNormal = await window.__call(async () => big.createDoc(window.__docArgs(await big.newOpId())));
      window.__rawIds = false; return o;
    }, { db });
    for (const c of r.cases) {
      eq([c.keyBytes - c.idBytes, c.import, c.create, c.counter, c.verify, c.rt, c.afterRestore, c.export, c.again], [7, 'ok', [1, 2], [3], '[]', 'ok', 3, undefined, undefined], c.label + ': 採番キーは ID + 7 バイトで、作成・往復が成立: ' + JSON.stringify(c));
      assert(c.keyLenAfterRestores.length === 3 && c.keyLenAfterRestores.every((n) => n === c.keyLenAfterRestores[0]), c.label + ': 繰り返し現地復元でキーは伸びない: ' + JSON.stringify(c.keyLenAfterRestores));
    }
    eq(r.keys, 5, '別の ID は別のキーになる（固定接頭辞のため衝突しない）');
    eq([r.bigLines[0] <= r.bigLines[2], r.bigLines[1] > r.bigLines[2], r.bigImport, r.bigCreate, r.bigSame, r.bigExport, r.bigNormal], [true, true, 'ok', 'record_too_large', true, 'ok', 'ok'], '採番行が 8MiB を超える ID の作成は拒否され、DB は不変で出力できる: ' + JSON.stringify(r.bigLines) + JSON.stringify(r));
  });

  // ===================== J-G06 / IR-M02・J-04: 正当な既存文書 ID（新規生成は 256、既存の受理は 512 条件を緩めない範囲） =====================
  test('JD01', [6, 7, 9], 'IR-M02・J-04: 新規生成の文書 ID は 256 バイト以内で、既存の文書 ID は 260 バイトで一律に拒否されない。261・300・478（派生のリンク ID が 512 以内に収まる最大。暫定的な実装状態であり、正式な互換性上限ではない）バイトの既存文書 ID（2B-0F より前の試作は操作 ID をそのまま文書 ID にしていた）は、検証・両復元・参照・承認・改訂・リンク・下書き・往復が成立し、ID は変更されない。479 バイト以上は 512 条件を緩めない限り派生 ID が収まらないため保留として拒否され、拒否は全ストア不変', async (env) => {
    const { p } = await prep(env); const db = env.uniq();
    const r = await p.evaluate(async ({ db }) => {
      const { backup, h } = window.proto; const enc = new TextEncoder(); const o = { cases: [] }; window.__rawIds = true;
      const mkForged = async (name, n) => { await h.mk(name); const rm = h.repo(name); const dm = await rm.createDoc(window.__docArgs(await rm.newOpId())); const textM = (await backup.exportBackup(rm.db)).text;
        const revRow = textM.split('\n').filter(Boolean).map((l) => JSON.parse(l)).find((x) => x.type === 'rec' && x.store === 'revisions').value; const old = dm.value.docId; const nid = old + 'あ'.repeat(0) + 'q'.repeat(n - enc.encode(old).length);
        const { contentHash, hashVersion, createdSeq, opId, ...f } = revRow; void contentHash; void hashVersion; void createdSeq; void opId; const newHash = await window.proto.canon.hashRevision({ ...f, docId: nid, links: [] });
        const text = await window.__forge(textM, ({ recs }) => { for (const x of recs) { const v = x.value; if (x.store === 'documents' && v.id === old) v.id = nid; if (x.store === 'events' && v.entityId === old) v.entityId = nid; if (x.store === 'opResults' && v.result?.docId === old) v.result.docId = nid; if (x.store === 'revisions' && v.docId === old) { v.docId = nid; v.contentHash = newHash; } } }); return { text, nid }; };
      for (const n of [261, 300, 478]) {
        const name = db + '_' + n; const { text, nid } = await mkForged(name + '_src', n); const rec = { n, bytes: enc.encode(nid).length };
        const v = await backup.validateBackup(text); rec.validate = v.ok ? 'ok' : v.code; await h.mk(name); const repo = h.repo(name); const a = await window.__ip(repo, text); await repo.load(); rec.import = a.ok ? 'ok' : a.code;
        rec.idKept = (await window.__snapAll(name)).documents.some((d) => d.id === nid);
        const ap = await repo.approve({ docId: nid, revNo: 1, opId: await repo.newOpId() }); rec.approve = ap.ok ? 'ok' : ap.code;
        const rv = await repo.reviseDoc({ docId: nid, expectedLatestRevNo: 1, title: 'r', body: 'r', opId: await repo.newOpId() }); rec.revise = rv.ok ? 'ok' : rv.code;
        const ln = await repo.createDoc(window.__docArgs(await repo.newOpId(), { links: [{ kind: 'responds_to', targetDocId: nid, targetRevNo: 1 }] })); rec.link = ln.ok ? 'ok' : ln.code;
        rec.draft = await window.__call(async () => repo.saveDraft({ sessionId: await repo.newSessionId(), docId: nid, baseRevNo: 2, title: 'd', body: 'b' }));
        const del = await repo.deleteDocFull(nid, { confirmed: await h.conf(repo) }); rec.deleteRefused = del.ok ? 'ok' : del.code; // 承認・被参照のある文書の完全削除は既存契約どおり拒否
        rec.verify = JSON.stringify((await repo.verifyAll()).map((x) => x.code));
        const maxD = (await window.__snapAll(name)); rec.maxDerived = Math.max(...['links', 'events', 'approvals'].flatMap((s) => maxD[s].map((x) => enc.encode(x.id).length)));
        rec.rt = await window.__roundtrip(repo, name, 'JD01_' + n); rec.fresh = (await backup.restoreIntoFresh(name + '_f', text)).code ?? 'ok';
        const ex = await backup.exportBackup(repo.db); const ip2 = await window.__ip(repo, ex.text); rec.again = ip2.ok ? 'ok' : ip2.code; await repo.load(); rec.verify2 = JSON.stringify((await repo.verifyAll()).map((x) => x.code));
        o.cases.push(rec);
      }
      { const { text: t479 } = await mkForged(db + '_479src', 479); const v479 = await backup.validateBackup(t479); o.v479 = v479.ok ? 'ok' : v479.code; await h.mk(db + '_479'); const r479 = h.repo(db + '_479'); const b479 = await window.__all(db + '_479'); const a479 = await window.__ip(r479, t479); await r479.load(); o.ip479 = a479.ok ? 'ok' : a479.code; o.same479 = b479 === (await window.__all(db + '_479')); } // 保留範囲（512 条件を緩めない限り派生 ID が収まらない）の拒否と不変
      window.__rawIds = false; return o;
    }, { db });
    eq([r.v479, r.ip479, r.same479], ['ok', 'ok', false], '【2B-0K で期待値を変更（承認: Phase 2B-0K §2・JR-02 案 1）】479 バイトの既存文書 ID は正式な互換性上限（478）を持たず、既存契約の範囲で受理される（旧期待: integrity で保留拒否）。実在の旧 API 出力での検証は KB01: ' + JSON.stringify([r.v479, r.ip479, r.same479]));
    for (const c of r.cases) {
      eq([c.bytes, c.validate, c.import, c.idKept, c.approve, c.revise, c.link, c.draft, c.deleteRefused, c.verify, c.rt, c.fresh, c.again, c.verify2], [c.n, 'ok', 'ok', true, 'ok', 'ok', 'ok', 'ok', 'has_approvals', '[]', 'ok', 'ok', 'ok', '[]'], c.n + ' バイトの既存文書 ID: 保全・参照・承認・改訂・リンク・下書き・往復: ' + JSON.stringify(c));
      assert(c.maxDerived <= 512, c.n + ': 派生 ID は 512 バイト以内: ' + c.maxDerived);
    }
  });

  test('JB02', [6, 7, 9], 'IR-H02: 統合後の行長の判定は実際の出力（UTF-8・JSON エスケープ・マルチバイト）で行う。パディングが日本語（3 バイト）・絵文字（4 バイト）・引用符（エスケープで 2 バイト）の行でも、8MiB ちょうどは出力でき、統合で 1 バイト超える復元は全体拒否される。採番値が安全整数の上限付近・桁数が増える統合でも判定される', async (env) => {
    const { p } = await prep(env); const db = env.uniq();
    const r = await p.evaluate(async ({ db }) => {
      const { backup, h } = window.proto; const enc = new TextEncoder(); const LIM = 8388608; const o = { cases: {} };
      await h.mk(db); const repo = h.repo(db); for (let i = 0; i < 9; i++) await repo.createDoc(window.__docArgs(await repo.newOpId()));
      await h.mk(db + '_src'); const src = h.repo(db + '_src'); const srcText = (await backup.exportBackup(src.db)).text;
      const line = (pad, value) => JSON.stringify({ type: 'rec', store: 'counters', value: { key: 'docSeq:p1', value, pad } });
      for (const [label, unit] of [['jp', 'あ'], ['emoji', '😀'], ['quote', '"'], ['newline', '\n']]) {
        const empty = enc.encode(line('', 9)).length; const uBytes = enc.encode(line(unit, 9)).length - empty; const nUnits = Math.floor((LIM - empty) / uBytes); const fill = LIM - empty - nUnits * uBytes;
        const pad = unit.repeat(nUnits) + 'x'.repeat(fill); const f = await window.__forge(srcText, ({ recs }) => { recs.push({ type: 'rec', store: 'counters', value: { key: 'docSeq:p1', value: 9, pad } }); });
        const rec = { lineBytes: enc.encode(line(pad, 9)).length, uBytes }; const v = await backup.validateBackup(f); rec.validate = v.ok ? 'ok' : v.code;
        if (v.ok) { const before = await window.__all(db); const a = await window.__ip(repo, f); await repo.load(); rec.restore = a.ok ? 'ok' : a.code; if (!a.ok) rec.same = before === (await window.__all(db)); const ex = await backup.exportBackup(repo.db); rec.export = ex.ok ? 'ok' : ex.code; await window.__ip(repo, srcText); await repo.load(); for (let i = 0; i < 9; i++) await repo.createDoc(window.__docArgs(await repo.newOpId())); }
        o.cases[label] = rec;
      }
      // 採番値が安全整数の上限付近: ファイルの値が上限（2^53-1）なら現在値との統合でも増えず、復元できる。上限を超える統合（docNo+1）は枯渇として拒否される
      const sf = await window.__forge(srcText, ({ recs }) => { recs.push({ type: 'rec', store: 'counters', value: { key: 'docSeq:p1', value: Number.MAX_SAFE_INTEGER } }); }); const sv = await backup.validateBackup(sf); o.safeMax = sv.ok ? 'ok' : sv.code;
      if (sv.ok) { const before = await window.__all(db); const a = await window.__ip(repo, sf); await repo.load(); o.safeMaxRestore = a.ok ? 'ok' : a.code; o.safeMaxExport = (await backup.exportBackup(repo.db)).ok ? 'ok' : 'ng'; if (!a.ok) o.safeSame = before === (await window.__all(db)); }
      return o;
    }, { db });
    for (const [k, c] of Object.entries(r.cases)) eq([c.lineBytes, c.validate, c.restore, c.same, c.export], [8388608, 'ok', 'record_too_large', true, 'ok'], k + ': 8MiB ちょうど＋統合 +1 バイトは全体拒否（実測の行長で判定）: ' + JSON.stringify(c));
    assert(r.safeMax !== 'ok' || ['ok', 'sequence_exhausted'].includes(r.safeMaxRestore), '採番値の上限付近の復元は成功するか安全に拒否される: ' + JSON.stringify(r));
    if (r.safeMaxRestore === 'ok') assert(r.safeMaxExport === 'ok', '成功した復元は出力できる: ' + JSON.stringify(r));
  });

  // ===================== PBT: 復元の最終保存状態の不変条件（モデルは実装の判定関数を使わない） =====================
  test('PB6', [6, 9, 10], 'J-PBT: 復元の最終保存状態の不変条件の性質試験（検証・出力は実装の関数を使うため、期待結果を独立に予測するモデルではない。拒否時の不変・終了記録の非減少・成功時の往復だけを独立に検査する。シード 1〜20 と 7001〜7040 の 60 シード × 24 操作）。操作列（文書作成・下書き保存・終了・タグなし/他 DB の下書きの取り込み・過去のバックアップの現地復元・採番行の肥大化）の後で、不変条件だけを検査する: 成功した復元は必ず出力→検証→隔離復元ができ検証で問題が出ない。拒否された復元は全ストア不変。終了記録は決して減らない', async (env) => {
    const SEEDS = process.env.ADC_PBT_SEEDS ? process.env.ADC_PBT_SEEDS.split(',').map(Number).filter(Number.isFinite) : [...Array.from({ length: 20 }, (_, i) => i + 1), ...Array.from({ length: 40 }, (_, i) => 7001 + i)]; const OPS = 24;
    const c = await env.ctx(); const pg = await env.page(c); await pg.evaluate(SETUP + HELP + ';0'); const base = env.uniq();
    const out = await pg.evaluate(async ({ SEEDS, OPS, base }) => {
      const { h, backup } = window.proto; const failures = []; const stat = { ops: 0, restoresOk: 0, restoresRejected: 0 }; window.__rawIds = true;
      const rng = (seed) => { let a = seed >>> 0; return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; };
      for (const seed of SEEDS) {
        const R = rng(seed); const pick = (a) => a[Math.floor(R() * a.length)]; const name = base + '_s' + seed; await h.mk(name); const repo = h.repo(name); const log = []; let fail = null; const rec = (step, prop, detail) => { if (!fail) fail = { seed, step, prop, detail, ops: log.slice(-6), repro: 'ADC_PBT_SEEDS=' + seed + ' (PB6)' }; };
        const backups = []; const sessions = []; let endedMax = 0;
        for (let i = 0; i < OPS && !fail; i++) {
          const k = Math.floor(R() * 7); stat.ops++;
          try {
            if (k === 0) { await repo.createDoc(window.__docArgs(await repo.newOpId())); log.push('doc'); }
            else if (k === 1) { const sid = await repo.newSessionId(); const r = await repo.saveDraft({ sessionId: sid, title: 't' + i, body: 'b' }); if (r.ok) sessions.push(sid); log.push('save'); }
            else if (k === 2 && sessions.length) { await repo.endDraft(pick(sessions)); log.push('end'); }
            else if (k === 3) { const ex = await backup.exportBackup(repo.db); if (ex.ok) backups.push(ex.text); log.push('export'); }
            else if (k === 4) { // 取り込み: タグなし・他 DB・自 DB 旧世代の下書きを含むファイルを現地復元
              const ex = await backup.exportBackup(repo.db); if (!ex.ok) continue; const st = await repo.state(); const id = pick(['legacy-' + seed + '-' + i, 's' + (st.epoch + 2) + '.' + crypto.randomUUID() + '.x' + i, 's' + st.epoch + '.' + st.dbId + '.' + crypto.randomUUID()]);
              const f = await window.__forge(ex.text, ({ header, recs }) => { header.draftSeq = Math.max(header.draftSeq, 1); recs.push({ type: 'rec', store: 'drafts', value: window.__draftRow(id) }); }); backups.push(f); sessions.push(id); log.push('import:' + id.slice(0, 8));
              const before = await window.__all(name); const a = await window.__ip(repo, f); await repo.load(); if (a.ok) stat.restoresOk++; else stat.restoresRejected++; if (!a.ok && before !== (await window.__all(name))) rec(i, 'rejected restore must leave all stores unchanged', a.code);
            } else if (k === 5 && backups.length) { // 過去のバックアップ（終了前のものを含む）を現地復元
              const f = pick(backups); const before = await window.__all(name); const endedBefore = (await window.__snapAll(name)).endedDrafts.length; const a = await window.__ip(repo, f); await repo.load(); log.push('restore:' + (a.ok ? 'ok' : a.code));
              if (a.ok) stat.restoresOk++; else { stat.restoresRejected++; if (before !== (await window.__all(name))) rec(i, 'rejected restore must leave all stores unchanged', a.code); }
              const endedAfter = (await window.__snapAll(name)).endedDrafts.length; if (endedAfter < endedBefore) rec(i, 'ended records must never decrease', endedBefore + '->' + endedAfter); endedMax = Math.max(endedMax, endedAfter);
            } else if (k === 6) { // 採番行の肥大化: 大きなパディング付きの採番行を持つファイルを復元（統合で行が 8MiB を超えうる）
              const ex = await backup.exportBackup(repo.db); if (!ex.ok) continue; const f = await window.__forge(ex.text, ({ recs }) => { const pad = 'x'.repeat(8388608 - 120 - Math.floor(R() * 200)); recs.push({ type: 'rec', store: 'counters', value: { key: 'docSeq:p1', value: 3, pad } }); }); const v = await backup.validateBackup(f); if (!v.ok) continue;
              const before = await window.__all(name); const a = await window.__ip(repo, f); await repo.load(); log.push('pad:' + (a.ok ? 'ok' : a.code)); if (a.ok) stat.restoresOk++; else { stat.restoresRejected++; if (before !== (await window.__all(name))) rec(i, 'rejected restore must leave all stores unchanged', a.code); }
            }
          } catch (e) { rec(i, 'no exception', String(e?.code ?? e?.message ?? e).slice(0, 120)); }
          if (fail) break;
          // 不変条件（毎操作後）: 現在の状態は検証で問題が出ず、出力でき、出力は検証でき、隔離復元でき、通常の保存が続けられる
          const vr = await repo.verifyAll(); if (vr.length) { rec(i, 'verifyAll must be clean', vr.map((x) => x.code).join(',')); break; }
          const ex = await backup.exportBackup(repo.db); if (!ex.ok) { rec(i, 'export must succeed', ex.code); break; } const vv = await backup.validateBackup(ex.text); if (!vv.ok) { rec(i, 'validate of own export must succeed', vv.code); break; }
          if (i % 6 === 5) { const rt = await window.__roundtrip(repo, name, 'PB6'); if (rt !== 'ok') { rec(i, 'roundtrip must succeed', rt); break; } }
        }
        if (fail) failures.push(fail);
      }
      window.__rawIds = false; return { failures, stat };
    }, { SEEDS, OPS, base });
    if (out.failures.length) (await import('node:fs')).writeFileSync(new URL('./results/pbt-failure-PB6.json', import.meta.url), JSON.stringify(out.failures, null, 2));
    eq(out.failures, [], `PB6 held for ${SEEDS.length} seeds × ${OPS} ops (${out.stat.ops} attempts, restores ok ${out.stat.restoresOk}, rejected ${out.stat.restoresRejected})`);
    assert(out.stat.restoresOk >= SEEDS.length && out.stat.restoresRejected >= 1, '成功・拒否の両方の復元が実行された: ' + JSON.stringify(out.stat));
  });
}
