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
}
