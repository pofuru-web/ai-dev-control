// ブラウザ上の試験（run.mjs から register される）。合成データのみ。
import fs from 'node:fs';
import { execSync } from 'node:child_process';
import { placeMark, removeMark, PREV } from './lib/m2.mjs';
export function register({ test, assert, eq, Unverified }) {
  test('H1', [11], 'ハッシュ: 正常16件と、オブジェクト入力の拒否ベクトルを Chromium で検証（rawJson の重複キーは Node 側）', async (env) => {
    const doc = JSON.parse(fs.readFileSync(new URL('../../../docs/v0.2/hash-vectors.json', import.meta.url), 'utf8'));
    const page = await env.page(await env.ctx());
    const r = await page.evaluate(async ({ doc }) => {
      const { canon } = window.proto; const out = { badOk: [], badRej: [], rejOk: 0, rejBad: [] };
      for (const v of doc.vectors) { try { if (canon.canonicalOf(v.input) !== v.canonical || (await canon.hashRevision(v.input)) !== v.sha256) out.badOk.push(v.name); else out.rejOk += 0; } catch (e) { out.badOk.push(v.name + ':' + e.message); } }
      for (const v of doc.rejected) {
        if (!v.input) continue; // rawJson（重複キー）は Node 側の厳密パーサ試験で扱う
        let input = v.input; if (v.name === 'explicit-undefined') input = { ...input, taskId: undefined };
        try { canon.canonicalOf(input); out.rejBad.push(v.name); } catch { out.rejOk++; }
      }
      return out;
    }, { doc });
    eq(r.badOk, [], 'vectors'); eq(r.rejBad, [], 'rejected-but-accepted');
    return { vectors: doc.vectors.length, note: '拒否ベクトルの生 JSON（重複キー）は Node 側 pure.test と strict-json で検証。ブラウザでは入力オブジェクト型のみ' };
  });
  test('S1', [3, 7, 9], '保存: 文書作成・版・リンク・承認の往復と整合性検査', async (env) => {
    const page = await env.page(await env.ctx()); const db = env.uniq();
    const r = await page.evaluate(async (db) => {
      const { h } = window.proto; await h.mk(db); const repo = h.repo(db);
      const c1 = await h.doc(repo, 'op1'); const c2 = await h.doc(repo, 'op2', { links: [{ kind: 'responds_to', targetDocId: c1.value.docId, targetRevNo: 1 }] });
      const ap = await repo.approve({ docId: c1.value.docId, revNo: 1, opId: 'ap1' });
      const rv = await repo.reviseDoc({ docId: c1.value.docId, expectedLatestRevNo: 1, title: 'x', body: 'y', opId: 'rv1' });
      return { c1, c2, ap, rv, problems: await repo.verifyAll(), st: await repo.state() };
    }, db);
    assert(r.c1.ok && r.c2.ok && r.ap.ok && r.rv.ok, JSON.stringify(r));
    eq(r.problems, [], 'integrity'); eq(r.st.changeSeq, 4 + 3, 'changeSeq(3 seed + 4 ops)');
  });

  const snap = (page, db) => page.evaluate(async (db) => { const { store } = window.proto; const repo = window.proto.h.repo(db); const r = await store.run(repo.db, store.ALL_STORES, async (tx) => { const o = {}; for (const n of store.ALL_STORES) o[n] = await store.req(tx.objectStore(n).getAll()); return o; }, { mode: 'readonly' }); return JSON.stringify(r.value); }, db);

  test('S2', [3, 7], '原子性: 明示 abort（リンク先なし）・不正入力の拒否で全ストア不変。同一 opId の再試行は二重作成しない', async (env) => {
    const page = await env.page(await env.ctx()); const db = env.uniq();
    await page.evaluate((db) => window.proto.h.mk(db), db);
    const before = await snap(page, db);
    const r = await page.evaluate(async (db) => {
      const { h } = window.proto; const repo = h.repo(db); const out = {};
      out.noTarget = await h.doc(repo, 'x1', { links: [{ kind: 'related', targetDocId: 'doc_none', targetRevNo: 1 }] });
      const sparse = []; sparse[1] = { kind: 'related', targetDocId: 'd', targetRevNo: 1 };
      for (const [k, extra] of Object.entries({ sparse: { links: sparse }, unknownKey: { bogus: 1 }, lone: { body: 'a\ud800b' }, badType: { docType: 'nope' } })) {
        try { const x = await h.doc(repo, 'bad_' + k, extra); out[k] = x.ok ? 'ACCEPTED' : 'rejected:' + x.code; } catch (e) { out[k] = 'rejected:' + e.name; }
      }
      return out;
    }, db);
    eq(r.noTarget.ok, false, 'noTarget'); eq(r.noTarget.code, 'link_target_missing', 'noTarget.code');
    for (const k of ['sparse', 'unknownKey', 'lone', 'badType']) assert(String(r[k]).startsWith('rejected'), k + ' => ' + r[k]);
    eq(await snap(page, db), before, 'all stores unchanged after rejected operations');
    const two = await page.evaluate(async (db) => { const { h } = window.proto; const repo = h.repo(db); const a = await h.doc(repo, 'same'); const b = await h.doc(repo, 'same'); return { a, b, docs: (await repo.verifyAll()), n: (await window.proto.store.run(repo.db, ['documents'], async (tx) => window.proto.store.req(tx.objectStore('documents').getAll()), { mode: 'readonly' })).value.length }; }, db);
    assert(two.a.ok && two.b.ok && two.b.value.replayed === true, 'replayed ' + JSON.stringify(two.b)); eq(two.n, 1, 'one document');
  });

  test('S3', [3, 7], 'タブ終了: 作成要求を連打中にページを閉じ、再オープン後に全ストアが整合（完了分は全体で存在、未完了分は痕跡なし）', async (env) => {
    const c = await env.ctx(); const db = env.uniq();
    const page = await env.page(c); await page.evaluate((db) => window.proto.h.mk(db), db);
    await page.evaluate((db) => { const { h } = window.proto; const repo = h.repo(db); for (let i = 0; i < 300; i++) h.doc(repo, 'tc' + i, { body: 'x'.repeat(20000) }); }, db); // 待たずに発行
    await globalThis.__adcWait(page, 40); await page.close();
    const p2 = await env.page(c);
    const r = await p2.evaluate(async (db) => {
      const { h, store } = window.proto; await h.mk(db, { seed: false }); const repo = h.repo(db); const st = await repo.state();
      const g = async (n) => (await store.run(repo.db, [n], async (tx) => store.req(tx.objectStore(n).getAll()), { mode: 'readonly' })).value.length;
      return { problems: await repo.verifyAll(), docs: await g('documents'), revs: await g('revisions'), ops: await g('opResults'), events: await g('events'), st };
    }, db);
    assert(r.docs > 0, 'some creates committed before close (else vacuous)'); eq(r.problems, [], 'integrity'); eq([r.revs, r.ops], [r.docs, r.docs], 'rev/op count == docs');
    eq(r.st.changeSeq, 3 + r.docs, 'changeSeq == seed(3) + committed docs');
    return { committedBeforeClose: r.docs, note: 'タブ終了による中断のみ。電源断・OS 強制終了の耐性は検証していない（未検証）' };
  });

  test('A1', [9], '承認: 二重承認・二重取消・存在しない参照・時計逆行・再承認、改変の検出、2タブの同時承認', async (env) => {
    const c = await env.ctx(); const db = env.uniq(); const p1 = await env.page(c), p2 = await env.page(c);
    await p1.evaluate(async (db) => { let t = 1_000_000; window.__t = () => (t -= 1000); await window.proto.h.mk(db, { clock: window.__t }); await window.proto.h.doc(window.proto.h.repo(db), 'd1'); }, db); // 時計は逆行し続ける
    const r = await p1.evaluate(async (db) => {
      const { h, store } = window.proto; const repo = h.repo(db); const D = 'doc_d1'; const o = {};
      o.a1 = await repo.approve({ docId: D, revNo: 1, opId: 'a1' }); o.dbl = await repo.approve({ docId: D, revNo: 1, opId: 'a2' });
      o.badRef = await repo.revoke({ docId: D, revNo: 1, approvalId: 'ap_nonexistent', opId: 'r0' });
      o.r1 = await repo.revoke({ docId: D, revNo: 1, approvalId: 'ap_a1', opId: 'r1' }); o.rdbl = await repo.revoke({ docId: D, revNo: 1, approvalId: 'ap_a1', opId: 'r2' });
      o.re = await repo.approve({ docId: D, revNo: 1, opId: 'a3' }); o.noRev = await repo.approve({ docId: D, revNo: 9, opId: 'a4' });
      const evs = (await store.run(repo.db, ['approvals'], async (tx) => store.req(tx.objectStore('approvals').getAll()), { mode: 'readonly' })).value;
      o.times = evs.map((e) => e.createdAt); o.seqs = evs.map((e) => e.createdSeq).sort((a, b) => a - b);
      o.problems = await repo.verifyAll();
      // 直接改変（API を介さず本文を書き換える）→ 検査で検出できるか
      await store.run(repo.db, ['revisions'], async (tx) => { const r = await store.req(tx.objectStore('revisions').get([D, 1])); r.body = 'tampered'; await store.req(tx.objectStore('revisions').put(r)); });
      o.tamper = (await repo.verifyAll()).map((p) => p.code);
      // 本文と contentHash を整合するよう両方書き換えた場合は、承認が固定した contentHash と食い違うことで検出する
      await store.run(repo.db, ['revisions'], async (tx) => { const r = await store.req(tx.objectStore('revisions').get([D, 1])); const { contentHash, hashVersion, createdSeq, opId, ...f } = r; void hashVersion; void createdSeq; void opId; void contentHash; r.contentHash = await window.proto.canon.hashRevision({ ...f, links: [] }); await store.req(tx.objectStore('revisions').put(r)); });
      o.tamper2 = (await repo.verifyAll()).map((p) => p.code);
      return o;
    }, db);
    assert(r.a1.ok && !r.dbl.ok && !r.badRef.ok && r.r1.ok && !r.rdbl.ok && r.re.ok && !r.noRev.ok, JSON.stringify(r));
    eq(r.problems, [], 'integrity incl. clock reversal'); assert(r.times[0] > r.times[2], 'clock actually went backwards (createdAt non-monotonic)');
    assert(r.tamper.includes('hash_mismatch'), 'body tamper detected: ' + r.tamper); assert(r.tamper2.includes('approval_hash_mismatch') && !r.tamper2.includes('hash_mismatch'), 'consistent re-hash detected via approvals: ' + r.tamper2);
    const db2 = env.uniq();
    await p1.evaluate(async (db) => { await window.proto.h.mk(db); await window.proto.h.doc(window.proto.h.repo(db), 'c1'); }, db2);
    await p2.evaluate((db) => window.proto.h.mk(db, { seed: false }), db2);
    const both = await Promise.all([p1, p2].map((p, i) => p.evaluate((a) => window.proto.h.repo(a[0]).approve({ docId: 'doc_c1', revNo: 1, opId: 'race' + a[1] }), [db2, i])));
    eq(both.filter((x) => x.ok).length, 1, 'exactly one of two concurrent approvals');
  });

  test('M1', [6, 12], '複数タブ: managedRevision の競合・古い epoch・遅延下書き保存の拒否・opId 結果確認・完全削除での下書き終了', async (env) => {
    const c = await env.ctx(); const db = env.uniq(); const p1 = await env.page(c), p2 = await env.page(c);
    await p1.evaluate(async (db) => { await window.proto.h.mk(db); await window.proto.h.doc(window.proto.h.repo(db), 'd1'); }, db);
    await p2.evaluate((db) => window.proto.h.mk(db, { seed: false }), db);
    const r = await p1.evaluate(async (db) => {
      const repo = window.proto.h.repo(db); return repo.putEntity('projects', { id: 'p1', name: 'P1-edited-in-tab1' });
    }, db);
    assert(r.ok, 'tab1 managed write');
    const stale = await p2.evaluate((db) => window.proto.h.repo(db).putEntity('projects', { id: 'p1', name: 'tab2-stale-overwrite' }), db);
    eq(stale.code, 'stale_managed_revision', 'stale tab2 managed write rejected');
    const d = await p2.evaluate(async (db) => {
      const repo = window.proto.h.repo(db); const o = {};
      o.save1 = (await repo.saveDraft({ sessionId: 's1', docId: 'doc_d1', baseRevNo: 1, title: 'draft', body: 'draft body' })).ok;
      o.opKnown = (await window.proto.h.doc(repo, 'lost').then(() => repo.opResult('lost')))?.result?.docId ?? null; // 応答を捨てた想定で opId から結果確認
      o.delNoApproval = await repo.deleteDocFull('doc_d1');
      o.late = await repo.saveDraft({ sessionId: 's1', docId: 'doc_d1', baseRevNo: 1, title: 'late autosave', body: 'late' });
      o.lateNew = await repo.saveDraft({ sessionId: 's1', docId: null, title: 't', body: 'b' });
      o.drafts = (await window.proto.store.run(repo.db, ['drafts'], async (tx) => window.proto.store.req(tx.objectStore('drafts').getAll()), { mode: 'readonly' })).value.length;
      o.problems = await repo.verifyAll(); return o;
    }, db);
    assert(d.save1, 'draft saved'); eq(d.opKnown, 'doc_lost', 'opResult after commit'); assert(d.delNoApproval.ok, 'delete w/o approvals');
    eq(d.late.code, 'session_ended', 'late autosave after delete'); eq(d.lateNew.code, 'session_ended', 'late autosave (no docId) after delete'); eq(d.drafts, 0, 'no draft resurrected'); eq(d.problems, [], 'integrity after tombstone');
    // 承認済み文書は force なしで削除拒否
    const g = await p1.evaluate(async (db) => { const repo = window.proto.h.repo(db); await repo.load(); await window.proto.h.doc(repo, 'ap'); await repo.approve({ docId: 'doc_ap', revNo: 1, opId: 'apx' }); return [(await repo.deleteDocFull('doc_ap')).code, (await repo.verifyAll()).length]; }, db);
    eq(g, ['has_approvals', 0], 'approved doc not deleted by default');
    const ep = await p1.evaluate(async (db) => { const repo = window.proto.h.repo(db); const { store } = window.proto; await store.run(repo.db, ['meta'], async (tx) => { const st = await store.req(tx.objectStore('meta').get('state')); st.epoch += 1; await store.req(tx.objectStore('meta').put(st)); }); return (await repo.putEntity('agents', { id: 'a9', name: 'x' })).code; }, db);
    eq(ep, 'stale_epoch', 'old epoch rejected');
  });

  const fill = (page, db) => page.evaluate(async (db) => {
    const { h } = window.proto; await h.mk(db); const repo = h.repo(db);
    const a = await h.doc(repo, 'b1', { body: 'あ\r\nい' }); await h.doc(repo, 'b2', { links: [{ kind: 'responds_to', targetDocId: a.value.docId, targetRevNo: 1 }] });
    await repo.approve({ docId: a.value.docId, revNo: 1, opId: 'bap' }); await repo.reviseDoc({ docId: a.value.docId, expectedLatestRevNo: 1, title: 't2', body: 'v2', opId: 'brv' });
    await h.doc(repo, 'b3'); await repo.deleteDocFull('doc_b3'); await repo.saveDraft({ sessionId: 'sd', docId: 'doc_b1', baseRevNo: 2, title: 'd', body: 'd' });
    return true;
  }, db);

  test('B1', [8], 'バックアップ: 往復（別コンテキストへ復元）・墓標/承認/採番/下書きの保持・異常入力15種を、種別ごとに期待する拒否コードで検証', async (env) => {
    const db = env.uniq(); const p1 = await env.page(await env.ctx()); await fill(p1, db);
    const ex = await p1.evaluate((db) => window.proto.backup.exportBackup(window.proto.h.repo(db).db), db); assert(ex.ok, 'export');
    const p2 = await env.page(await env.ctx()); const nb = env.uniq();
    const r = await p2.evaluate(async ({ text, nb }) => {
      const { backup, store } = window.proto; const o = {};
      const bad = {}; const lines = text.split('\n');
      bad.truncated = text.slice(0, text.length - 40); bad.noFinalLf = text.slice(0, -1);
      const flip = lines.slice(); flip[2] = flip[2].replace('"', '“'); bad.digest = flip.join('\n');
      const dup = lines.slice(); dup.splice(2, 0, dup[2]); bad.dupRecord = dup.join('\n');
      bad.unknownVersion = text.replace('"formatVersion":3', '"formatVersion":9');
      bad.afterFooter = text + '{"type":"rec"}\n'; bad.empty = ''; bad.notBackup = '{"projects":[]}\n';
      const ndup = lines.slice(); ndup[0] = ndup[0].replace('"changeSeq"', '"changeSeq":1,"changeSeq"'); bad.dupKey = ndup.join('\n');
      bad.digestOnly = text.replace('"name":"P1"', '"name":"P2"'); // JSON は有効なまま内容だけ変える → ダイジェスト不一致
      { // 重複主キーをダイジェストと件数を整合させて作る（検査が個別に効くことの確認）
        const L = lines.slice(0, -2); const ri = L.findIndex((l) => l.includes('"store":"projects"')); L.splice(ri, 0, L[ri]);
        const body = L.join('\n') + '\n'; const h = JSON.parse(L[0]); h.counts.projects++; L[0] = JSON.stringify(h);
        const b2 = L.join('\n') + '\n'; const f = JSON.parse(lines.at(-2)); f.counts.projects++; f.sha256 = await window.proto.canon.sha256Hex(b2); void body; bad.dupKeyConsistent = b2 + JSON.stringify(f) + '\n';
      }
      const redig = async (L, mutFooter = (f) => f) => { const b = L.join('\n') + '\n'; const f = mutFooter(JSON.parse(lines.at(-2))); f.sha256 = await window.proto.canon.sha256Hex(b); return b + JSON.stringify(f) + '\n'; };
      const bodyLines = lines.slice(0, -2);
      { const L = bodyLines.slice(); const h = JSON.parse(L[0]); h.counts.projects += 1; L[0] = JSON.stringify(h); bad.countMismatch = await redig(L); }
      { const L = bodyLines.slice(); const h = JSON.parse(L[0]); h.stores = h.stores.filter((s) => s !== 'approvals'); L[0] = JSON.stringify(h); bad.missingStore = await redig(L); }
      { const L = bodyLines.slice(); const h = JSON.parse(L[0]); h.changeSeq = -1; L[0] = JSON.stringify(h); bad.badSeq = await redig(L); }
      { const L = bodyLines.slice(); const i = L.findIndex((l) => l.includes('"store":"approvals"')); const rec = JSON.parse(L[i]); rec.value.id += '_dup'; L.splice(i + 1, 0, JSON.stringify(rec)); const h = JSON.parse(L[0]); h.counts.approvals += 1; L[0] = JSON.stringify(h); bad.invalidApprovalStream = await redig(L, (f) => { f.counts.approvals += 1; return f; }); }
      o.bad = {}; for (const [k, v] of Object.entries(bad)) { const x = await backup.validateBackup(v); o.bad[k] = x.ok ? 'ACCEPTED' : x.code; }
      o.fresh = await backup.restoreIntoFresh(nb, text);
      const db = await store.openDb(nb, { create: false }); const repo = new store.Repo(db); const st = await repo.load();
      o.problems = await repo.verifyAll(); o.st = st; o.again = (await backup.exportBackup(db)).text; db.close(); return o;
    }, { text: ex.text, nb });
    eq(r.bad, { truncated: 'truncated_or_no_final_lf', noFinalLf: 'truncated_or_no_final_lf', digest: 'bad_json', dupRecord: 'digest_mismatch', unknownVersion: 'unknown_version', afterFooter: 'no_complete_footer', empty: 'truncated_or_no_final_lf', notBackup: 'truncated', dupKey: 'bad_json', digestOnly: 'digest_mismatch', dupKeyConsistent: 'duplicate_primary_key', countMismatch: 'count_mismatch', missingStore: 'unknown_or_missing_store', badSeq: 'bad_seq', invalidApprovalStream: 'integrity' }, 'exact rejection code per case');
    assert(r.fresh.ok, JSON.stringify(r.fresh)); eq(r.problems, [], 'restored integrity');
    // 往復: 可搬レコード（ヘッダーの変更番号は復元で進むので比較対象外）が一致
    const body = (t) => t.split('\n').filter((l) => l.includes('"type":"rec"')).join('\n');
    eq(body(r.again) === body(ex.text), true, 'portable records identical after roundtrip');
    eq(r.bad.digestOnly, 'digest_mismatch', 'digest check'); eq(r.bad.dupKeyConsistent, 'duplicate_primary_key', 'dup key check'); eq(r.bad.unknownVersion, 'unknown_version', 'version check');
    return { rejected: r.bad };
  });

  test('B2', [6, 8, 12], '復元: リース・確認後の他タブ保存・古い epoch・期限切れ・旧所有者の解除・復元中の通常保存拒否', async (env) => {
    const c = await env.ctx(); const db = env.uniq(); const p1 = await env.page(c), p2 = await env.page(c); await fill(p1, db);
    await p2.evaluate((db) => window.proto.h.mk(db, { seed: false }), db);
    const src = await p1.evaluate((db) => window.proto.backup.exportBackup(window.proto.h.repo(db).db), db);
    const r = await p1.evaluate(async ({ db, text }) => {
      const { backup, h } = window.proto; const repo = h.repo(db); const o = {};
      let now = 10_000; repo.clock = () => now;
      const v = await backup.validateBackup(text); o.valid = v.ok;
      const confirmed = await (async () => { const s = await repo.state(); return { epoch: s.epoch, changeSeq: s.changeSeq, draftSeq: s.draftSeq }; })();
      const L1 = await backup.acquireRestoreLease(repo, 'tab1', { ttlMs: 1000 }); o.l1 = L1.ok;
      o.normalDuringRestore = (await repo.putEntity('projects', { id: 'p9', name: 'x' })).code;
      o.draftDuringRestore = (await repo.saveDraft({ sessionId: 'dr1', title: 'd', body: 'd' })).ok; // 下書きは復元中も保存可（変更番号 draftSeq で保護）
      o.second = (await backup.acquireRestoreLease(repo, 'tab1b')).code;
      now += 5000; // 期限切れ
      o.expiredApply = (await backup.applyRestore(repo, v, { token: L1.value.token, confirmed })).code;
      const L2 = await backup.acquireRestoreLease(repo, 'successor', { ttlMs: 60000 }); o.l2 = L2.ok;
      o.oldRelease = (await backup.releaseRestoreLease(repo, L1.value.token)).value.released; // 旧所有者の解除は後継を解除しない
      o.successorStillHolds = (await repo.state()).lease?.token === L2.value.token;
      o.changedSince = (await backup.applyRestore(repo, v, { token: L2.value.token, confirmed })).code; // 確認後に draft 保存済み（draftSeq 進行）
      return o;
    }, { db, text: src.text });
    eq(r.valid, true, 'valid'); eq(r.l1, true, 'lease1'); eq(r.normalDuringRestore, 'restore_in_progress', 'normal write blocked during restore');
    eq(r.draftDuringRestore, true, 'draft allowed'); eq(r.second, 'lease_held', 'second lease refused'); eq(r.expiredApply, 'lease_lost', 'expired lease cannot apply');
    eq(r.oldRelease, false, 'old owner release no-op'); eq(r.successorStillHolds, true, 'successor lease intact'); eq(r.changedSince, 'changed_since_confirmation', 'concurrent draft after confirmation aborts restore');
    const mg = await p2.evaluate(async (db) => { const { backup, h } = window.proto; const repo = h.repo(db); await repo.load(); const s0 = await repo.state(); const confirmed = { epoch: s0.epoch, changeSeq: s0.changeSeq, draftSeq: s0.draftSeq };
      const w = await repo.putEntity('agents', { id: 'a-after-confirm', name: 'x' }); // 確認の後に別タブが管理データを保存
      repo.clock = () => Date.now(); const L = await backup.acquireRestoreLease(repo, 'mg', { ttlMs: 5000 }); const v = await backup.validateBackup((await backup.exportBackup(repo.db)).text);
      const a = await backup.applyRestore(repo, v, { token: L.value.token, confirmed }); await backup.releaseRestoreLease(repo, L.value.token); return { w: w.ok, code: a.code }; }, db);
    eq(mg, { w: true, code: 'changed_since_confirmation' }, 'managed save after confirmation aborts restore');
    // 別タブの保存（確認後）→ abort / 正しい手順で成功し、古い epoch のタブは拒否される
    const ok = await p1.evaluate(async ({ db, text }) => {
      const { backup, h } = window.proto; const repo = h.repo(db); repo.clock = () => Date.now(); const o = {};
      await repo.load(); const v = await backup.validateBackup(text);
      const s0 = await repo.state(); const confirmed = { epoch: s0.epoch, changeSeq: s0.changeSeq, draftSeq: s0.draftSeq };
      const L = await backup.acquireRestoreLease(repo, 'fin', { ttlMs: 60000 }); if (!L.ok) { o.lease = L.code; return o; }
      o.apply = await backup.applyRestore(repo, v, { token: L.value.token, confirmed }); o.problems = await repo.verifyAll(); o.st = await repo.state(); return o;
    }, { db, text: src.text });
    assert(ok.apply?.ok, JSON.stringify(ok)); eq(ok.problems, [], 'integrity after restore'); eq(ok.st.restore, null, 'restore flag cleared'); eq(ok.st.lease, null, 'lease cleared');
    const stale = await p2.evaluate((db) => window.proto.h.repo(db).putEntity('agents', { id: 'zz', name: 'zz' }), db);
    eq(stale.code, 'stale_epoch', 'tab with pre-restore epoch is rejected');
  });

  test('R1', [8], 'Q-04: 破損 DB は残したまま、正常バックアップを新しい隔離領域へ復元（破損 DB の中身は不変）', async (env) => {
    const c = await env.ctx(); const bad = env.uniq(), good = env.uniq(), fresh = env.uniq(); const p = await env.page(c);
    await fill(p, good); const ex = await p.evaluate((db) => window.proto.backup.exportBackup(window.proto.h.repo(db).db), good);
    await fill(p, bad);
    const r = await p.evaluate(async ({ bad, fresh, text }) => {
      const { backup, store, h } = window.proto; const rb = h.repo(bad); const o = {};
      await store.run(rb.db, ['revisions'], async (tx) => { const x = await store.req(tx.objectStore('revisions').get(['doc_b1', 1])); x.body = 'CORRUPT'; await store.req(tx.objectStore('revisions').put(x)); });
      o.problemsBefore = (await rb.verifyAll()).map((q) => q.code); const rescue = (await backup.exportBackup(rb.db));
      o.normalFormRejectsCorrupt = (await backup.validateBackup(rescue.text)).code; // 破損 DB の出力は通常形式の検査に通らない（救出用出力の扱い）
      o.restore = await backup.restoreIntoFresh(fresh, text);
      o.badAfter = (await backup.exportBackup(rb.db)).text === rescue.text;
      const f = await store.openDb(fresh, { create: false }); const rf = new store.Repo(f); await rf.load(); o.freshProblems = await rf.verifyAll(); f.close();
      o.dbs = (await indexedDB.databases()).map((d) => d.name).filter((n) => [bad, fresh].includes(n)).sort(); return o;
    }, { bad, fresh, text: ex.text });
    assert(r.problemsBefore.includes('hash_mismatch'), 'corrupt DB detected'); eq(r.normalFormRejectsCorrupt, 'integrity', 'corrupt export rejected as normal backup');
    assert(r.restore.ok, JSON.stringify(r.restore)); eq(r.badAfter, true, 'corrupt DB untouched'); eq(r.freshProblems, [], 'fresh area healthy'); eq(r.dbs, [bad, fresh].sort(), 'both DBs exist side by side');
  });

  // ---- 実 v0.1.0 ビルド（dist。製品 src は 2A 以降無変更）を別ポートの別オリジンで使う。合成データのみ。
  const lsOf = (page) => page.evaluate(() => Object.fromEntries(Object.entries(localStorage)));
  async function viaMap(page, fn) { // Node 側の m2.mjs を、ページの localStorage の写しに適用して差分だけ書き戻す
    const before = await lsOf(page); const m = new Map(Object.entries(before));
    const ls = { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) };
    const res = fn(ls); const after = Object.fromEntries(m);
    await page.evaluate(({ before, after }) => { for (const k of Object.keys(before)) if (!(k in after)) localStorage.removeItem(k); for (const [k, v] of Object.entries(after)) if (before[k] !== v) localStorage.setItem(k, v); }, { before, after });
    return res;
  }
  const addProject = async (page, name) => { await page.getByRole('navigation').getByRole('link', { name: 'プロジェクト' }).click(); await page.getByRole('button', { name: 'プロジェクトを登録' }).click(); const d = page.getByRole('dialog'); await d.getByLabel('プロジェクト名').fill(name); await d.getByRole('button', { name: '保存' }).click(); };
  const projectNames = (raw) => { const j = JSON.parse(raw); return (j?.data?.projects ?? j?.projects ?? []).map((p) => p.name); }; // バックアップは data 配下、本体は直下

  test('V1', [1, 2, 13], '実 v0.1: M2 の印で通常保存が拒否され旧本体が不変。印は原値へ戻せる。対照（印なし）では保存できる', async (env) => {
    if (!env.hasV1) throw new Unverified('dist なし');
    const c = await env.ctx(); const page = await c.newPage(); await page.goto(env.V1 + '/'); await page.waitForLoadState('networkidle');
    await addProject(page, 'P-control'); await globalThis.__adcWait(page, 200);
    let ls = await lsOf(page); assert(projectNames(ls['adc:local:v1']).includes('P-control'), 'control: v0.1 saved without mark'); // 対照
    const stale = await c.newPage(); await stale.goto(env.V1 + '/'); await stale.waitForLoadState('networkidle'); // 印の「前」に読み込み済みの旧版タブ
    const prevOrig = (await lsOf(page))[PREV] ?? null; const placed = await viaMap(page, (l) => placeMark(l, 'mig-1')); eq(placed.ok, true, 'mark placed');
    const mainBefore = (await lsOf(page))['adc:local:v1'];
    await stale.getByRole('navigation').getByRole('link', { name: 'プロジェクト' }).click(); await stale.getByRole('button', { name: 'プロジェクトを登録' }).click();
    const d = stale.getByRole('dialog'); await d.getByLabel('プロジェクト名').fill('P-after-mark'); await d.getByRole('button', { name: '保存' }).click(); await globalThis.__adcWait(stale, 300);
    ls = await lsOf(page); eq(ls['adc:local:v1'], mainBefore, 'old main unchanged by pre-loaded old tab after mark'); assert(!projectNames(ls['adc:local:v1']).includes('P-after-mark'), 'no write'); assert(JSON.parse(ls[PREV]).schemaVersion === 3, 'mark intact');
    const fresh = await c.newPage(); await fresh.goto(env.V1 + '/'); await fresh.waitForLoadState('networkidle');
    // 発見: 印は :prev にあるため、起動時の読み込み（本体の版のみ参照）は通常モードで開く。保存時の検査（本体と :prev の両方）で初めて拒否される。
    const bannerRO = /新しいバージョン|読み取り専用/.test(await fresh.locator('body').innerText());
    await addProject(fresh, 'P-fresh-tab-after-mark'); await globalThis.__adcWait(fresh, 300);
    ls = await lsOf(page); eq(ls['adc:local:v1'], mainBefore, 'old main unchanged by a tab opened AFTER the mark'); assert(JSON.parse(ls[PREV]).schemaVersion === 3, 'mark intact after fresh-tab write attempt');
    const back = await viaMap(page, (l) => removeMark(l, 'mig-1')); eq(back.ok, true, 'mark removed'); ls = await lsOf(page); eq(ls[PREV] ?? null, prevOrig, 'original :prev (or its absence) restored exactly');
    return { uiReadOnlyAtLoadWithMark: bannerRO, note: '印は保存を拒否するが起動時 UI は読み取り専用にならない（旧版の画面は保存失敗の表示になる）。検査（newer_schema 確認）と書き込みの間に印が置かれる窓は、単一スレッド実行のため外部から差し込めず未検証（理論上は残る。印の書き換え経路 saveLocal の :prev 更新）' };
  });

  test('V2', [1, 13], '実 v0.1: 印がある状態で「復元」を最後（確認ボタン）まで実行しても旧本体が変わらない。印なしの対照では同じ手順で復元できる。「空で開始」は破損時のみ表示のため対象外', async (env) => {
    if (!env.hasV1) throw new Unverified('dist なし');
    const run1 = async (withMark) => {
      const c = await env.ctx(); const page = await c.newPage(); await page.goto(env.V1 + '/'); await page.waitForLoadState('networkidle');
      await addProject(page, 'P-keep'); await globalThis.__adcWait(page, 200);
      if (withMark) await viaMap(page, (l) => placeMark(l, 'mig-2'));
      const main0 = (await lsOf(page))['adc:local:v1']; await page.reload(); await page.waitForLoadState('networkidle');
      await page.getByRole('navigation').getByRole('link', { name: 'データ' }).click();
      const file = JSON.stringify({ app: 'ai-dev-control', exportedAt: new Date().toISOString(), data: { schemaVersion: 2, projects: [], agents: [], tasks: [], workSessions: [] } });
      await page.getByTestId('restore-input').setInputFiles({ name: 'b.json', mimeType: 'application/json', buffer: Buffer.from(file) });
      const btn = page.getByRole('button', { name: '復元する' }); await btn.waitFor({ timeout: 3000 }); await btn.click(); await globalThis.__adcWait(page, 500);
      const ls = await lsOf(page); return { main0, main1: ls['adc:local:v1'], names: projectNames(ls['adc:local:v1']), body: await page.locator('main').innerText() };
    };
    const ctl = await run1(false); assert(!ctl.names.includes('P-keep'), 'control (no mark): restore replaced data, so the flow does write: ' + JSON.stringify(ctl.names));
    const marked = await run1(true); eq(marked.main1, marked.main0, 'old main unchanged by a completed restore attempt while marked');
    return { controlRestoreWrote: true, markedRestoreRefusedMessage: /拒否|上書き/.test(marked.body), note: '「空で開始」は本体が破損（corrupt）のときだけ表示されるため、通常状態の試験の対象外。破損状態＋印の組合せは未実施' };
  });

  test('V3', [1], 'Q-01: 古いタブ由来の JSON は「ファイルとして完全」でも最新ではない（実 v0.1 の別タブで追加後、古いタブから書き出し）', async (env) => {
    if (!env.hasV1) throw new Unverified('dist なし');
    const c = await env.ctx(); const old = await c.newPage(); await old.goto(env.V1 + '/'); await old.waitForLoadState('networkidle');
    await addProject(old, 'P-old'); await globalThis.__adcWait(old, 200);
    const other = await c.newPage(); await other.goto(env.V1 + '/'); await other.waitForLoadState('networkidle'); await addProject(other, 'P-newer-in-other-tab'); await globalThis.__adcWait(other, 300);
    const live = projectNames((await lsOf(other))['adc:local:v1']); assert(live.includes('P-newer-in-other-tab'), 'other tab saved');
    await old.getByRole('navigation').getByRole('link', { name: 'データ' }).click().catch(() => {}); await globalThis.__adcWait(old, 300);
    const btn = old.getByRole('button', { name: 'JSONをダウンロード' }); const present = await btn.count();
    let exported = null; let note = '';
    if (present && await btn.isEnabled()) { const [dl] = await Promise.all([old.waitForEvent('download', { timeout: 3000 }).catch(() => null), btn.click()]); if (dl) exported = fs.readFileSync(await dl.path(), 'utf8'); }
    else note = 'export button absent/disabled in stale mode';
    const mode = await old.locator('body').innerText(); const stale = /他のタブ|古い|更新されました|再読み込み/.test(mode);
    assert(exported, 'stale tab export was not produced: ' + note);
    if (exported) { const names = projectNames(exported); assert(!names.includes('P-newer-in-other-tab') && names.includes('P-old'), 'stale export lacks the newer change: ' + JSON.stringify(names)); return { exportedNames: names, liveNames: live, exportMissingNewer: !names.includes('P-newer-in-other-tab'), staleBannerShown: stale, note: 'ファイル整合性とソースの最新性は別（Q-01）。exportMissingNewer が true なら古いタブから出た JSON は最新でない' }; }
    return { liveNames: live, staleBannerShown: stale, note: note || 'download not produced' };
  });

  async function v01Export(env, c, mutate) { // 実 v0.1 の画面で合成データを作り、画面の「JSONをダウンロード」で書き出す
    const page = await c.newPage(); await page.goto(env.V1 + '/'); await page.waitForLoadState('networkidle');
    await mutate(page); await globalThis.__adcWait(page, 250);
    await page.getByRole('navigation').getByRole('link', { name: 'データ' }).click().catch(() => {});
    const [dl] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'JSONをダウンロード' }).click()]);
    return { page, text: fs.readFileSync(await dl.path(), 'utf8') };
  }
  const addAgent = async (page, name) => { await page.getByRole('navigation').getByRole('link', { name: '担当者' }).click(); await page.getByLabel('名前').fill(name); await page.getByRole('button', { name: '追加', exact: true }).click(); await globalThis.__adcWait(page, 150); };

  test('G1', [3, 5], '移行: 実 v0.1 の JSON を別オリジンへ取り込み。重複取り込み冪等・中断2種で痕跡なし・別スナップショットは差分付きで停止', async (env) => {
    if (!env.hasV1) throw new Unverified('dist なし');
    const c = await env.ctx();
    const e1 = await v01Export(env, c, async (pg) => { await addProject(pg, 'P1'); await addAgent(pg, 'Agent1'); });
    const dest = await env.page(await env.ctx(), env.B); const db = env.uniq(); // 取り込み先は別オリジン（localhost:4802）。旧データのオリジンとは localStorage も IndexedDB も共有しない
    await dest.evaluate((db) => window.proto.h.mk(db, { seed: false }), db);
    const R = await dest.evaluate(async ({ db, t1 }) => {
      const { migrate, store, legacy } = window.proto; const repo = window.proto.h.repo(db); const o = {};
      const count = async () => (await store.run(repo.db, ['projects', 'agents'], async (tx) => (await store.req(tx.objectStore('projects').getAll())).length + (await store.req(tx.objectStore('agents').getAll())).length, { mode: 'readonly' })).value;
      o.fail1 = (await migrate.importV01(repo, t1, { hooks: { failAt: 'before_put' }, legacy })).code; o.c1 = await count();
      o.fail2 = (await migrate.importV01(repo, t1, { hooks: { failAt: 'after_puts' }, legacy })).code; o.c2 = await count(); o.stateAfterFail = (await repo.state()).migration;
      o.ok = await migrate.importV01(repo, t1, { legacy }); o.dup = await migrate.importV01(repo, t1, { legacy }); o.c3 = await count();
      o.badJson = (await migrate.importV01(repo, '{"app":"x"}')).code; o.dupKey = await migrate.importV01(repo, '{"app":"ai-dev-control","app":"y","data":{}}').catch((e) => 'threw:' + e.message.slice(0, 30));
      return o;
    }, { db, t1: e1.text });
    eq([R.badJson, R.dupKey?.code], ['not_v01_backup', 'bad_json'], 'invalid / duplicate-key v0.1 files rejected'); eq([R.fail1, R.fail2], ['injected_before_put', 'injected_after_puts'], 'injected aborts'); eq([R.c1, R.c2], [0, 0], 'no trace after interrupted import'); eq(R.stateAfterFail, null, 'no migration record after interrupted import');
    assert(R.ok.ok && R.ok.value.status === 'imported', JSON.stringify(R.ok)); eq(R.dup.value.status, 'already_imported', 'duplicate import idempotent'); eq(R.c3, 2, 'counts (1 project + 1 agent) once');
    // 旧側で変更が続いた後の再書き出し → 前回との差分を示して停止（黙って上書き・統合しない）
    const e2 = await v01Export(env, c, async (pg) => { await addProject(pg, 'P2-added-in-old'); });
    const R2 = await dest.evaluate(({ db, t2 }) => window.proto.migrate.importV01(window.proto.h.repo(db), t2, { legacy: window.proto.legacy }), { db, t2: e2.text });
    eq(R2.value.status, 'needs_remigration', 'new snapshot stops'); eq(R2.value.diff.projects.added.length, 1, 'diff shows 1 added project'); assert(R2.value.previous.snapshotId !== R2.value.incoming.snapshotId, 'snapshot ids differ');
    return { importedCounts: R.ok.value.counts, diff: R2.value.diff.projects, note: '再移行の三者比較による自動統合は別機能（merge3 は Node の純粋試験のみ。ブラウザ・実データ経由の結合試験は未実施）' };
  });

  test('G2', [4], 'R-b: 互換ファイルを生成し、実 v0.1 の画面の復元で受理される（生成と検証のみ。使用中の旧版データには適用しない）', async (env) => {
    if (!env.hasV1) throw new Unverified('dist なし');
    const c = await env.ctx(); const e1 = await v01Export(env, c, async (pg) => { await addProject(pg, 'PX'); await addAgent(pg, 'AX'); });
    const dest = await env.page(await env.ctx(), env.B); const db = env.uniq(); await dest.evaluate((db) => window.proto.h.mk(db, { seed: false }), db);
    const out = await dest.evaluate(async ({ db, t }) => { const { migrate, h } = window.proto; const repo = h.repo(db); await migrate.importV01(repo, t); await h.doc(repo, 'x', {}).catch(() => {}); return migrate.buildCompatFile(repo); }, { db, t: e1.text });
    // 検証用の別コンテキスト（空の v0.1 領域）。ここは使用中の旧データではなく、検証のために新規に作った合成領域
    const vc = await env.ctx(); const vp = await vc.newPage(); await vp.goto(env.V1 + '/'); await vp.waitForLoadState('networkidle');
    await vp.getByRole('navigation').getByRole('link', { name: 'データ' }).click().catch(() => {});
    vp.on('dialog', (d) => d.accept());
    await vp.getByTestId('restore-input').setInputFiles({ name: 'compat.json', mimeType: 'application/json', buffer: Buffer.from(out) }); await globalThis.__adcWait(vp, 300);
    const err = await vp.locator('main').innerText(); const confirmBtn = vp.getByRole('button', { name: '復元する' });
    assert(await confirmBtn.count(), 'v0.1 showed a confirm screen (else rejected): ' + err.slice(0, 200)); await confirmBtn.click(); await globalThis.__adcWait(vp, 400);
    const ls = await lsOf(vp); const names = projectNames(ls['adc:local:v1'] ?? '{}');
    assert(names.includes('PX'), 'v0.1 accepted the compat file; projects=' + JSON.stringify(names));
    const parsedAgents = JSON.parse(ls['adc:local:v1']).agents.map((a) => a.name); assert(parsedAgents.includes('AX'), 'agent restored');
    return { note: 'R-b の「生成と検証」のみ。旧版の使用中データへの実適用、復帰の凍結・退避・解除手順の結合試験は未実施', restoredProjects: names };
  });

  const ready = async (page, url) => { await page.goto(url); await page.waitForFunction(() => window.proto?.ready); };

  test('C1', [7], '容量: 複数の制限（12/24/48MiB の tmpfs 上の一時プロファイル）と無制限の対照群で、失敗種別（QuotaExceededError か否か）を記録。失敗後も全ストア整合・入力保持', async (env) => {
    const results = []; for (const mb of [12, 24, 48]) results.push({ limitMiB: mb, ...(await oneLimit(env, mb)) });
    const ctl = await env.page(await env.ctx()); const cd = env.uniq();
    const control = await ctl.evaluate(async (db) => { const { h } = window.proto; await h.mk(db); let ok = 0; for (let i = 0; i < 20; i++) if ((await h.doc(h.repo(db), 'c' + i, { body: 'y'.repeat(1_000_000) + i })).ok) ok++; return ok; }, cd);
    eq(control, 20, 'control (no limit): 20 MB all written');
    const unver = results.filter((r) => r.unverified); if (unver.length) throw new Unverified(`${unver.length}/${results.length} 条件で制限を適用できなかった: ${unver[0].unverified}`);
    for (const r of results) if (!r.unverified) { eq(r.problems, 0, `integrity @${r.limitMiB}MiB`); eq(r.failedOpRecorded, false, 'failed op has no opResult'); }
    return { control: { written: control }, limits: results, note: '失敗種別はそのまま記録（QuotaExceededError と他の例外を同一視しない）。電源断・OS 強制終了は未検証' };
  });
  async function oneLimit(env, mb) {
    const dir = `/tmp/adc-q-${process.pid}`; fs.mkdirSync(dir, { recursive: true });
    try { execSync(`mount -t tmpfs -o size=${mb}m tmpfs ${dir}`, { stdio: 'pipe' }); } catch (e) { return { unverified: 'tmpfs をマウントできず、容量制限を適用できなかった: ' + String(e.message).slice(0, 80) }; }
    let ctx;
    try {
      ctx = await env.chromium.launchPersistentContext(dir + '/profile', { executablePath: env.exe, args: ['--no-sandbox'] });
      const page = await ctx.newPage(); await ready(page, env.pageUrl(env.A)); const db = env.uniq();
      const r = await page.evaluate(async (db) => {
        const { h, store } = window.proto; await h.mk(db); const repo = h.repo(db); const rnd = (n) => { const parts = []; const a = new Uint8Array(65536); for (let i = 0; i < n; i += 65536) { crypto.getRandomValues(a); let s = ''; for (let j = 0; j < a.length; j++) s += String.fromCharCode(33 + (a[j] % 90)); parts.push(s); } return parts.join('').slice(0, n); }; // 圧縮しにくい乱数文字列
        const o = { okCount: 0, failure: null, kept: null }; const before = await store.run(repo.db, ['meta'], async (tx) => store.req(tx.objectStore('meta').get('state')), { mode: 'readonly' });
        void before;
        for (let i = 0; i < 120; i++) {
          const body = rnd(1_000_000); let x;
          try { x = await h.doc(repo, 'q' + i, { body }); } catch (e) { o.failure = { thrown: e.name }; o.kept = body.length; break; }
          if (!x.ok) { o.failure = { code: x.code, errName: x.error?.name ?? null, message: String(x.error?.message ?? '').slice(0, 120) }; o.kept = body.length; o.failedOp = 'q' + i; break; }
          o.okCount++;
        }
        o.estimate = await navigator.storage?.estimate?.().catch(() => null);
        o.problems = (await repo.verifyAll()).length; o.failedOpRecorded = o.failedOp ? !!(await repo.opResult(o.failedOp)) : null; o.lastOk = o.okCount ? !!(await repo.opResult('q' + (o.okCount - 1))) : null;
        return o;
      }, db);
      if (!r.failure) return { unverified: `120MB を書いても失敗せず、制限の適用を確認できなかった（okCount=${r.okCount}）` };
      const name = r.failure.errName ?? r.failure.thrown ?? r.failure.code;
      return { observedFailure: r.failure, isQuotaExceededError: name === 'QuotaExceededError', committedBeforeFailure: r.okCount, problems: r.problems, failedOpRecorded: r.failedOpRecorded, estimate: r.estimate };
    } finally { await ctx?.close().catch(() => {}); try { execSync(`umount ${dir}`); } catch { /* ignore */ } fs.rmSync(dir, { recursive: true, force: true }); }
  }

  test('L1', [10], 'メモリ: 上限超過の取り込み拒否（書き込み前）と、V8 ヒープ上限 64MiB で予算超過の書き出しが制御された形で中止される', async (env) => {
    // (a) 上限超過は検証段階で拒否され DB は不変
    const page = await env.page(await env.ctx()); const db = env.uniq(); await fill(page, db);
    const a = await page.evaluate(async (db) => {
      const { backup, h } = window.proto; const ex = await backup.exportBackup(h.repo(db).db);
      const r1 = await backup.validateBackup(ex.text, { ...backup.LIMITS, maxLines: 5 }); const r2 = await backup.validateBackup(ex.text, { ...backup.LIMITS, maxLine: 50 }); const r3 = await backup.validateBackup(ex.text, { ...backup.LIMITS, maxBytes: 100 });
      return [r1.code, r2.code, r3.code];
    }, db);
    eq(a, ['too_many_lines', 'line_too_large', 'too_large'], 'limits enforced before any parse/write');
    // (b) 低メモリ
    const c = await env.chromium.launch({ executablePath: env.exe, args: ['--no-sandbox', '--js-flags=--max-old-space-size=64'] });
    try {
      const ctx = await c.newContext(); const p = await ctx.newPage(); let crashed = false; p.on('crash', () => { crashed = true; }); await ready(p, env.pageUrl(env.A)); const big = env.uniq();
      const seeded = await p.evaluate(async (db) => { const { h } = window.proto; await h.mk(db); const repo = h.repo(db); let n = 0; for (let i = 0; i < 60; i++) { const body = 'q'.repeat(1_500_000) + i; const x = await h.doc(repo, 'm' + i, { body }); if (x.ok) n++; } return n; }, big).catch((e) => ({ err: String(e.message).slice(0, 80) }));
      if (typeof seeded !== 'number') return { stage: 'seeding', outcome: seeded, crashed, note: '合成データの作成中に低メモリ環境で失敗。書き出し・復元の低メモリ試験は未検証' };
      // 予算（48MiB）超過は読み込み前に制御された形で中止される。予算内の小さな DB は同じヒープ上限でも書き出せる。
      const out = await p.evaluate(async (db) => { const { backup, h } = window.proto; try { const ex = await backup.exportBackup(h.repo(db).db, { budgetBytes: 48 * 1024 * 1024 }); return { ok: ex.ok, code: ex.code ?? null }; } catch (e) { return { thrown: e.name }; } }, big).catch((e) => ({ pageError: String(e.message).slice(0, 80) }));
      const small = env.uniq(); const sm = await p.evaluate(async (db) => { const { h, backup } = window.proto; await h.mk(db); await h.doc(h.repo(db), 's1'); const e = await backup.exportBackup(h.repo(db).db, { budgetBytes: 48 * 1024 * 1024 }); return { ok: e.ok, bytes: e.text?.length }; }, small).catch((e) => ({ pageError: String(e.message).slice(0, 80) }));
      const intact = await p.evaluate(async (db) => { const { h, store } = window.proto; await h.mk(db, { seed: false }); const st = await h.repo(db).state(); const n = (await store.run(h.repo(db).db, ['documents'], async (tx) => store.req(tx.objectStore('documents').count()), { mode: 'readonly' })).value; return { changeSeq: st.changeSeq, docs: n }; }, big).catch((e) => ({ pageError: String(e.message).slice(0, 80) }));
      const detail = { seededDocs: seeded, dataMiB: Math.round(seeded * 1.5), heapLimitMiB: 64, overBudgetExport: out, withinBudgetExport: sm, sourceIntact: intact, pageCrashed: crashed };
      assert(!crashed, '低メモリでタブがクラッシュした（制御された中止ではない）: ' + JSON.stringify(detail));
      eq(out.code, 'over_budget', 'over-budget export stops in controlled way'); assert(sm.ok, 'small export within heap limit: ' + JSON.stringify(sm)); eq(intact.docs, seeded, 'source untouched');
      return { ...detail, unverifiedParts: '分割読み取り中の食い違い検出・展開/解析中の取り消し・復元（書き込み）側のメモリ予算は未実装・未試験。ブラウザ全体のピークメモリは未採取（ヒープ上限のみ制御）' };
    } finally { await c.close(); }
  });

  test('W1', [12], 'API 利用可否: Web Locks・BroadcastChannel・storage.persist/estimate・crypto.subtle・isWellFormed を記録（正しさは state 検査で担保し、これらに依存しない）', async (env) => {
    const page = await env.page(await env.ctx());
    const r = await page.evaluate(async () => ({ locks: !!navigator.locks, bc: typeof BroadcastChannel === 'function', persist: !!navigator.storage?.persist, persisted: await navigator.storage?.persisted?.().catch(() => null), estimate: !!navigator.storage?.estimate, subtle: !!crypto.subtle, isWellFormed: typeof ''.isWellFormed === 'function', secure: isSecureContext }));
    assert(r.subtle, 'crypto.subtle required'); return r;
  });

  test('F2', [2], 'M2: 設置・解除の各境界で処理が中断（例外）しても、原値が保全され再実行で収束する（Node・疑似 localStorage。実ブラウザではなく手順の論理検証）', async () => {
    const mk = (init, failOn) => { const m = new Map(Object.entries(init)); let n = 0; const ls = { m, getItem: (k) => (m.has(k) ? m.get(k) : null), setItem(k, v) { n++; if (failOn === n) throw new Error('crash@' + n); m.set(k, String(v)); }, removeItem(k) { m.delete(k); } }; return ls; };
    const orig = JSON.stringify({ schemaVersion: 2, projects: [], revision: 3 });
    for (const prev of [null, orig]) for (const failOn of [1, 2]) {
      const ls = mk(prev === null ? {} : { [PREV]: prev }, failOn); try { placeMark(ls, 'm1'); throw new Error('no crash'); } catch (e) { assert(String(e.message).startsWith('crash@'), 'expected injected crash'); }
      // 中断後の :prev は原値のまま、または自分の印。どちらでも再実行で冪等に収束
      const cur = ls.getItem(PREV); assert(cur === prev || JSON.parse(cur).schemaVersion === 3, 'prev either original or our mark');
      ls.setItem = (k, v) => ls.m.set(k, String(v)); const again = placeMark(ls, 'm1'); assert(again.ok, JSON.stringify(again));
      const back = removeMark(ls, 'm1'); assert(back.ok, JSON.stringify(back)); eq(ls.getItem(PREV), prev, `restored exactly (prev=${prev === null ? 'none' : 'orig'}, failOn=${failOn})`);
    }
    const foreign = mk({ [PREV]: JSON.stringify({ schemaVersion: 3, adcGate: { kind: 'v2-migration', migrationId: 'other' } }) }); eq(placeMark(foreign, 'm1').code, 'foreign_mark', 'foreign mark stops');
    const newer = mk({ [PREV]: JSON.stringify({ schemaVersion: 9 }) }); eq(placeMark(newer, 'm1').code, 'unknown_newer_prev', 'unknown newer prev stops');
    return { note: 'ブラウザ強制終了を伴う実機の中断は未実施。ここでは例外による中断のみ' };
  });

  test('B3', [8], 'バックアップの規模: 小・中(UTF-8 換算 約15MB)・大(同 約60MB)の書き出し・検証・隔離領域への復元の成否と所要時間', async (env) => {
    const page = await env.page(await env.ctx()); const out = [];
    for (const [label, n, size] of [['small', 5, 1000], ['medium', 300, 50_000], ['large', 120, 500_000]]) {
      const db = env.uniq(); const r = await page.evaluate(async ({ db, n, size }) => {
        const { h, backup } = window.proto; await h.mk(db); const repo = h.repo(db); const t0 = performance.now();
        for (let i = 0; i < n; i++) { const x = await h.doc(repo, 'z' + i, { body: String(i).repeat(1) + 'あ'.repeat(size / 3 | 0) + i }); if (!x.ok) return { err: x.code }; if (i % 7 === 0) await repo.approve({ docId: x.value.docId, revNo: 1, opId: 'za' + i }); }
        const t1 = performance.now(); const ex = await backup.exportBackup(repo.db); const t2 = performance.now(); const v = await backup.validateBackup(ex.text); const t3 = performance.now();
        const fr = await backup.restoreIntoFresh(db + '_r', ex.text); const t4 = performance.now();
        return { docs: n, bytes: ex.text.length, valid: v.ok, restored: fr.ok, seedMs: Math.round(t1 - t0), exportMs: Math.round(t2 - t1), validateMs: Math.round(t3 - t2), restoreMs: Math.round(t4 - t3) };
      }, { db, n, size }); assert(r.valid && r.restored, label + ' ' + JSON.stringify(r)); out.push({ label, ...r });
    }
    return { sizes: out, note: 'bytes は文字列長（UTF-16 単位）。UTF-8 換算ではおよそ 3 倍（本文が日本語）。gzip・ストリーミングは未実装。旧 JSON・別環境の移行退避の取り込みは未実装（#8 全体は未検証）' };
  });

  test('A2', [9], '参照保護: 文書が参照するプロジェクト・タスク・担当者の削除と、存在しない参照を持つ管理データの保存は拒否され、整合性が保たれる', async (env) => {
    const page = await env.page(await env.ctx()); const db = env.uniq();
    const r = await page.evaluate(async (db) => { const { h } = window.proto; await h.mk(db); const repo = h.repo(db); await h.doc(repo, 'r1', { authorAgentId: 'a1' });
      const o = { project: (await repo.deleteEntity('projects', 'p1')).code, task: (await repo.deleteEntity('tasks', 't1')).code, agent: (await repo.deleteEntity('agents', 'a1')).code }; o.problems = (await repo.verifyAll()).length; return o; }, db);
    eq(r, { project: 'referenced_by_documents', task: 'referenced_by_documents', agent: 'referenced', problems: 0 }, 'delete refusals');
    const w = await page.evaluate(async (db) => { const repo = window.proto.h.repo(db); return [(await repo.putEntity('tasks', { id: 'tx', projectId: 'nope', title: 'x' })).code, (await repo.putEntity('workSessions', { id: 'ws', projectId: 'p1', agentId: 'ghost' })).code, (await repo.verifyAll()).length]; }, db);
    eq(w, ['project_missing', 'reference_missing', 0], 'dangling managed references rejected on write');
  });

  test('V4', [13], '実 v0.1: 控え（:prev）が壊れた JSON のとき、通常保存の挙動を記録（印なしの対照）', async (env) => {
    if (!env.hasV1) throw new Unverified('dist なし');
    const c = await env.ctx(); const page = await c.newPage(); await page.goto(env.V1 + '/'); await page.waitForLoadState('networkidle');
    await addProject(page, 'P-v4'); await globalThis.__adcWait(page, 150); await page.evaluate((k) => localStorage.setItem(k, '{broken'), PREV);
    await addProject(page, 'P-v4-second'); await globalThis.__adcWait(page, 300); const ls = await lsOf(page);
    return { mainHasSecond: projectNames(ls['adc:local:v1']).includes('P-v4-second'), prevAfter: String(ls[PREV]).slice(0, 40), note: '旧スキーマ（schemaVersion 1）の初回保存経路・検査前の印は未実施' };
  });

  test('B4', [8, 9], '復元: 古いバックアップの復元で文書番号を巻き戻さない（高水位統合）・U+FFFD を含む本文の往復・孤立した承認の検出', async (env) => {
    const page = await env.page(await env.ctx()); const db = env.uniq();
    const r = await page.evaluate(async (db) => {
      const { h, backup, store } = window.proto; await h.mk(db); const repo = h.repo(db); const o = {};
      await h.doc(repo, 'n1', { body: 'a�b' }); const old = await backup.exportBackup(repo.db); // U+FFFD は正当な利用者文字
      await h.doc(repo, 'n2'); await h.doc(repo, 'n3'); // バックアップ後に 2 件追加（docNo 2,3 を発行済み）
      o.ffRoundtrip = (await backup.validateBackup(old.text)).ok;
      const v = await backup.validateBackup(old.text); const s0 = await repo.state(); repo.clock = () => Date.now();
      const L = await backup.acquireRestoreLease(repo, 'x', { ttlMs: 60000 }); const ap = await backup.applyRestore(repo, v, { token: L.value.token, confirmed: { epoch: s0.epoch, changeSeq: s0.changeSeq, draftSeq: s0.draftSeq } }); o.applied = ap.ok;
      await repo.load(); const n4 = await h.doc(repo, 'n4'); o.docNoAfter = n4.value.docNo; // 3 まで発行済みなので 4 以上
      const orphan = await store.verifySnapshot({ approvals: [{ id: 'a', docId: 'nodoc', revNo: 1, kind: 'approve', contentHash: 'x', createdSeq: 1 }], documents: [], revisions: [] }); o.orphan = orphan.map((x) => x.code);
      return o;
    }, db);
    eq(r.ffRoundtrip, true, 'U+FFFD body accepted'); assert(r.applied, 'restore applied'); assert(r.docNoAfter >= 4, 'docNo not reused after restoring older backup: ' + r.docNoAfter); assert(r.orphan.includes('approval_orphan'), 'orphan approval detected: ' + r.orphan);
  });
}
