// Phase 2B-0D: 保存基盤の不変条件に対する試験（docs/v0.2/storage-invariants.md の INV-01〜INV-10 に対応）。合成データのみ。
// 各試験は個別の反証条件だけでなく、同種の問題が別の入口から起きないこと（全入口）を確認する。
// 修正前（19eda1e）のコードに同じ試験を当てた結果は results/pre-fix/2b0d-before-fix.json に残す。
// 試験用の注入点（hooks）は通常の経路とは別に扱う。実ブラウザの操作（ページのクローズ）と、接続終了・例外注入による模擬は区別して記録する。
import { evaluateGate } from './gate.mjs';
export const SETUP = `
    window.__mkBackup = async (db) => { const { h, backup } = window.proto; await h.mk(db); const repo = h.repo(db);
      const a = await h.doc(repo, 'g1'); await h.doc(repo, 'g2', { links: [{ kind: 'responds_to', targetDocId: a.value.docId, targetRevNo: 1 }] });
      await repo.approve({ docId: a.value.docId, revNo: 1, opId: 'gap' }); return (await backup.exportBackup(repo.db)).text; };
    window.__snapAll = async (name) => { const { store } = window.proto; const d = await store.openDb(name, { create: false });
      const r = await store.run(d, store.ALL_STORES, async (tx) => { const o = {}; for (const n of store.ALL_STORES) o[n] = await store.req(tx.objectStore(n).getAll()); return o; }, { mode: 'readonly' }); d.close(); return r.value; };
    window.__lifecycle = async (name) => { const { store } = window.proto; const d = await store.openDb(name, { create: false });
      const r = await store.run(d, ['meta'], async (tx) => store.req(tx.objectStore('meta').get('state')), { mode: 'readonly' }); d.close(); return r.value; };
    window.__exists = async (name) => { const ph = (await window.proto.catalog.physicalOf(name)) ?? name; return (await indexedDB.databases()).some((d) => d.name === ph); }; /* 論理名が現在指す物理 DB の有無（DR-H01） */
    window.__physExists = async (ph) => (await indexedDB.databases()).some((d) => d.name === ph);
    window.__obs = async (name) => (await window.proto.backup.observeGeneration(name))?.physical ?? name; /* R-05: 回収対象は観測した世代（物理名）で固定する */
    window.__openRepo = async (name) => { const { store } = window.proto; const d = await store.openDb(name, { create: false }); const r = new store.Repo(d); await r.load(); return r; };
    window.__forge = async (text, fn) => {
      const lines = text.split('\\n'); lines.pop(); const header = JSON.parse(lines[0]); const recs = lines.slice(1, -1).map((l) => JSON.parse(l));
      fn({ header, recs }); const counts = {}; for (const s of header.stores) counts[s] = 0; for (const r of recs) counts[r.store]++; header.counts = counts;
      const body = JSON.stringify(header) + '\\n' + recs.map((r) => JSON.stringify(r) + '\\n').join('');
      return body + JSON.stringify({ type: 'footer', complete: true, counts, sha256: await window.proto.canon.sha256Hex(body) }) + '\\n'; };
    window.__metaDiff = (a, b, allowed = []) => { const keys = new Set([...Object.keys(a), ...Object.keys(b)]); return [...keys].filter((k) => JSON.stringify(a[k]) !== JSON.stringify(b[k]) && !allowed.includes(k)); };
    window.__sameAll = (a, b, allowedMeta = []) => { const bad = []; for (const s of Object.keys(a)) { if (s === 'meta') { const d = window.__metaDiff(a.meta[0], b.meta[0], allowedMeta); if (d.length) bad.push('meta:' + d.join(',')); } else if (JSON.stringify(a[s]) !== JSON.stringify(b[s])) bad.push(s); } return bad; };`;
