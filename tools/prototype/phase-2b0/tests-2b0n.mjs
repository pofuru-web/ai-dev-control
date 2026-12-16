// Phase 2B-0K 最終残件: 旧セッション ID（下書き・終了済み下書きの主キー）の限定互換性。合成データのみ。
// 入力は旧試作 30fdf45 の正規 API が出力した無加工のバックアップ（fixtures/legacy-30fdf45-2b0n。生成は fixtures/gen-legacy-2b0n.mjs）。
import fs from 'node:fs'; import path from 'node:path'; import { fileURLToPath } from 'node:url';
import { SETUP } from './tests-2b0d.mjs';
const FX = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures/legacy-30fdf45-2b0n');
const fxIndex = JSON.parse(fs.readFileSync(path.join(FX, 'index.json'), 'utf8')).files;
export function register({ test, assert, eq }) {
  const HELP = `
    window.__ip = async (repo, text) => { const { backup, h } = window.proto; const conf = await h.conf(repo); const L = await backup.acquireRestoreLease(repo, 'own', { ttlMs: 60000 }); const r = await backup.applyRestore(repo, text, { token: L.value.token, confirmed: conf }); try { await backup.releaseRestoreLease?.(repo, L.value.token); } catch {} return r; };
    window.__call = async (f) => { try { const r = await f(); return r?.ok === true ? 'ok' : (r?.code ?? 'no_code'); } catch (e) { return 'throw:' + (e?.code ?? e?.name ?? String(e)); } };
    window.__all = async (name) => { const s = await window.__snapAll(name); const o = {}; for (const k of window.proto.backup.PORTABLE) o[k] = s[k]; return JSON.stringify(o); };
    window.__sem = async (name) => { const s = await window.__snapAll(name); const o = {}; for (const k of window.proto.backup.PORTABLE) o[k] = (s[k] ?? []).filter((r) => !(k === 'events' && String(r.id).startsWith('evrestore/'))); return JSON.stringify(o); };
    window.__roundtrip = async (repo, name, label) => { const { backup } = window.proto; const ex = await backup.exportBackup(repo.db); if (!ex.ok) return label + ':export:' + ex.code; const v = await backup.validateBackup(ex.text); if (!v.ok) return label + ':validate:' + v.code;
      let text = ex.text, prev = null; for (let i = 1; i <= 3; i++) { const nm = name + '_rt' + i + '_' + Math.random().toString(36).slice(2, 8); const r = await backup.restoreIntoFresh(nm, text); if (!r.ok) return label + ':fresh' + i + ':' + r.code; const rp = await window.__openRepo(nm); const e = await backup.exportBackup(rp.db); if (!e.ok) return label + ':export' + i + ':' + e.code; const s = await window.__sem(nm); if (prev !== null && prev !== s) return label + ':semantic_diff' + i; prev = s; text = e.text; }
      return 'ok'; };`;
  const prep = async (env) => { const c = await env.ctx(); const p = await env.page(c); await p.evaluate(SETUP + HELP + ';0'); return { c, p }; };
  const LEG = (n) => fs.readFileSync(path.join(FX, n + '.ndjson'), 'utf8');

  test('KD01', [6, 7, 9], '旧セッション ID の限定互換（案 A）: 旧試作 30fdf45 の正規 API が出力した、長いセッション ID（256/257/511/512/513/607/1000/2000 バイト・日本語・区切り文字・タグ風）の下書き・終了記録つきの無加工バックアップが、検証・現地復元・隔離復元で受理され、下書き本体・文書 ID・基底版・セッション ID が完全に保全され、再出力・再検証・再復元・3 往復でも保たれる', async (env) => {
    const { p } = await prep(env); const db = env.uniq();
    const files = fxIndex.filter((x) => /^(draft|ended|docdel)/.test(x.name)).map((x) => ({ name: x.name, sid: x.sessionId, sid2: x.sid2 ?? null, docId: x.docId, oldValidate: x.oldValidate, text: LEG(x.name) }));
    const r = await p.evaluate(async ({ db, files }) => {
      const { backup, h } = window.proto; const code = (x) => (x.ok ? 'ok' : x.code); const out = [];
      for (const f of files) {
        const T = f.text; const nm = db + '_' + f.name; const rec = { name: f.name, oldValidate: f.oldValidate };
        rec.validate = code(await backup.validateBackup(T)); rec.fresh = code(await backup.restoreIntoFresh(nm + 'F', T)); await h.mk(nm); const repo = h.repo(nm); rec.inPlace = code(await window.__ip(repo, T)); await repo.load();
        const sF = await window.__snapAll(nm + 'F'); const sI = await window.__snapAll(nm);
        const has = (s, st, id) => s[st].some((r) => r.id === id);
        rec.drafts = JSON.stringify([f.name.startsWith('draft') ? [has(sF, 'drafts', f.sid), has(sI, 'drafts', f.sid), has(sF, 'endedDrafts', f.sid)] : null]);
        rec.ended = f.name.startsWith('ended') ? JSON.stringify([has(sF, 'endedDrafts', f.sid), has(sI, 'endedDrafts', f.sid), has(sF, 'drafts', f.sid)]) : null;
        rec.verify = JSON.stringify([(await (await window.__openRepo(nm + 'F')).verifyAll()).map((x) => x.code), (await repo.verifyAll()).map((x) => x.code)]);
        const ex = await backup.exportBackup(repo.db); rec.export = code(ex); rec.revalidate = code(await backup.validateBackup(ex.text));
        rec.rt = await window.__roundtrip(repo, nm, f.name);
        out.push(rec);
      }
      return out;
    }, { db, files });
    for (const x of r) {
      eq([x.oldValidate, x.validate, x.fresh, x.inPlace, x.verify, x.export, x.revalidate, x.rt], ['ok', 'ok', 'ok', 'ok', '[[],[]]', 'ok', 'ok', 'ok'], x.name + ': ' + JSON.stringify(x));
      if (x.name.startsWith('draft')) eq(x.drafts, '[[true,true,false]]', x.name + ': 長い旧セッション ID の下書きが保全される: ' + x.drafts);
      if (x.name.startsWith('ended')) eq(x.ended, '[true,true,false]', x.name + ': 終了記録のみ保全: ' + x.ended);
    }
  });

  test('KD02', [6, 7, 9], '既存の長い旧セッションの終了処理・保存拒否: 復元で取り込んだ長い（513〜2000 バイト等）旧セッション ID の下書きを終了でき（ID 不変・原子的）、終了後の再保存・再終了・旧 ID による新規保存・存在しない長い ID の新規終了記録は拒否され、容量超過では下書きと終了記録が保たれる。世代つき形式の 513 バイト以上は拒否のまま', async (env) => {
    const { p } = await prep(env); const db = env.uniq();
    const files = fxIndex.filter((x) => x.name.startsWith('draft')).map((x) => ({ name: x.name, sid: x.sessionId, sid2: x.sid2, docId: x.docId, text: LEG(x.name) }));
    const r = await p.evaluate(async ({ db, files }) => {
      const { h, store } = window.proto; const out = []; window.__rawIds = true;
      for (const f of files) {
        const nm = db + '_' + f.name; await h.mk(nm); const repo = h.repo(nm); await window.__ip(repo, f.text); await repo.load(); const rec = { name: f.name };
        rec.saveOld = await window.__call(() => repo.saveDraft({ sessionId: f.sid, docId: null, baseRevNo: null, title: 't', body: 'b' }));
        rec.saveNewOld = await window.__call(() => repo.saveDraft({ sessionId: f.sid + 'Z', docId: null, baseRevNo: null, title: 't', body: 'b' }));
        rec.endGhost = await window.__call(() => repo.endDraft(f.sid + 'ghost'));
        const before = await window.__all(nm);
        // 容量不足: 総容量を現在の大きさちょうどへ縮小しても終了記録＋削除は純減ではないため、拒否されたら不変
        const dr0 = (await window.__snapAll(nm)).drafts.find((d) => d.id === f.sid);
        rec.end = await window.__call(() => repo.endDraft(f.sid)); const s = await window.__snapAll(nm);
        rec.after = JSON.stringify([s.drafts.some((d) => d.id === f.sid), s.endedDrafts.some((d) => d.id === f.sid), s.drafts.some((d) => d.id === f.sid2), dr0 ? dr0.body.length > 0 : false]);
        rec.reSave = await window.__call(() => repo.saveDraft({ sessionId: f.sid, docId: null, baseRevNo: null, title: 't', body: 'b' }));
        rec.reEnd = await window.__call(() => repo.endDraft(f.sid));
        rec.verify = JSON.stringify((await repo.verifyAll()).map((x) => x.code)); rec.rt = await window.__roundtrip(repo, nm, f.name);
        rec.beforeSame = before !== (await window.__all(nm)); // 終了で変化した（下書き→終了記録）
        out.push(rec);
      }
      window.__rawIds = false; await h.mk(db + '_n'); const n = h.repo(db + '_n'); await n.load(); const sid = await n.newSessionId('x'.repeat(600)); const sid2 = await n.newSessionId('y'.repeat(300));
      const neu = { tag600: await window.__call(() => n.saveDraft({ sessionId: sid, docId: null, baseRevNo: null, title: 't', body: 'b' })), tagEnd: await window.__call(() => n.endDraft(sid)), tag300: await window.__call(() => n.saveDraft({ sessionId: sid2, docId: null, baseRevNo: null, title: 't', body: 'b' })) };
      void store; return { out, neu };
    }, { db, files });
    for (const x of r.out) {
      eq([x.saveOld, x.saveNewOld, x.end, x.after, x.reEnd, x.verify, x.rt, x.beforeSame], [x.saveOld, x.saveNewOld, 'ok', '[false,true,true,true]', x.reEnd, '[]', 'ok', true], x.name + ': 終了後の状態: ' + JSON.stringify(x));
      assert(['id_too_long', 'invalid_session_id', 'foreign_session', 'stale_session'].includes(x.saveOld) && ['id_too_long', 'invalid_session_id', 'foreign_session', 'stale_session'].includes(x.saveNewOld), x.name + ': 旧 ID による新規保存は拒否される: ' + x.saveOld + '/' + x.saveNewOld);
      assert(x.endGhost !== 'ok' && x.reSave !== 'ok' && x.reEnd !== 'ok', x.name + ': 存在しない長い ID の新規終了記録・終了後の再保存は拒否: ' + x.endGhost + '/' + x.reSave);
    }
    eq([r.neu.tag600, r.neu.tagEnd, r.neu.tag300], ['id_too_long', 'id_too_long', 'id_too_long'], '世代つき形式の長い ID は保存・終了とも拒否（新規生成の ID は 256 バイト）: ' + JSON.stringify(r.neu));
  });

  test('KD03', [6, 7, 9], '終了済み復活の防止（IR-H01）: 長い旧セッションを終了した後に終了前のバックアップを現地復元すると、終了記録は失われず下書きも復活せず、原子的に拒否される（現在の DB 不変）。終了前後のバックアップ相互の隔離復元・往復は可能。完全削除に伴う長い旧セッションの下書き終了も原子的', async (env) => {
    const { p } = await prep(env); const db = env.uniq();
    const pre = fxIndex.filter((x) => x.name.startsWith('preend') && x.name.endsWith('_before')).map((x) => { const base = x.name.replace(/_before$/, ''); return { name: base, sid: x.sessionId, before: LEG(base + '_before'), after: LEG(base + '_after') }; });
    const dd = fxIndex.filter((x) => x.name.startsWith('docdel')).map((x) => ({ name: x.name, sid: x.sessionId, docId: x.docId, text: LEG(x.name) }));
    const r = await p.evaluate(async ({ db, pre, dd }) => {
      const { backup, h } = window.proto; const code = (x) => (x.ok ? 'ok' : x.code); const out = [], dl = [];
      for (const f of pre) {
        const nm = db + '_' + f.name; await h.mk(nm); const repo = h.repo(nm); const rec = { name: f.name };
        rec.restoreAfter = code(await window.__ip(repo, f.after)); await repo.load(); const s0 = await window.__all(nm);
        rec.validateBefore = code(await backup.validateBackup(f.before)); rec.fresh = code(await backup.restoreIntoFresh(nm + 'B', f.before));
        rec.revive = code(await window.__ip(repo, f.before)); await repo.load(); const s = await window.__snapAll(nm);
        rec.state = JSON.stringify([s.drafts.some((d) => d.id === f.sid), s.endedDrafts.some((d) => d.id === f.sid)]); rec.same = s0 === (await window.__all(nm)); rec.verify = JSON.stringify((await repo.verifyAll()).map((x) => x.code));
        out.push(rec);
      }
      // 現在の DB で終了してから終了前のバックアップを復元
      for (const f of pre) {
        const nm = db + '_e_' + f.name; await h.mk(nm); const repo = h.repo(nm); await window.__ip(repo, f.before); await repo.load(); window.__rawIds = true; const e = await window.__call(() => repo.endDraft(f.sid)); window.__rawIds = false;
        const s0 = await window.__all(nm); const rv = code(await window.__ip(repo, f.before)); await repo.load(); const s = await window.__snapAll(nm);
        out.push({ name: 'e_' + f.name, end: e, revive: rv, state: JSON.stringify([s.drafts.some((d) => d.id === f.sid), s.endedDrafts.some((d) => d.id === f.sid)]), same: s0 === (await window.__all(nm)), verify: JSON.stringify((await repo.verifyAll()).map((x) => x.code)) });
      }
      for (const f of dd) {
        const nm = db + '_' + f.name; await h.mk(nm); const repo = h.repo(nm); const rec = { name: f.name, validate: code(await backup.validateBackup(f.text)) }; rec.ip = code(await window.__ip(repo, f.text)); await repo.load();
        const s = await window.__snapAll(nm); rec.state = JSON.stringify([s.drafts.some((d) => d.id === f.sid), s.endedDrafts.some((d) => d.id === f.sid), s.documents.some((d) => d.id === f.docId && d.tombstone)]); rec.verify = JSON.stringify((await repo.verifyAll()).map((x) => x.code)); rec.rt = await window.__roundtrip(repo, nm, f.name);
        dl.push(rec);
      }
      return { out, dl };
    }, { db, pre, dd });
    for (const x of r.out) {
      if (x.name.startsWith('e_')) { eq([x.end, x.state, x.same, x.verify], ['ok', '[false,true]', true, '[]'], x.name + ': 終了後に終了前を復元しても終了記録を保ち下書きは復活しない: ' + JSON.stringify(x)); assert(x.revive !== 'ok', x.name + ': 復活する復元は拒否: ' + x.revive); }
      else { eq([x.restoreAfter, x.validateBefore, x.fresh, x.state, x.same, x.verify], ['ok', 'ok', 'ok', '[false,true]', true, '[]'], x.name + ': ' + JSON.stringify(x)); assert(x.revive !== 'ok', x.name + ': 終了後 DB への終了前復元は拒否: ' + x.revive); }
    }
    for (const x of r.dl) eq([x.validate, x.ip, x.verify, x.rt], ['ok', 'ok', '[]', 'ok'], x.name + ': ' + JSON.stringify(x));
  });

  test('KD04', [6, 7, 9], '容量・行・原子性: 長い旧セッション ID の下書きを含む旧バックアップは、総容量の縮小で現地・隔離とも原子的に拒否され（現在の DB 不変・隔離 DB なし）、上限内なら受理される。8MiB を超える行は拒否される。タグ形式のセッション ID（世代つき形式に一致）が 513 バイト以上の偽造は拒否される。長い旧セッション ID の終了は容量不足なら下書き・終了記録とも不変', async (env) => {
    const { p } = await prep(env); const db = env.uniq(); const T = LEG('draftplain2000');
    const r = await p.evaluate(async ({ db, T }) => {
      const { backup, h, store } = window.proto; const code = (x) => (x.ok ? 'ok' : x.code); const o = {}; const size = new TextEncoder().encode(T).length;
      await h.mk(db + '_t'); const t = h.repo(db + '_t'); const before = await window.__all(db + '_t');
      store.testOnly.setTotalLimit(size - 1000); const a = await window.__ip(t, T); await t.load(); const fr = await backup.restoreIntoFresh(db + '_f1', T); store.testOnly.setTotalLimit(null);
      o.small = [code(a), code(fr), before === (await window.__all(db + '_t')), (await window.__exists(db + '_f1')) ? 'left' : 'none'].join('/');
      o.ok = code(await window.__ip(t, T));
      // 8MiB 超: 長い ID の下書き本体を巨大化
      const big = await window.__forge(T, ({ header, recs }) => { header.changeSeq = Math.max(header.changeSeq, 99999); const d = recs.find((x) => x.store === 'drafts'); d.value.body = 'x'.repeat(8 * 1024 * 1024 + 10); });
      await h.mk(db + '_b'); const b = h.repo(db + '_b'); const bb = await window.__all(db + '_b'); const ba = await window.__ip(b, big); await b.load(); o.big = [code(await backup.validateBackup(big)), code(ba), bb === (await window.__all(db + '_b'))].join('/');
      // 世代つき形式（一致する）513 バイト以上の偽造: 他 DB 由来でも不正
      const forged = await window.__forge(T, ({ header, recs }) => { header.changeSeq = Math.max(header.changeSeq, 99999); const d = recs.find((x) => x.store === 'drafts'); d.value.id = 's1.12345678-1234-4234-8234-123456789abc.' + 'z'.repeat(600); });
      o.tagged = [code(await backup.validateBackup(forged)), code(await window.__ip(b, forged))].join('/'); await b.load();
      // 容量不足の終了
      await window.__ip(b, T); await b.load(); const sid = (await window.__snapAll(db + '_b')).drafts[0].id; const s0 = await window.__all(db + '_b');
      store.testOnly.setTotalLimit(new TextEncoder().encode(s0).length); window.__rawIds = true; const e = await window.__call(() => b.endDraft(sid)); window.__rawIds = false; store.testOnly.setTotalLimit(null); await b.load();
      o.endCap = [e, s0 === (await window.__all(db + '_b')), (await window.__snapAll(db + '_b')).endedDrafts.some((d) => d.id === sid)].join('/'); // 下書き本体が終了記録より大きい（純減）ので、総容量が現状ちょうどでも成功しうる。拒否なら不変・成功なら終了記録あり
      return o;
    }, { db, T });
    assert(/^(capacity_exceeded|total_too_large|integrity|final_state_invalid)\/(capacity_exceeded|total_too_large|integrity|final_state_invalid)\/true\/none$/.test(r.small), '総容量超過は現地・隔離とも原子的に拒否: ' + r.small);
    eq(r.ok, 'ok', '上限内なら受理: ' + r.ok);
    assert(/^[a-z_]+\/[a-z_]+\/true$/.test(r.big) && !r.big.startsWith('ok'), '8MiB 超の行は拒否され現在の DB は不変: ' + r.big);
    assert(/^(integrity|id_too_long)\/(integrity|id_too_long)$/.test(r.tagged), '世代つき形式の 513 バイト以上は拒否: ' + r.tagged);
    assert(/^ok\/false\/true$/.test(r.endCap) || /^[a-z_]+\/true\/false$/.test(r.endCap), '終了は、成功（終了記録あり）か、拒否（下書き・終了記録とも不変）のどちらかで原子的: ' + r.endCap);
  });
}
