// ブラウザ上の試験（run.mjs から register される）。合成データのみ。
import fs from 'node:fs';
export function register({ test, assert, eq }) {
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
    await page.waitForTimeout(40); await page.close();
    const p2 = await env.page(c);
    const r = await p2.evaluate(async (db) => {
      const { h, store } = window.proto; await h.mk(db, { seed: false }); const repo = h.repo(db); const st = await repo.state();
      const g = async (n) => (await store.run(repo.db, [n], async (tx) => store.req(tx.objectStore(n).getAll()), { mode: 'readonly' })).value.length;
      return { problems: await repo.verifyAll(), docs: await g('documents'), revs: await g('revisions'), ops: await g('opResults'), events: await g('events'), st };
    }, db);
    eq(r.problems, [], 'integrity'); eq([r.revs, r.ops], [r.docs, r.docs], 'rev/op count == docs');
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
}