export function register({ test, assert, eq }) {
  const prep = async (env) => { const c = await env.ctx(); const p = await env.page(c); await p.evaluate(SETUP + ';0'); return { c, p }; };

  // ===================== CR-H01: 隔離 DB の公開と削除権 =====================
  test('DH01a', [6], '2B-0D CR-H01: 作成途中の隔離 DB への一般書き込みは拒否され、作成者の失敗後の後始末でコミット済みデータが失われない', async (env) => {
    const { p } = await prep(env); const db = env.uniq(); const target = env.uniq() + '_iso';
    const r = await p.evaluate(async ({ db, target }) => {
      const { backup, store } = window.proto; const text = await window.__mkBackup(db); const o = {};
      const res = await backup.restoreIntoFresh(target, text, { hooks: {
        afterCreate: async () => { // 作成直後（公開前）に、別の呼び出しが一般の保存処理で同名 DB を開いて書く
          const d = await store.openDb(target, { create: false }); const repo = new store.Repo(d); await repo.load();
          o.writerPut = (await repo.putEntity('projects', { id: 'pw', name: 'writer' })).code ?? 'ok';
          o.writerDoc = (await repo.createDoc({ projectId: 'pw', docType: 'instruction', title: 't', body: 'b', opId: 'wr' })).code ?? 'ok'; d.close();
        },
        failAt: 'after_puts' } });
      o.creator = res.code; o.writerSurvived = await window.__exists(target) && (await window.__snapAll(target)).projects.some((x) => x.id === 'pw');
      o.leftover = await window.__exists(target);
      return o;
    }, { db, target });
    eq(r.writerPut, 'not_published', 'a general write into an unpublished isolated DB must be rejected: ' + JSON.stringify(r));
    eq(r.writerDoc, 'not_published', 'document creation too');
    eq([r.creator, r.leftover, r.writerSurvived], ['injected_after_puts', false, false], 'creator failure reclaims only its own unpublished area, and nothing that was committed is lost because nothing was accepted');
  });

  test('DH01b', [6], '2B-0D CR-H01/H02: 公開後は作成者でも削除できず（削除権の失効）、後継世代（復元後の epoch）も古い作成者に削除されない', async (env) => {
    const { p } = await prep(env); const db = env.uniq(); const target = env.uniq() + '_iso';
    const r = await p.evaluate(async ({ db, target }) => {
      const { backup } = window.proto; const text = await window.__mkBackup(db); const o = {};
      o.restore = (await backup.restoreIntoFresh(target, text)).ok; const st = await window.__lifecycle(target); o.lifecycle = st.lifecycle ?? null; const token = st.createdBy;
      const before = await window.__snapAll(target);
      o.ownerDelete = await backup.deleteOwned(target, token); o.survives = await window.__exists(target);
      o.rc = backup.reclaimOwned ? (await backup.reclaimOwned(target, token)).code : null;
      o.unchanged = window.__sameAll(before, await window.__snapAll(target)).length === 0;
      // 後継世代: 公開済み DB へ復元（epoch 進行）した後も、古い作成者は削除できない
      const repo = await window.__openRepo(target); const s0 = await repo.state(); const L = await backup.acquireRestoreLease(repo, 'o', { ttlMs: 60000 });
      o.apply = (await backup.applyRestore(repo, text, { token: L.value.token, confirmed: { epoch: s0.epoch, changeSeq: s0.changeSeq, draftSeq: s0.draftSeq } })).ok;
      o.epoch = (await window.__lifecycle(target)).epoch; o.ownerDelete2 = await backup.deleteOwned(target, token); o.survives2 = await window.__exists(target);
      o.problems = (await repo.verifyAll()).length; return o;
    }, { db, target });
    eq([r.restore, r.lifecycle], [true, 'ready'], 'published restore');
    eq([r.ownerDelete, r.survives, r.unchanged], [false, true, true], 'the old owner cannot delete a published DB (data intact): ' + JSON.stringify(r));
    eq([r.apply, r.epoch, r.ownerDelete2, r.survives2, r.problems], [true, 3, false, true, 0], 'successor generation is protected from the stale owner (the fresh restore starts a new generation after the backup records, FR-H02)');
  });

  test('DH01c', [6], '2B-0D CR-H01: 所有者が作成直後・検証途中・公開直前に終了した領域（模擬）は一般利用できず、期限後の回収で同名を再開できる。公開済みは回収されない', async (env) => {
    const { p } = await prep(env); const db = env.uniq(); const base = env.uniq();
    const r = await p.evaluate(async ({ db, base }) => {
      const { backup, store } = window.proto; const text = await window.__mkBackup(db); const out = {};
      for (const at of ['creating', 'verifying', 'pre_publish']) {
        const name = base + '_' + at; const o = {}; out[at] = o;
        o.crash = (await backup.restoreIntoFresh(name, text, { hooks: { crashAt: at } })).code;
        const st = await window.__lifecycle(name); o.lifecycle = st.lifecycle;
        const d = await store.openDb(name, { create: false }); const repo = new store.Repo(d); await repo.load();
        o.write = (await repo.putEntity('projects', { id: 'x', name: 'x' })).code; o.draft = (await repo.saveDraft({ sessionId: 's', title: 't', body: 'b' })).code; d.close();
        const dd = await store.openDb(name, { create: false }); o.export = (await backup.exportBackup(dd)).code; dd.close();
        o.sameName = (await backup.restoreIntoFresh(name, text)).code;
        o.early = (await backup.reclaimStale(name, { physical: await window.__obs(name), ttlMs: 60000, now: Date.now() })).code;
        o.reclaim = (await backup.reclaimStale(name, { physical: await window.__obs(name), ttlMs: 1000, now: Date.now() + 5000 })).status; o.gone = !(await window.__exists(name));
        o.retry = (await backup.restoreIntoFresh(name, text)).ok;
        o.lateOwner = await backup.deleteOwned(name, st.createdBy); // 旧所有者の遅れた後始末は、再作成・公開された新しい領域を消さない
        o.afterLate = await window.__exists(name);
        o.publishedReclaim = (await backup.reclaimStale(name, { physical: await window.__obs(name), ttlMs: 0, now: Date.now() + 99999 })).code; o.stillThere = await window.__exists(name);
      }
      return out;
    }, { db, base });
    const want = { creating: 'creating', verifying: 'verifying', pre_publish: 'verifying' };
    for (const [at, o] of Object.entries(r)) {
      eq([o.crash, o.lifecycle], ['simulated_owner_death', want[at]], at + ': state after owner death ' + JSON.stringify(o));
      eq([o.write, o.draft, o.export], ['not_published', 'not_published', 'not_published'], at + ': unpublished area is unusable (writes, drafts, export)');
      eq([o.sameName, o.early, o.reclaim, o.gone, o.retry], ['target_exists', 'not_expired', 'deleted', true, true], at + ': reclaim only after expiry, then the same name restarts');
      eq([o.lateOwner, o.afterLate, o.publishedReclaim, o.stillThere], [false, true, 'published', true], at + ': a stale owner cannot delete the republished area; published area is never reclaimed');
    }
  });

  test('DH01d', [6], '2B-0D CR-H01: 実ブラウザのタブ強制クローズ（作成直後）後に、別のページから見た隔離 DB は未公開のまま一般利用できず、回収できる（接続終了の模擬とは別の実操作）', async (env) => {
    const c = await env.ctx(); const p = await env.page(c); await p.evaluate(SETUP + ';0'); const db = env.uniq(); const target = env.uniq() + '_kill';
    const text = await p.evaluate((db) => window.__mkBackup(db), db);
    await p.evaluate(({ target, text }) => { window.proto.backup.restoreIntoFresh(target, text, { hooks: { afterCreate: async () => { window.__reached = true; await new Promise(() => {}); } } }); }, { target, text });
    await p.waitForFunction(() => window.__reached === true);
    await p.close({ runBeforeUnload: false }); // 実際のページ強制クローズ（プロセスの強制終了ではない）
    const p2 = await env.page(c); await p2.evaluate(SETUP + ';0');
    const r = await p2.evaluate(async (target) => {
      const { store, backup } = window.proto; const o = {}; o.exists = await window.__exists(target); o.lifecycle = (await window.__lifecycle(target)).lifecycle;
      const d = await store.openDb(target, { create: false }); const repo = new store.Repo(d); await repo.load(); o.write = (await repo.putEntity('projects', { id: 'x', name: 'x' })).code; d.close();
      o.reclaim = (await backup.reclaimStale(target, { physical: await window.__obs(target), ttlMs: 1000, now: Date.now() + 5000 })).status; o.gone = !(await window.__exists(target)); return o;
    }, target);
    eq([r.exists, r.lifecycle, r.write, r.reclaim, r.gone], [true, 'creating', 'not_published', 'deleted', true], 'after a real tab close: ' + JSON.stringify(r));
  });

  test('DH01e', [6], '2B-0D CR-H01: deleteDatabase が blocked のとき、削除成功として扱わず、論理的に隔離（reclaiming）されたまま一般書き込みが拒否される', async (env) => {
    const { p } = await prep(env); const db = env.uniq(); const name = env.uniq() + '_blk';
    const r = await p.evaluate(async ({ db, name }) => {
      const { backup, store } = window.proto; const text = await window.__mkBackup(db); const o = {};
      await backup.restoreIntoFresh(name, text, { hooks: { crashAt: 'verifying' } }); const token = (await window.__lifecycle(name)).createdBy;
      // versionchange を無視して接続を保持し続ける別接続（削除を blocked にする）
      const physName = await window.proto.catalog.physicalOf(name); /* 現在の世代の物理 DB を開いたままにする（論理名で開くと空の DB を作ってしまう） */
      const held = await new Promise((res, rej) => { const q = indexedDB.open(physName); q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error); });
      const rc = backup.reclaimOwned ? await backup.reclaimOwned(name, token) : { status: (await backup.deleteOwned(name, token)) ? 'deleted' : 'refused' };
      o.status = rc.status; o.ok = rc.ok ?? null; o.existsWhileBlocked = true;
      const repo = new store.Repo(held); await repo.load().catch(() => {}); repo.ctx ??= { epoch: 1, managedRevision: 0 };
      o.write = (await repo.putEntity('projects', { id: 'x', name: 'x' })).code;
      o.lifecycle = (await store.run(held, ['meta'], async (tx) => store.req(tx.objectStore('meta').get('state')), { mode: 'readonly' })).value.lifecycle;
      held.close();
      for (let i = 0; i < 60 && (await window.__physExists(physName)); i++) await new Promise((res) => setTimeout(res, 50)); // 条件待ち（接続を閉じた後の保留中の削除の完了）
      o.goneAfterClose = !(await window.__physExists(physName)); o.nameReleased = !(await window.__exists(name)); return o;
    }, { db, name });
    eq([r.status, r.ok], ['blocked', false], 'blocked must not be reported as deleted: ' + JSON.stringify(r));
    eq([r.write, r.lifecycle], ['not_published', 'reclaiming'], 'while blocked the area is logically quarantined for every connection');
    eq([r.goneAfterClose, r.nameReleased], [true, true], 'the pending deletion of the OLD physical DB completes once the other connection closes; the logical name was released at quarantine time (DR-H01)');
  });

  test('DH01f', [6], '2B-0D CR-H01: 同名の隔離領域を 5 処理が並行して作成しても成功は 1 件（複数回・遅延を変えて）。敗者は勝者に触れない', async (env) => {
    const { p } = await prep(env); const db = env.uniq(); const base = env.uniq();
    const r = await p.evaluate(async ({ db, base }) => {
      const { backup } = window.proto; const text = await window.__mkBackup(db); const out = [];
      for (let round = 0; round < 3; round++) {
        const name = base + '_' + round; const delays = [0, 5, 0, 15, 2];
        const rs = await Promise.all(delays.map(async (ms, i) => { if (ms) await new Promise((res) => setTimeout(res, ms)); return backup.restoreIntoFresh(name, text, round === 2 && i === 1 ? { hooks: { failAt: 'after_puts' } } : {}); }));
        const lc = await window.__lifecycle(name).catch(() => null);
        out.push({ codes: rs.map((x) => (x.ok ? 'ok' : x.code)), lifecycle: lc?.lifecycle ?? null, docs: lc ? (await window.__snapAll(name)).documents.length : null });
      }
      return out;
    }, { db, base });
    for (const x of r) {
      assert(x.codes.filter((c) => c === 'ok').length === 1, 'exactly one winner per round: ' + JSON.stringify(x));
      assert(x.codes.every((c) => c === 'ok' || c === 'target_exists'), 'losers only report target_exists (a loser never runs cleanup against the winner): ' + JSON.stringify(x));
      eq([x.lifecycle, x.docs], ['ready', 2], 'winner is published and intact');
    }
  });

  test('DH01g', [6], '2B-0D CR-H01: 公開直前に回収側が割り込んでも公開は成立せず、所有者は失敗として自分の領域を片付ける', async (env) => {
    const { p } = await prep(env); const db = env.uniq(); const name = env.uniq() + '_race';
    const r = await p.evaluate(async ({ db, name }) => {
      const { backup } = window.proto; const text = await window.__mkBackup(db); const o = {};
      o.owner = await backup.restoreIntoFresh(name, text, { hooks: { beforePublish: async () => { o.reclaimer = await backup.reclaimStale(name, { physical: await window.__obs(name), ttlMs: 0, now: Date.now() + 10 }); } } });
      for (let i = 0; i < 60 && (await window.__exists(name)); i++) await new Promise((res) => setTimeout(res, 50));
      o.gone = !(await window.__exists(name)); return o;
    }, { db, name });
    eq(r.owner.ok, false, 'the owner must not publish an area that was claimed for reclaim: ' + JSON.stringify(r));
    assert(['deleted', 'blocked'].includes(r.reclaimer.status), 'reclaimer outcome is deleted or blocked (the owner connection closes on versionchange): ' + JSON.stringify(r.reclaimer)); eq(r.gone, true, 'the area is removed in the end, never published');
  });

  // ===================== CR-H02: 復元入力と検証の一体化 =====================
  const MUTATIONS = {
    'プロジェクト削除': (d) => { d.projects = d.projects.filter((x) => x.id !== 'p1'); },
    'タスク所属変更': (d) => { d.tasks[0] = { ...d.tasks[0], projectId: 'pX' }; d.projects.push({ id: 'pX', name: 'X' }); },
    '文書本文改変': (d) => { d.revisions[0] = { ...d.revisions[0], body: 'tampered' }; },
    '承認ハッシュ改変': (d) => { d.approvals[0] = { ...d.approvals[0], contentHash: '0'.repeat(64) }; },
    'リンク先削除': (d) => { d.revisions = d.revisions.filter((r) => r.docId !== 'doc_g1'); d.documents = d.documents.filter((x) => x.id !== 'doc_g1'); },
  };
  test('DH02a', [9], '2B-0D CR-H02/INV-03: 検証済みの入力は検証後に変更できず（封印）、複製して改変した偽の検証結果はどの復元入口でも受理されない', async (env) => {
    const { p } = await prep(env); const db = env.uniq(); const base = env.uniq();
    const r = await p.evaluate(async ({ db, base, M }) => {
      const { backup } = window.proto; const text = await window.__mkBackup(db); const out = {}; let n = 0;
      for (const [label, src] of Object.entries(M)) {
        const mut = new Function('return ' + src)(); const o = out[label] = {};
        const target = base + '_t' + (n++); const repo = await window.__openRepo(db);
        const v = await backup.validateBackup(text); const before = JSON.stringify(v.data);
        o.frozen = Object.isFrozen(v) && Object.isFrozen(v.data) && Object.isFrozen(v.data.projects);
        try { mut(v.data); } catch { /* 凍結により例外または無視 */ }
        o.sameAfterTamper = JSON.stringify(v.data) === before; // 検証した入力そのものが書き込まれる（改変は反映されない）
        const forged = { ok: true, header: v.header, data: JSON.parse(before) }; mut(forged.data);
        o.forgedFresh = (await backup.restoreIntoFresh(target, forged)).code; o.freshExists = await window.__exists(target);
        const s0 = await repo.state(); const L = await backup.acquireRestoreLease(repo, 'o', { ttlMs: 60000 }); const snap0 = await window.__snapAll(db);
        o.forgedApply = (await backup.applyRestore(repo, forged, { token: L.value.token, confirmed: { epoch: s0.epoch, changeSeq: s0.changeSeq, draftSeq: s0.draftSeq } })).code;
        o.unchanged = window.__sameAll(snap0, await window.__snapAll(db)).length === 0;
        o.legit = (await backup.applyRestore(repo, v, { token: L.value.token, confirmed: { epoch: s0.epoch, changeSeq: s0.changeSeq, draftSeq: s0.draftSeq } })).ok; // 改変の試みの後でも、検証した入力どおりに復元される
        o.problems = (await repo.verifyAll()).length;
      }
      return out;
    }, { db, base, M: Object.fromEntries(Object.entries(MUTATIONS).map(([k, f]) => [k, f.toString()])) });
    for (const [label, o] of Object.entries(r)) {
      eq([o.frozen, o.sameAfterTamper], [true, true], label + ': validated input cannot be changed after validation: ' + JSON.stringify(o));
      eq([o.forgedFresh, o.freshExists, o.forgedApply, o.unchanged], ['unvalidated_input', false, 'unvalidated_input', true], label + ': forged result rejected by every entry, nothing created or changed');
      eq([o.legit, o.problems], [true, 0], label + ': the validated input is what gets written and stays consistent');
    }
  });

  const SEMANTIC = {
    'プロジェクト欠落': ({ recs }) => { const i = recs.findIndex((r) => r.store === 'projects' && r.value.id === 'p1'); recs.splice(i, 1); },
    'タスク所属の移動（文書が参照）': ({ recs }) => { recs.push({ type: 'rec', store: 'projects', value: { id: 'pX', name: 'X' } }); recs.find((r) => r.store === 'tasks').value.projectId = 'pX'; },
    '所属の食い違う WorkSession': ({ recs }) => { recs.push({ type: 'rec', store: 'projects', value: { id: 'pX', name: 'X' } }, { type: 'rec', store: 'workSessions', value: { id: 'w1', projectId: 'pX', taskId: 't1', agentId: 'a1' } }); },
    'リンク先の欠落': ({ recs }) => { const l = recs.find((r) => r.store === 'links'); l.value.targetRevNo = 99; },
    '承認の対象版が存在しない': ({ recs }) => { recs.find((r) => r.store === 'approvals').value.revNo = 7; },
  };
  test('DH02b', [9], '2B-0D CR-H02: ダイジェストを再計算しても意味上不正な入力は、すべての復元入口（検証・隔離領域・既存 DB・バイト列）でコミット前に拒否される', async (env) => {
    const { p } = await prep(env); const db = env.uniq(); const base = env.uniq();
    const r = await p.evaluate(async ({ db, base, S }) => {
      const { backup } = window.proto; const text = await window.__mkBackup(db); const out = {}; let n = 0; const enc = new TextEncoder();
      for (const [label, src] of Object.entries(S)) {
        const fn = new Function('return ' + src)();
        const bad = await window.__forge(text, fn); const o = out[label] = {}; const target = base + '_s' + (n++);
        const v = await backup.validateBackup(bad); o.validate = v.code; o.detail = (v.detail ?? []).map((x) => x.code).slice(0, 3);
        o.fresh = (await backup.restoreIntoFresh(target, bad)).code; o.freshBytes = (await backup.restoreIntoFresh(target, enc.encode(bad))).code; o.created = await window.__exists(target);
        const repo = await window.__openRepo(db); const s0 = await repo.state(); const L = await backup.acquireRestoreLease(repo, 'o', { ttlMs: 60000 }); const snap0 = await window.__snapAll(db);
        o.apply = (await backup.applyRestore(repo, bad, { token: L.value.token, confirmed: { epoch: s0.epoch, changeSeq: s0.changeSeq, draftSeq: s0.draftSeq } })).code;
        o.unchanged = window.__sameAll(snap0, await window.__snapAll(db)).length === 0; await backup.releaseRestoreLease(repo, L.value.token);
      }
      return out;
    }, { db, base, S: Object.fromEntries(Object.entries(SEMANTIC).map(([k, f]) => [k, f.toString()])) });
    for (const [label, o] of Object.entries(r)) eq([o.validate, o.fresh, o.freshBytes, o.created, o.apply, o.unchanged], ['integrity', 'integrity', 'integrity', false, 'integrity', true], label + ': ' + JSON.stringify(o));
  });

  test('DH02c', [10], '2B-0D CR-H02/INV-08: すべての復元入口で予算検査が有効（budgetBytes:1 の直接復元・文字列・バイト列・封印済み結果。既定の予算も適用）', async (env) => {
    const { p } = await prep(env); const db = env.uniq(); const base = env.uniq();
    const r = await p.evaluate(async ({ db, base }) => {
      const { backup } = window.proto; const text = await window.__mkBackup(db); const enc = new TextEncoder(); const o = {};
      const v = await backup.validateBackup(text); const repo = await window.__openRepo(db); const s0 = await repo.state();
      const conf = { epoch: s0.epoch, changeSeq: s0.changeSeq, draftSeq: s0.draftSeq }; const L = await backup.acquireRestoreLease(repo, 'o', { ttlMs: 60000 }); const snap0 = await window.__snapAll(db);
      o.applyDirect = (await backup.applyRestore(repo, v, { token: L.value.token, confirmed: conf, budgetBytes: 1 })).code;
      o.applyText = (await backup.applyRestore(repo, text, { token: L.value.token, confirmed: conf, budgetBytes: 1 })).code;
      o.applyBytes = (await backup.applyRestore(repo, enc.encode(text), { token: L.value.token, confirmed: conf, budgetBytes: 1 })).code;
      o.unchanged = window.__sameAll(snap0, await window.__snapAll(db)).length === 0;
      o.freshDirect = (await backup.restoreIntoFresh(base + '_a', v, { budgetBytes: 1 })).code; o.freshText = (await backup.restoreIntoFresh(base + '_b', text, { budgetBytes: 1 })).code; o.freshBytes = (await backup.restoreIntoFresh(base + '_c', enc.encode(text), { budgetBytes: 1 })).code;
      o.created = (await indexedDB.databases()).filter((d) => d.name.startsWith(base)).length;
      // 既定の予算（128MiB ÷ 6 ≈ 21.3MiB を超える入力）は、予算を指定しなくても拒否される
      const big = 'x'.repeat(23 * 1024 * 1024); o.defaultApply = (await backup.applyRestore(repo, big, { token: L.value.token, confirmed: conf })).code; o.defaultFresh = (await backup.restoreIntoFresh(base + '_d', big)).code;
      o.legitStillWorks = (await backup.applyRestore(repo, v, { token: L.value.token, confirmed: conf })).ok; return o;
    }, { db, base });
    eq([r.applyDirect, r.applyText, r.applyBytes, r.unchanged], ['over_budget', 'over_budget', 'over_budget', true], 'applyRestore: every input form is budget-checked and nothing changes: ' + JSON.stringify(r));
    eq([r.freshDirect, r.freshText, r.freshBytes, r.created], ['over_budget', 'over_budget', 'over_budget', 0], 'restoreIntoFresh: budget-checked before any area is created');
    eq([r.defaultApply, r.defaultFresh, r.legitStillWorks], ['over_budget', 'over_budget', true], 'the default budget applies when none is given, and a legitimate restore is not refused');
  });

  test('DH02d', [9, 10], '2B-0D CR-H02: 不正な schemaVersion・最大行超過・不正 UTF-8・期限切れリース・確認後の変更は、拒否後に既存 DB（変更番号を含む全ストアとメタ）を保全する', async (env) => {
    const { p } = await prep(env); const db = env.uniq();
    const r = await p.evaluate(async (db) => {
      const { backup } = window.proto; const text = await window.__mkBackup(db); const enc = new TextEncoder(); const o = {}; let now = 0;
      const repo = await window.__openRepo(db); repo.clock = () => now; const s0 = await repo.state(); const conf = { epoch: s0.epoch, changeSeq: s0.changeSeq, draftSeq: s0.draftSeq };
      const L = await backup.acquireRestoreLease(repo, 'o', { ttlMs: 1000 }); const snap0 = await window.__snapAll(db);
      const badSchema = await window.__forge(text, ({ header }) => { header.schemaVersion = 4; });
      const badUtf8 = new Uint8Array([...enc.encode(text.slice(0, 40)), 0xff, 0xfe, 10]);
      o.schema = (await backup.applyRestore(repo, badSchema, { token: L.value.token, confirmed: conf })).code;
      o.utf8 = (await backup.applyRestore(repo, badUtf8, { token: L.value.token, confirmed: conf })).code;
      o.tooManyLines = (await backup.validateBackup(text, { ...backup.LIMITS, maxLines: 3 })).code; o.lineSize = (await backup.validateBackup(text, { ...backup.LIMITS, maxLine: 100 })).code;
      o.afterBad = window.__sameAll(snap0, await window.__snapAll(db)).length;
      now = 5000; o.expired = (await backup.applyRestore(repo, text, { token: L.value.token, confirmed: conf })).code; // リース期限切れ
      const snap1 = await window.__snapAll(db); o.afterExpired = window.__sameAll(snap0, snap1).length;
      const L2 = await backup.acquireRestoreLease(repo, 'o2', { ttlMs: 60000 }); const conf2 = await window.proto.h.conf(repo);
      await repo.saveDraft({ sessionId: 'sx', title: 't', body: 'b' }); // 確認後に別タブが下書きを更新
      const snap2 = await window.__snapAll(db); o.changed = (await backup.applyRestore(repo, text, { token: L2.value.token, confirmed: conf2 })).code; o.afterChanged = window.__sameAll(snap2, await window.__snapAll(db)).length;
      return o;
    }, db);
    eq([r.schema, r.utf8, r.tooManyLines, r.lineSize, r.afterBad], ['unknown_version', 'invalid_utf8', 'too_many_lines', 'line_too_large', 0], JSON.stringify(r));
    eq([r.expired, r.afterExpired], ['lease_lost', 0], 'expired lease leaves all stores and meta (counters included) untouched');
    eq([r.changed, r.afterChanged], ['changed_since_confirmation', 0], 'a draft update after confirmation refuses the restore and changes nothing');
  });

  // ===================== CR-H03: 全保存経路の参照整合性 =====================
  test('DH03a', [9], '2B-0D CR-H03/INV-04: 参照されるタスクの所属変更・所属不一致の WorkSession・存在しない所属は拒否され、全ストアが不変。正常な変更は拒否されない', async (env) => {
    const { p } = await prep(env); const db = env.uniq();
    const r = await p.evaluate(async (db) => {
      const { h } = window.proto; await h.mk(db); const repo = h.repo(db); const o = {};
      await repo.putEntity('projects', { id: 'p2', name: 'P2' }); await repo.putEntity('tasks', { id: 't2', projectId: 'p1', title: 'T2' }); await repo.putEntity('tasks', { id: 't3', projectId: 'p1', title: 'T3' });
      await h.doc(repo, 'dd'); // 文書は t1 を参照
      await repo.putEntity('workSessions', { id: 'w2', projectId: 'p1', taskId: 't2', agentId: 'a1' });
      const snap = async () => JSON.stringify(await window.__snapAll(db)); const tryIt = async (f) => { const before = await snap(); const x = await f(); return { code: x.code ?? 'ok', unchanged: (await snap()) === before }; };
      o.moveDocRef = await tryIt(() => repo.putEntity('tasks', { id: 't1', projectId: 'p2', title: 'T1' }));
      o.moveWsRef = await tryIt(() => repo.putEntity('tasks', { id: 't2', projectId: 'p2', title: 'T2' }));
      o.wsMismatch = await tryIt(() => repo.putEntity('workSessions', { id: 'w3', projectId: 'p2', taskId: 't3', agentId: 'a1' }));
      o.wsMoveMismatch = await tryIt(() => repo.putEntity('workSessions', { id: 'w2', projectId: 'p2', taskId: 't2', agentId: 'a1' }));
      o.moveMissing = await tryIt(() => repo.putEntity('tasks', { id: 't3', projectId: 'nope', title: 'T3' }));
      o.delProjectRef = await tryIt(() => repo.deleteEntity('projects', 'p1')); o.delTaskDoc = await tryIt(() => repo.deleteEntity('tasks', 't1')); o.delTaskWs = await tryIt(() => repo.deleteEntity('tasks', 't2'));
      o.okMove = (await repo.putEntity('tasks', { id: 't3', projectId: 'p2', title: 'T3' })).ok; // 参照されないタスクの移動は成功する
      o.okWs = (await repo.putEntity('workSessions', { id: 'w4', projectId: 'p2', taskId: 't3', agentId: 'a1' })).ok;
      o.problems = (await repo.verifyAll()).map((x) => x.code); return o;
    }, db);
    const want = { moveDocRef: 'task_move_referenced_by_documents', moveWsRef: 'task_move_referenced_by_worksessions', wsMismatch: 'task_project_mismatch', wsMoveMismatch: 'task_project_mismatch', moveMissing: 'project_missing', delProjectRef: 'referenced_by_documents', delTaskDoc: 'referenced_by_documents', delTaskWs: 'referenced' };
    for (const [k, c] of Object.entries(want)) eq([r[k].code, r[k].unchanged], [c, true], k + ' must be rejected before commit without partial updates: ' + JSON.stringify(r[k]));
    eq([r.okMove, r.okWs, r.problems], [true, true, []], 'legitimate changes are accepted and the store stays consistent');
  });

  test('DH03b', [9], '2B-0D CR-H03: 別タブからの並行保存（タスクの所属変更と、そのタスクを参照する文書の作成）を、両方の実行順序に固定して試験する。どちらの順序でも参照整合性は壊れない', async (env) => {
    const { p } = await prep(env); const db = env.uniq();
    const r = await p.evaluate(async (db) => {
      const { h, store } = window.proto; await h.mk(db); const repoA = h.repo(db); await repoA.putEntity('projects', { id: 'p2', name: 'P2' });
      const out = [];
      for (const first of ['doc', 'move']) {
        const tid = 'tr_' + first; await repoA.putEntity('tasks', { id: tid, projectId: 'p1', title: 'x' }); await repoA.load();
        const dbB = await store.openDb(db, { create: false }); const repoB = new store.Repo(dbB); await repoB.load();
        // 別トランザクションが meta の書き込みを保持している間に 2 つの操作を、狙った順序で待ち行列に積む（両方の書き込みトランザクションは meta を含むため、作成順に実行される）
        let release; const gate = new Promise((res) => { release = res; });
        const blocker = store.run(repoA.db, ['meta'], async (tx) => { const m = tx.objectStore('meta'); let go = true; gate.then(() => { go = false; }); while (go) await store.req(m.get('state')); return true; });
        await new Promise((res) => setTimeout(res, 30));
        const mkDoc = () => repoB.createDoc({ projectId: 'p1', taskId: tid, docType: 'instruction', title: 't', body: 'b', opId: 'ord_' + first });
        const mkMove = () => repoA.putEntity('tasks', { id: tid, projectId: 'p2', title: 'x' });
        const pend = []; for (const f of first === 'doc' ? [mkDoc, mkMove] : [mkMove, mkDoc]) { pend.push(f()); await new Promise((res) => setTimeout(res, 120)); } // 先の操作が待ち行列に入るまで待つ（順序の固定）
        release(); await blocker; const rs = await Promise.all(pend); dbB.close();
        const codes = first === 'doc' ? { doc: rs[0], move: rs[1] } : { move: rs[0], doc: rs[1] };
        out.push({ first, doc: codes.doc.ok ? 'ok' : codes.doc.code, move: codes.move.ok ? 'ok' : codes.move.code, problems: (await repoA.verifyAll()).map((x) => x.code) });
      }
      return out;
    }, db);
    const by = Object.fromEntries(r.map((x) => [x.first, x]));
    eq([by.doc.doc, by.doc.move], ['ok', 'task_move_referenced_by_documents'], 'document first: the later move is refused: ' + JSON.stringify(by.doc));
    eq([by.move.move, by.move.doc], ['ok', 'task_mismatch'], 'move first: the later document is refused: ' + JSON.stringify(by.move));
    for (const x of r) eq(x.problems, [], 'referential integrity holds in order ' + x.first);
  });

  // ===================== CR-H04: 安全整数と採番枯渇 =====================
  test('DH04a', [9], '2B-0D CR-H04/INV-05: 変更番号が安全整数の境界（MAX-2・MAX-1・MAX・範囲外・負数・小数）にあるバックアップの復元。範囲外へ加算するものはコミットされない', async (env) => {
    const { p } = await prep(env); const db = env.uniq(); const base = env.uniq();
    const r = await p.evaluate(async ({ db, base }) => {
      const { backup } = window.proto; const text = await window.__mkBackup(db); const MAX = Number.MAX_SAFE_INTEGER; const out = {}; let n = 0;
      const cases = { 'MAX-2': MAX - 2, 'MAX-1': MAX - 1, MAX, 'MAX+1': MAX + 1, 'negative': -1, 'fraction': 1.5 };
      for (const [label, v] of Object.entries(cases)) {
        const t = await window.__forge(text, ({ header }) => { header.changeSeq = v; }); const o = out[label] = {}; const name = base + '_c' + (n++);
        const f = await backup.restoreIntoFresh(name, t); o.fresh = f.ok ? 'ok' : f.code;
        if (f.ok) { const st = await window.__lifecycle(name); o.changeSeq = st.changeSeq; o.safe = Number.isSafeInteger(st.changeSeq); } else o.created = await window.__exists(name);
        const repo = await window.__openRepo(db); const s0 = await repo.state(); const L = await backup.acquireRestoreLease(repo, 'o', { ttlMs: 60000 }); const snap0 = await window.__snapAll(db);
        const a = await backup.applyRestore(repo, t, { token: L.value.token, confirmed: { epoch: s0.epoch, changeSeq: s0.changeSeq, draftSeq: s0.draftSeq } }); o.apply = a.ok ? 'ok' : a.code;
        if (!a.ok) { o.unchanged = window.__sameAll(snap0, await window.__snapAll(db)).length === 0; await backup.releaseRestoreLease(repo, L.value.token); } else { const st = await repo.state(); o.applyChangeSeq = st.changeSeq; o.applySafe = Number.isSafeInteger(st.changeSeq); }
      }
      const dr = await window.__forge(text, ({ header }) => { header.draftSeq = MAX; }); out.draftMAX = (await backup.restoreIntoFresh(base + '_d', dr)).code;
      return out;
    }, { db, base });
    const MAXs = Number.MAX_SAFE_INTEGER;
    eq([r['MAX-2'].fresh, r['MAX-2'].changeSeq, r['MAX-2'].safe, r['MAX-2'].apply], ['ok', MAXs - 1, true, 'ok'], 'MAX-2 restores to MAX-1: ' + JSON.stringify(r['MAX-2']));
    eq([r['MAX-1'].fresh, r['MAX-1'].changeSeq, r['MAX-1'].safe], ['ok', MAXs, true], 'MAX-1 restores to exactly MAX (still safe)');
    eq([r.MAX.fresh, r.MAX.created, r.MAX.apply, r.MAX.unchanged], ['sequence_exhausted', false, 'sequence_exhausted', true], 'MAX cannot be advanced: refused, nothing created or changed: ' + JSON.stringify(r.MAX));
    for (const k of ['MAX+1', 'negative', 'fraction']) eq([r[k].fresh, r[k].apply], ['bad_seq', 'bad_seq'], k + ' is rejected as an invalid sequence number');
    eq(r.draftMAX, 'sequence_exhausted', 'draftSeq at MAX is refused too');
  });

  test('DH04b', [9], '2B-0D CR-H04: 復元後の連続採番・並行保存による上限到達・採番失敗後の再試行・文書番号の枯渇・不正な API 入力（NaN・Infinity・負数・小数）', async (env) => {
    const { p } = await prep(env); const db = env.uniq(); const base = env.uniq();
    const r = await p.evaluate(async ({ db, base }) => {
      const { backup } = window.proto; const text = await window.__mkBackup(db); const MAX = Number.MAX_SAFE_INTEGER; const o = {};
      const mk = async (name, fn) => { const t = await window.__forge(text, fn); const f = await backup.restoreIntoFresh(name, t); if (!f.ok) throw new Error('restore ' + f.code); return window.__openRepo(name); };
      const doc = (repo, id) => repo.createDoc({ projectId: 'p1', taskId: 't1', docType: 'instruction', title: 't', body: id, opId: id });
      // 連続採番: MAX-2 から復元（changeSeq = MAX-1）→ 1 件成功で MAX → 次は枯渇
      const r1 = await mk(base + '_1', ({ header }) => { header.changeSeq = MAX - 2; });
      const a = await doc(r1, 'n1'); o.first = a.ok ? 'ok' : a.code; const s1 = await r1.state(); o.afterFirst = s1.changeSeq === MAX;
      const snap = JSON.stringify(await window.__snapAll(base + '_1')); const b = await doc(r1, 'n2'); o.second = b.ok ? 'ok' : b.code; o.unchanged = JSON.stringify(await window.__snapAll(base + '_1')) === snap;
      o.retry = (await doc(r1, 'n2')).code; o.replay = (await doc(r1, 'n1')).value?.replayed === true; // 同じ操作の再送は記録済みの結果を返す（新規書き込みなし）
      o.entity = (await r1.putEntity('projects', { id: 'pz', name: 'z' })).code; o.draft = (await r1.saveDraft({ sessionId: 'q', title: 't', body: 'b' })).ok;
      o.problems1 = (await r1.verifyAll()).length;
      // 並行: changeSeq = MAX-1 で 3 件同時 → ちょうど 1 件成功
      const r2 = await mk(base + '_2', ({ header }) => { header.changeSeq = MAX - 2; }); const rs = await Promise.all([doc(r2, 'c1'), doc(r2, 'c2'), doc(r2, 'c3')]);
      o.concurrent = rs.map((x) => (x.ok ? 'ok' : x.code)).sort(); o.problems2 = (await r2.verifyAll()).length;
      // 文書番号の枯渇
      const r3 = await mk(base + '_3', ({ recs }) => { recs.find((x) => x.store === 'counters' && x.value.key === 'docSeq:p1').value.value = MAX; });
      const c3 = await doc(r3, 'k1'); o.docNo = c3.ok ? 'ok' : c3.code;
      // API 入力
      const r4 = await window.__openRepo(db); const snap4 = JSON.stringify(await window.__snapAll(db)); o.api = [];
      for (const v of [NaN, Infinity, -1, 1.5, 0, MAX, '2']) { const x = await r4.reviseDoc({ docId: 'doc_g1', expectedLatestRevNo: v, title: 't', body: 'b', opId: 'ap' + String(v) }); const y = await r4.approve({ docId: 'doc_g1', revNo: v, opId: 'aq' + String(v) }); o.api.push([x.code ?? 'ok', y.code ?? 'ok']); }
      o.apiUnchanged = JSON.stringify(await window.__snapAll(db)) === snap4; return o;
    }, { db, base });
    eq([r.first, r.afterFirst, r.second, r.unchanged, r.retry, r.replay], ['ok', true, 'sequence_exhausted', true, 'sequence_exhausted', true], JSON.stringify(r));
    eq([r.entity, r.draft, r.problems1], ['sequence_exhausted', true, 0], 'exhausted data counter refuses data writes; drafts use their own counter');
    eq([r.concurrent, r.problems2], [['ok', 'sequence_exhausted', 'sequence_exhausted'], 0], 'racing saves at the limit: exactly one succeeds');
    eq(r.docNo, 'sequence_exhausted', 'document number counter at the limit is refused');
    for (const [i, [x, y]] of r.api.entries()) { eq(x, 'bad_input', `reviseDoc input #${i}`); eq(y, i === 5 ? 'revision_missing' : 'bad_input', `approve input #${i} (MAX is a well-formed number but names no revision)`); }
    eq(r.apiUnchanged, true, 'rejected API inputs leave all stores unchanged');
  });

  // ===================== CR-M01: UTF-8 容量・最大行・メモリ予算 =====================
  test('DM01a', [10], '2B-0D CR-M01: 最大行は UTF-8 バイトで判定する（ASCII・日本語・絵文字・混在・複数行の、上限直下・一致・直上。maxLine=3000 に対する約 6.3KB の行。不正な Unicode）', async (env) => {
    const { p } = await prep(env);
    const r = await p.evaluate(async () => {
      const { backup, h } = window.proto; const enc = new TextEncoder(); const out = {}; let n = 0;
      const bodies = { ascii: 'a'.repeat(2000), japanese: 'あ'.repeat(2000), emoji: '😀'.repeat(1500), mixed: ('ab' + 'あ' + '😀').repeat(400), multiline: ('行\n').repeat(900) };
      for (const [label, body] of Object.entries(bodies)) {
        const db = 'dm01_' + n++ + '_' + Math.random().toString(36).slice(2, 7); await h.mk(db); const repo = h.repo(db); await h.doc(repo, 'u' + n, { body });
        const text = (await backup.exportBackup(repo.db)).text; const lines = text.split('\n'); lines.pop(); const L = Math.max(...lines.map((l) => enc.encode(l).length)); const maxChars = Math.max(...lines.map((l) => l.length));
        const at = async (m) => (await backup.validateBackup(text, { ...backup.LIMITS, maxLine: m })).code ?? 'ok';
        out[label] = { bytes: L, chars: maxChars, below: await at(L - 1), exact: await at(L), above: await at(L + 1), charLimit: await at(maxChars) };
      }
      // Codex 反例: maxLine=3000 に対して約 6.3KB（文字数は 3000 未満）の行が通過した
      const db = 'dm01_cx_' + Math.random().toString(36).slice(2, 7); await h.mk(db); const repo = h.repo(db); await h.doc(repo, 'cx', { body: 'あ'.repeat(2000) });
      const t = (await backup.exportBackup(repo.db)).text; const lens = t.split('\n').map((l) => [l.length, enc.encode(l).length]).sort((a, b) => b[1] - a[1])[0];
      out.codex = { row: lens, code: (await backup.validateBackup(t, { ...backup.LIMITS, maxLine: 3000 })).code };
      // 不正な Unicode: 対になっていないサロゲートを含む版は、ダイジェストを再計算しても拒否される。生の不正 UTF-8 はバイト列の入口で拒否される。
      const text = (await backup.exportBackup(repo.db)).text; const bad = await window.__forge(text, ({ recs }) => { recs.find((x) => x.store === 'revisions').value.body = 'x\ud800y'; });
      out.lone = (await backup.validateBackup(bad)).code; out.rawBad = (await backup.validateBackupBytes(new Uint8Array([123, 0xc3, 0x28, 10]))).code;
      return out;
    });
    for (const [label, o] of Object.entries(r)) {
      if (label === 'codex' || label === 'lone' || label === 'rawBad') continue;
      eq([o.below, o.exact, o.above], ['line_too_large', 'ok', 'ok'], label + ': line limit is in UTF-8 bytes (just below / exact / just above): ' + JSON.stringify(o));
      if (o.bytes > o.chars) eq(o.charLimit, 'line_too_large', label + ': a limit equal to the character count must still reject the longer-in-bytes line');
    }
    eq(r.codex.code, 'line_too_large', 'maxLine=3000 rejects the 6KB row whose character count is below 3000: ' + JSON.stringify(r.codex));
    eq([r.lone, r.rawBad], ['unsupported_value', 'invalid_utf8'], 'lone surrogate (semantic, digest recomputed) and raw invalid UTF-8 (byte entry) are rejected'); // 2B-0H: 孤立サロゲートは意味検査（integrity）より前の値契約（S-08・HR-06）で拒否される。拒否は維持（コードのみ変更）
  });

  test('DM01b', [10], '2B-0D CR-M01: 日本語・絵文字の本文でも、V8 ヒープ 128MiB で予算直下の復元（バイト列入口）が完了する。メモリ係数は ASCII 最悪ケースで定めた値（ブラウザ全体のピークは測定不能）', async (env) => {
    const c = await env.chromium.launch({ executablePath: env.exe, args: ['--no-sandbox', '--js-flags=--max-old-space-size=128'] });
    try {
      const page = await (await c.newContext()).newPage(); let crashed = false; page.on('crash', () => { crashed = true; });
      await page.goto(env.pageUrl(env.A)); await page.waitForFunction(() => window.proto?.ready); await page.evaluate(SETUP + ';0');
      const out = {};
      for (const [label, ch, count] of [['japanese', 'あ', 290_000], ['emoji', '😀', 215_000]]) {
        const r = await page.evaluate(async ({ ch, count, tag }) => {
          const { h, backup } = window.proto; window.proto.store.testOnly.measurementMode(true); const db = 'dm01b_' + tag + Math.random().toString(36).slice(2, 6); await h.mk(db); const repo = h.repo(db); const o = {};
          for (let i = 0; i < 20; i++) { const x = await h.doc(repo, 'j' + i, { body: ch.repeat(count) + i }); if (!x.ok) { o.seed = x.code; return o; } }
          const ex = await backup.exportBackup(repo.db, { budgetBytes: 128 * 1024 * 1024 }); o.export = ex.ok ? 'ok' : ex.code; if (!ex.ok) return o;
          const bytes = new TextEncoder().encode(ex.text); o.bytes = bytes.length; o.ratio = +(bytes.length * 6 / (128 * 1024 * 1024)).toFixed(2);
          const f = await backup.restoreIntoFresh(db + '_r', bytes, { budgetBytes: 128 * 1024 * 1024 }); o.restore = f.ok ? 'ok' : f.code; return o;
        }, { ch, count, tag: label });
        out[label] = r;
      }
      eq(crashed, false, 'no crash'); for (const [k, o] of Object.entries(out)) eq([o.export, o.restore], ['ok', 'ok'], k + ': ' + JSON.stringify(o));
      return { budgetMiB: 128, heapMiB: 128, factorBasis: 'import 係数 6 は ASCII を最悪として設定（日本語は UTF-16 で UTF-8 バイトあたりのメモリが小さい）。本試験は日本語・絵文字でも予算直下で完了することの確認であり、ブラウザ全体のピークや実機のメモリ圧は測定できていない', measured: out };
    } finally { await c.close(); }
  });

  // ===================== CR-M02: 取消・失敗時の状態比較 =====================
  test('DM02', [6, 10], '2B-0D CR-M02/INV-07: 取消・失敗・拒否の前後を、メタ（epoch・managedRevision・changeSeq・draftSeq・採番・操作 ID・後継リース）を含む全ストアで比較する（許容するのはリース・復元フラグのみ）', async (env) => {
    const { p } = await prep(env); const db = env.uniq();
    const r = await p.evaluate(async (db) => {
      const { backup } = window.proto; const text = await window.__mkBackup(db); const o = {};
      const repo = await window.__openRepo(db); const s0 = await repo.state(); const conf = { epoch: s0.epoch, changeSeq: s0.changeSeq, draftSeq: s0.draftSeq };
      const A = await backup.acquireRestoreLease(repo, 'A', { ttlMs: 60000 }); const before = await window.__snapAll(db);
      // ① トランザクション途中の取消（リース・復元フラグは A のまま。他は 1 つも変わらない）
      const c = new AbortController(); const r1 = await backup.applyRestore(repo, text, { token: A.value.token, confirmed: conf, signal: c.signal, hooks: { afterPuts: () => c.abort() } });
      o.cancel = r1.code; o.cancelDiff = window.__sameAll(before, await window.__snapAll(db)); // 許容項目なし: リースも変わらない
      // ② 後継（別のリース所有者）が居る状態で、古い所有者のトークンでの復元は拒否され、後継のリースを変えない
      o.stale = (await backup.applyRestore(repo, text, { token: 'not-the-owner', confirmed: conf })).code; o.staleDiff = window.__sameAll(before, await window.__snapAll(db));
      o.leaseOwner = (await window.__lifecycle(db)).lease.token === A.value.token;
      // ③ 例外注入（復元の途中）
      let thrown = null; try { await backup.applyRestore(repo, text, { token: A.value.token, confirmed: conf, hooks: { afterPuts: () => { throw Object.assign(new Error('boom'), { code: 'boom' }); } } }).then((x) => { thrown = x.code; }); } catch (e) { thrown = e.message; }
      o.inject = thrown; o.injectDiff = window.__sameAll(before, await window.__snapAll(db));
      // ④ 変更が起きたことを検出できる（比較の感度の確認）: 下書き保存で draftSeq とストアが変わる
      await backup.releaseRestoreLease(repo, A.value.token); const base = await window.__snapAll(db); await repo.saveDraft({ sessionId: 's9', title: 't', body: 'b' });
      o.sensitivity = window.__sameAll(base, await window.__snapAll(db)); return o;
    }, db);
    eq([r.cancel, r.cancelDiff], ['cancelled', []], 'cancel mid-transaction: nothing changes, not even the lease: ' + JSON.stringify(r));
    eq([r.stale, r.staleDiff, r.leaseOwner], ['lease_lost', [], true], 'a stale token cannot touch the successor lease or any store');
    eq([r.inject, r.injectDiff], ['boom', []], 'injected exception: all stores and meta unchanged');
    assert(r.sensitivity.length > 0 && r.sensitivity.some((x) => x.startsWith('meta')), 'the comparison detects meta changes (draftSeq): ' + JSON.stringify(r.sensitivity));
  });

  // ===================== CR-M03: 墓標・承認・履歴の整合性 =====================
  test('DM03', [9], '2B-0D CR-M03/INV-09: 墓標・承認・リンク・版の意味上の不整合（ダイジェスト再計算済み）はすべて拒否され、被参照版の完全削除は許可しても実行されない', async (env) => {
    const { p } = await prep(env); const db = env.uniq();
    const r = await p.evaluate(async (db) => {
      const { h, backup } = window.proto; await h.mk(db); const repo = h.repo(db); const o = {};
      const a = await h.doc(repo, 'ma'); await h.doc(repo, 'mb', { links: [{ kind: 'responds_to', targetDocId: a.value.docId, targetRevNo: 1 }] });
      const c = await h.doc(repo, 'mc'); await repo.approve({ docId: c.value.docId, revNo: 1, opId: 'mcap' }); await repo.approve({ docId: a.value.docId, revNo: 1, opId: 'maap' });
      o.del = (await repo.deleteDocFull(c.value.docId, { force: true, confirmed: await h.conf(repo) })).ok; const text = (await backup.exportBackup(repo.db)).text;
      o.base = (await backup.validateBackup(text)).ok;
      const cases = {
        'tombstone hash': ({ recs }) => { recs.find((x) => x.store === 'documents' && x.value.deletedAt).value.tombstone.revisions[0].contentHash = 'zz'; },
        'tombstone hashVersion': ({ recs }) => { recs.find((x) => x.store === 'documents' && x.value.deletedAt).value.tombstone.revisions[0].hashVersion = 2; },
        'tombstone rev gap': ({ recs }) => { recs.find((x) => x.store === 'documents' && x.value.deletedAt).value.tombstone.revisions[0].revNo = 3; },
        'tombstone seq': ({ recs }) => { recs.find((x) => x.store === 'documents' && x.value.deletedAt).value.tombstone.revisions[0].createdSeq = -4; },
        'tombstone with live revision': ({ recs }) => { const d = recs.find((x) => x.store === 'documents' && x.value.deletedAt).value; recs.push({ type: 'rec', store: 'revisions', value: { ...recs.find((x) => x.store === 'revisions').value, docId: d.id, revNo: 1 } }); },
        'tombstone approval hash': ({ recs }) => { const d = recs.find((x) => x.store === 'documents' && x.value.deletedAt).value; recs.find((x) => x.store === 'approvals' && x.value.docId === d.id).value.contentHash = '1'.repeat(64); },
        'approval before revision': ({ recs }) => { recs.find((x) => x.store === 'approvals' && x.value.docId === 'doc_ma').value.createdSeq = 1; },
        'approval orphan doc': ({ recs }) => { recs.find((x) => x.store === 'approvals' && x.value.docId === 'doc_ma').value.docId = 'doc_nothing'; },
        'revoke other revision': ({ recs }) => { const ap = recs.find((x) => x.store === 'approvals' && x.value.docId === 'doc_ma').value; recs.push({ type: 'rec', store: 'approvals', value: { ...ap, id: 'ap_rv', kind: 'revoke', revokesApprovalId: ap.id, revNo: 2, createdSeq: ap.createdSeq + 1000 } }); },
        'link seq mismatch': ({ recs }) => { recs.find((x) => x.store === 'links').value.createdSeq += 1; },
        'revision doc mismatch': ({ recs }) => { recs.find((x) => x.store === 'revisions' && x.value.docId === 'doc_ma').value.projectId = 'elsewhere'; },
        'seq beyond header': ({ recs }) => { recs.find((x) => x.store === 'events').value.createdSeq = 9999; },
      };
      o.cases = {}; for (const [k, f] of Object.entries(cases)) { const bad = await window.__forge(text, f); const v = await backup.validateBackup(bad); o.cases[k] = [v.ok ? 'ok' : v.code, [...new Set((v.detail ?? []).map((x) => x.code))]]; }
      const before = await window.__snapAll(db); o.refAllow = (await repo.deleteDocFull(a.value.docId, { allowReferenced: true, force: true, confirmed: await h.conf(repo) })).code; o.refPlain = (await repo.deleteDocFull(a.value.docId, { force: true, confirmed: await h.conf(repo) })).code;
      o.refUnchanged = window.__sameAll(before, await window.__snapAll(db)).length === 0; o.problems = (await repo.verifyAll()).length; return o;
    }, db);
    eq([r.del, r.base], [true, true], 'baseline with a tombstone and approvals is valid');
    const WANT = { 'tombstone hash': 'tombstone_invalid_revision', 'tombstone hashVersion': 'tombstone_invalid_revision', 'tombstone rev gap': 'tombstone_invalid_revision', 'tombstone seq': 'tombstone_invalid_revision', 'tombstone with live revision': 'tombstone_with_live_revisions', 'tombstone approval hash': 'approval_tombstone_mismatch', 'approval before revision': 'approval_before_revision', 'approval orphan doc': 'approval_orphan', 'revoke other revision': 'approval_revoke_unknown_ref', 'link seq mismatch': 'link_seq_mismatch', 'revision doc mismatch': 'revision_doc_mismatch', 'seq beyond header': null };
    for (const [k, [code, det]] of Object.entries(r.cases)) { // 各ケースは、狙った検査の理由コードで拒否されること（偶然別の検査で落ちた場合は失敗）
      if (WANT[k] === null) eq(code, 'seq_beyond_header', k); else { eq(code, 'integrity', k); assert(det.includes(WANT[k]), `${k}: expected problem ${WANT[k]}, got ${JSON.stringify(det)}`); }
    }
    eq([r.refAllow, r.refPlain, r.refUnchanged, r.problems], ['allow_referenced_unsupported', 'referenced_by_links', true, 0], 'referenced revisions cannot be deleted (even with every override), nothing changes');
    return r.cases;
  });

  // ===================== CR-M04: 操作 ID と破壊操作の確認 =====================
  test('DM04', [9], '2B-0D CR-M04/INV-06: 破壊操作は確認番号を省略できず、確認後の別タブの変更（保存・下書き）は拒否される。操作結果の照会は書き込みを起こさない', async (env) => {
    const { p } = await prep(env); const db = env.uniq();
    const r = await p.evaluate(async (db) => {
      const { h, backup } = window.proto; await h.mk(db); const repo = h.repo(db); const o = {};
      const a = await h.doc(repo, 'da'); const id = a.value.docId; const snap = async () => JSON.stringify(await window.__snapAll(db));
      let s = await snap(); o.none = (await repo.deleteDocFull(id)).code; o.partial = (await repo.deleteDocFull(id, { confirmed: { changeSeq: 1 } })).code; o.badType = (await repo.deleteDocFull(id, { confirmed: { epoch: '1', changeSeq: 1, draftSeq: 0 } })).code; o.unchanged1 = (await snap()) === s;
      const conf = await h.conf(repo); await repo.saveDraft({ sessionId: 'dx', docId: id, baseRevNo: 1, title: 't', body: 'b' }); // 確認後に別タブが下書きを更新
      s = await snap(); o.draftChanged = (await repo.deleteDocFull(id, { confirmed: conf })).code; o.unchanged2 = (await snap()) === s;
      const conf2 = await h.conf(repo); await h.doc(repo, 'db'); o.dataChanged = (await repo.deleteDocFull(id, { confirmed: conf2 })).code; // 確認後に保存が進んだ
      o.ok = (await repo.deleteDocFull(id, { confirmed: await h.conf(repo) })).ok;
      // 照会は読み取りのみ: 未知の ID・既知の ID のどちらでも全ストア不変
      s = await snap(); o.lookupUnknown = await repo.opResult('never'); o.lookupKnown = (await repo.opResult('da'))?.kind ?? null; o.lookupNoWrite = (await snap()) === s;
      // 復元後（旧世代）の照会と再送: 照会は書き込まず、同じ opId の再送は記録に従う
      const text = (await backup.exportBackup(repo.db)).text; const s0 = await repo.state(); const L = await backup.acquireRestoreLease(repo, 'o', { ttlMs: 60000 });
      await backup.applyRestore(repo, text, { token: L.value.token, confirmed: { epoch: s0.epoch, changeSeq: s0.changeSeq, draftSeq: s0.draftSeq } });
      s = await snap(); o.staleLookup = (await repo.opResult('db'))?.kind ?? null; o.staleWrite = (await h.doc(repo, 'db2')).code; o.staleLookupNoWrite = (await snap()) === s;
      await repo.load(); o.resend = (await h.doc(repo, 'db')).value?.replayed === true; return o;
    }, db);
    eq([r.none, r.partial, r.badType, r.unchanged1], ['confirmation_required', 'confirmation_required', 'confirmation_required', true], 'confirmation numbers cannot be omitted: ' + JSON.stringify(r));
    eq([r.draftChanged, r.unchanged2, r.dataChanged, r.ok], ['changed_since_confirmation', true, 'changed_since_confirmation', true], 'changes after confirmation (draft or data) are refused');
    eq([r.lookupUnknown, r.lookupKnown, r.lookupNoWrite], [null, 'doc.create', true], 'lookup is read-only');
    eq([r.staleLookup, r.staleWrite, r.staleLookupNoWrite, r.resend], ['doc.create', 'stale_epoch', true, false], 'old-generation lookup returns the record without writing; a stale-generation write is refused; a resend after restore is refused (FR-H02)');
  });

  // ===================== CR-L01: 試験結果と採用 Gate の分離 =====================
  test('DL01', [], '2B-0D CR-L01: 採用 Gate の集計は、必須試験の未実行・未検証・不存在・不合格を合格にしない（ランナーの終了コードとは別）', async () => {
    const mk = (m) => Object.entries(m).map(([id, status]) => ({ id, status }));
    const all = new Set(); const { GATE } = await import('./gate.mjs'); for (const g of Object.values(GATE)) for (const c of g.conditions) for (const i of c[2]) all.add(i);
    const allPass = evaluateGate(mk(Object.fromEntries([...all].map((i) => [i, 'pass']))));
    eq([allPass.technicalGate, allPass.adoptionGate], ['met', 'not_met'], 'even if every required test passes, residual unverified items keep the adoption gate unmet');
    const one = (id, status) => evaluateGate(mk({ ...Object.fromEntries([...all].map((i) => [i, 'pass'])), [id]: status }));
    for (const st of ['fail', 'unverified', 'not_run', 'not_applicable']) eq(one('DH01a', st).technicalGate, 'not_met', 'a non-pass required test must not satisfy the gate: ' + st);
    eq(one('DH01a', 'not_run').gates[1].conditions[0].status, 'not_run', 'not_run stays not_run');
    const missing = evaluateGate(mk(Object.fromEntries([...all].filter((i) => i !== 'DH04a').map((i) => [i, 'pass']))));
    eq([missing.technicalGate, missing.gates[2].conditions.find((c) => c.id === 'G2-5').status], ['not_met', 'fail'], 'a required test that is absent from the results is a failure, not a pass');
    eq(evaluateGate([]).technicalGate, 'not_met', 'zero results never satisfy the gate');
  });

  // ===================== サブエージェントレビュー（2B-0D）への追加試験 =====================
  test('DH01h', [6], '2B-0D レビュー対応 INV-02: 隔離領域でない通常の DB（lifecycle なし）・トークン未指定・公開済み DB は、回収・削除 API の対象にならない', async (env) => {
    const { p } = await prep(env); const db = env.uniq();
    const r = await p.evaluate(async (db) => {
      const { h, backup } = window.proto; await h.mk(db); const o = {}; const before = JSON.stringify(await window.__snapAll(db));
      o.undef = (await backup.reclaimOwned(db, undefined)).status; o.empty = (await backup.reclaimOwned(db, '')).status; o.owned = await backup.deleteOwned(db, undefined);
      o.stale = (await backup.reclaimStale(db, { physical: await window.__obs(db), ttlMs: 0, now: Date.now() + 99999 })).code; o.exists = await window.__exists(db); o.same = JSON.stringify(await window.__snapAll(db)) === before; return o;
    }, db);
    eq([r.undef, r.empty, r.owned, r.stale, r.exists, r.same], ['refused', 'refused', false, 'not_isolated', true, true], JSON.stringify(r));
  });

  test('DH02e', [10], '2B-0D レビュー対応 INV-08: 呼び出し側の limits で上限を緩められない（Infinity・部分指定でも既定の上限が効く）', async (env) => {
    const { p } = await prep(env); const db = env.uniq();
    const r = await p.evaluate(async (db) => {
      const { h, backup } = window.proto; await h.mk(db); const repo = h.repo(db); await h.doc(repo, 'lm', { body: 'x' });
      /* 9MiB の行は、保存の契約（DR-H05）により通常 API では作れない。正常な出力を偽造して、復元入力の最大行検査を確認する */
      const text = await window.__forge((await backup.exportBackup(repo.db)).text, ({ recs }) => { recs.find((x) => x.store === 'revisions').value.body = 'x'.repeat(9 * 1024 * 1024); }); const enc = new TextEncoder().encode(text);
      return { inf: (await backup.validateBackup(text, { maxBytes: Infinity, maxLine: Infinity, maxLines: Infinity })).code ?? 'ok', empty: (await backup.validateBackup(text, {})).code ?? 'ok', bytes: (await backup.validateBackupBytes(enc, { maxLine: Infinity })).code ?? 'ok', tighter: (await backup.validateBackup(text, { maxLine: 100 })).code ?? 'ok' };
    }, db);
    eq([r.inf, r.empty, r.bytes, r.tighter], ['line_too_large', 'line_too_large', 'line_too_large', 'line_too_large'], '8MiB max line is enforced regardless of the caller limits: ' + JSON.stringify(r));
  });

  test('DH03c', [9], '2B-0D レビュー対応 INV-04/09: deleteEntity は管理データ 4 種以外（文書・版など）を削除できない。key・連番の重複を含むバックアップは検証で拒否される', async (env) => {
    const { p } = await prep(env); const db = env.uniq();
    const r = await p.evaluate(async (db) => {
      const { h, backup } = window.proto; await h.mk(db); const repo = h.repo(db); const a = await h.doc(repo, 'za'); const before = JSON.stringify(await window.__snapAll(db)); const o = {};
      o.doc = (await repo.deleteEntity('documents', a.value.docId)).code; o.rev = (await repo.deleteEntity('revisions', 'x')).code; o.badId = (await repo.deleteEntity('tasks', 5)).code; o.same = JSON.stringify(await window.__snapAll(db)) === before;
      const text = (await backup.exportBackup(repo.db)).text;
      const dupSeq = await window.__forge(text, ({ recs }) => { const r1 = recs.find((x) => x.store === 'revisions').value; recs.push({ type: 'rec', store: 'revisions', value: { ...r1, revNo: 2 } }); recs.find((x) => x.store === 'documents').value.currentRevisionNo = 2; });
      o.dupSeq = (await backup.validateBackup(dupSeq)); o.dupCodes = (o.dupSeq.detail ?? []).map((x) => x.code); o.dupSeq = o.dupSeq.code;
      const noKey = await window.__forge(text, ({ recs }) => { delete recs.find((x) => x.store === 'projects').value.id; }); o.noKey = (await backup.validateBackup(noKey)).code; return o;
    }, db);
    eq([r.doc, r.rev, r.badId, r.same], ['bad_input', 'bad_input', 'bad_input', true], JSON.stringify(r));
    eq(r.dupSeq, 'integrity', 'duplicate createdSeq rejected at validation'); assert(r.dupCodes.includes('seq_duplicate'), 'seq_duplicate expected: ' + JSON.stringify(r.dupCodes));
    eq(r.noKey, 'integrity', 'a record without a key is rejected at validation');
  });

  test('DH04c', [9], '2B-0D レビュー対応 INV-05: epoch・managedRevision・draftSeq が上限にある状態（試験用に meta を直接設定）の拒否と、文書番号・カウンタの上限', async (env) => {
    const { p } = await prep(env); const db = env.uniq(); const base = env.uniq();
    const r = await p.evaluate(async ({ db, base }) => {
      const { backup, store } = window.proto; const text = await window.__mkBackup(db); const MAX = Number.MAX_SAFE_INTEGER; const o = {};
      const setState = async (name, f) => { const d = await store.openDb(name, { create: false }); await store.run(d, ['meta'], async (tx) => { const st = await store.req(tx.objectStore('meta').get('state')); f(st); await store.req(tx.objectStore('meta').put(st)); }); d.close(); };
      const mkDb = async (name, f) => { await backup.restoreIntoFresh(name, text); await setState(name, f); return window.__openRepo(name); };
      // epoch が上限: 復元は書き込み前に拒否され、全ストア不変
      let repo = await mkDb(base + '_e', (st) => { st.epoch = MAX; }); let s0 = await repo.state(); let L = await backup.acquireRestoreLease(repo, 'o', { ttlMs: 60000 }); let snap = JSON.stringify(await window.__snapAll(base + '_e'));
      o.epoch = (await backup.applyRestore(repo, text, { token: L.value.token, confirmed: { epoch: s0.epoch, changeSeq: s0.changeSeq, draftSeq: s0.draftSeq } })).code; o.epochSame = JSON.stringify(await window.__snapAll(base + '_e')) === snap;
      // managedRevision が上限: 管理データの保存・移行が拒否される
      repo = await mkDb(base + '_m', (st) => { st.managedRevision = MAX; }); await repo.load(); o.managed = (await repo.putEntity('projects', { id: 'pm', name: 'm' })).code;
      // draftSeq が上限: 下書き・下書き終了・完全削除が拒否され、データの保存は続けられる
      repo = await mkDb(base + '_d', (st) => { st.draftSeq = MAX; }); const dc = (id) => repo.createDoc({ projectId: 'p1', taskId: 't1', docType: 'instruction', title: 't', body: id, opId: id });
      o.draft = (await repo.saveDraft({ sessionId: 's', title: 't', body: 'b' })).code; o.endDraft = (await repo.endDraft('s')).code; o.data = (await dc('okdata')).ok;
      const conf = await repo.state(); o.del = (await repo.deleteDocFull('doc_okdata', { confirmed: { epoch: conf.epoch, changeSeq: conf.changeSeq, draftSeq: conf.draftSeq } })).code;
      // 文書番号・カウンタが上限のバックアップ: カウンタ MAX は受理されるが加算で枯渇、docNo が MAX の文書は（カウンタが MAX+1 を要するため）拒否
      const cMax = await window.__forge(text, ({ recs }) => { recs.find((x) => x.store === 'counters' && x.value.key === 'docSeq:p1').value.value = MAX; }); o.counterMax = (await backup.validateBackup(cMax)).ok;
      const dnMax = await window.__forge(text, ({ recs }) => { recs.find((x) => x.store === 'documents').value.docNo = MAX; }); const v = await backup.validateBackup(dnMax); o.docNoMax = v.code; o.docNoCodes = (v.detail ?? []).map((x) => x.code);
      return o;
    }, { db, base });
    eq([r.epoch, r.epochSame], ['sequence_exhausted', true], 'epoch at MAX: restore refused, nothing changed: ' + JSON.stringify(r));
    eq(r.managed, 'sequence_exhausted', 'managedRevision at MAX refuses managed saves');
    eq([r.draft, r.endDraft, r.data, r.del], ['sequence_exhausted', 'sequence_exhausted', true, 'sequence_exhausted'], 'draftSeq at MAX refuses drafts and full delete but not data saves');
    eq([r.counterMax, r.docNoMax], [true, 'integrity'], 'counter at MAX is accepted (and exhausts on use, DH04b); a docNo at MAX is rejected: ' + JSON.stringify(r.docNoCodes));
  });
}
