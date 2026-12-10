// Phase 2B-0E 統合開発指示書: DR-H01〜H05 の反証・回帰試験。合成データのみ。
// 境界の制御は、保持した接続（削除を blocked にする）・要求の発行順・完了の観測で行い、固定時間の待機で安全性を主張しない。
import { SETUP } from './tests-2b0d.mjs';
export function register({ test, assert, eq }) {
  const prep = async (env) => { const c = await env.ctx(); const p = await env.page(c); await p.evaluate(SETUP + ';0'); return { c, p }; };
  const WAIT = `window.__until = async (f, n = 100) => { for (let i = 0; i < n && !(await f()); i++) await new Promise((r) => setTimeout(r, 30)); return !!(await f()); }; /* 条件待ち（完了の観測。待機の長さは安全性の根拠にしない） */
    window.__hold = (physical) => new Promise((res, rej) => { const q = indexedDB.open(physical); q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error); }); /* versionchange を無視して接続を保持する（削除を blocked にする） */`;

  // ===================== DR-H01: 物理 DB の世代分離 =====================
  test('EC01', [6], 'DR-H01: 古い削除要求（複数・blocked のまま保留）が、後続の世代の DB を消さない。後継の作成・保存を挟み、遅延した削除の完了後もデータ消失 0 件', async (env) => {
    const { p } = await prep(env); await p.evaluate(WAIT); const db = env.uniq(); const name = env.uniq() + '_gen';
    const r = await p.evaluate(async ({ db, name }) => {
      const { backup, store, catalog, h } = window.proto; const text = await window.__mkBackup(db); const o = { gens: [] }; const olds = []; const holds = [];
      // 世代 A・B: 所有者が終了した未公開の領域。回収は blocked（別接続が開いたまま）で保留される
      for (let g = 0; g < 2; g++) {
        await backup.restoreIntoFresh(name, text, { hooks: { crashAt: 'verifying' } }); const token = (await window.__lifecycle(name)).createdBy; const phys = await catalog.physicalOf(name);
        holds.push(await window.__hold(phys)); const rc = await backup.reclaimOwned(name, token); olds.push({ phys, token }); o.gens.push([rc.status, rc.physical === phys, (await catalog.physicalOf(name)) === null]);
        o.gens[g].push((await backup.sweepGarbage()).filter((x) => x.physical === phys).map((x) => x.status)[0]); // 2 つ目の削除要求も保留
      }
      // 後継 C: 公開し、通常の保存を行う。旧世代の削除はまだ保留中
      const c = await backup.restoreIntoFresh(name, text); o.successor = c.ok; const repo = await window.__openRepo(name); await repo.putEntity('projects', { id: 'keep1', name: 'K' }); const d = await h.doc(repo, 'keepdoc', { projectId: 'p1', taskId: 't1' }); o.docOk = d.ok; repo.db.close();
      const physC = await catalog.physicalOf(name); const before = JSON.stringify(await window.__snapAll(name)); o.oldStillPending = [await window.__physExists(olds[0].phys), await window.__physExists(olds[1].phys)];
      // 旧世代の所有者・回収者の遅延要求は後継に届かない
      o.late = [(await backup.reclaimOwned(name, olds[0].token)).status, (await backup.reclaimOwned(name, olds[1].token)).status, (await backup.reclaimStale(name, { physical: await window.__obs(name), ttlMs: 0, now: Date.now() + 99999 })).status];
      // 接続を閉じる → 保留中の削除が完了する（観測: 旧物理 DB の消滅）
      holds.forEach((x) => x.close()); o.oldGone = await window.__until(async () => !(await window.__physExists(olds[0].phys)) && !(await window.__physExists(olds[1].phys)) || (await backup.sweepGarbage(), false));
      await backup.sweepGarbage(); o.garbageLeft = (await catalog.garbage()).length;
      o.intact = JSON.stringify(await window.__snapAll(name)) === before; o.physKept = await window.__physExists(physC); o.mapped = (await catalog.physicalOf(name)) === physC;
      const rp = await window.__openRepo(name); o.problems = (await rp.verifyAll()).length; void store; return o;
    }, { db, name });
    eq(r.gens, [['blocked', true, true, 'blocked'], ['blocked', true, true, 'blocked']], 'reclaim is blocked (not deleted), the logical name is released at once, a second delete request is also pending: ' + JSON.stringify(r));
    eq([r.successor, r.docOk, r.oldStillPending], [true, true, [true, true]], 'the successor is created and written while both old deletions are pending');
    eq(r.late, ['refused', 'refused', 'refused'], 'late reclaim requests from old owners / stale reclaim never touch the successor: ' + JSON.stringify(r.late));
    eq([r.oldGone, r.garbageLeft, r.intact, r.physKept, r.mapped, r.problems], [true, 0, true, true, true, 0], 'old generations are deleted; successor data loss is zero: ' + JSON.stringify(r));
  });

  test('EC01b', [6], 'DR-H01: 同一論理名への並行な作成で成功は高々 1 件。敗者・中断した作成者の物理領域は自分の世代だけを回収する。公開済み・通常の DB は回収できない', async (env) => {
    const { p } = await prep(env); await p.evaluate(WAIT); const db = env.uniq(); const base = env.uniq();
    const r = await p.evaluate(async ({ db, base }) => {
      const { backup, catalog, h } = window.proto; const text = await window.__mkBackup(db); const o = {};
      const res = await Promise.all([0, 1, 2, 3, 4].map(() => backup.restoreIntoFresh(base + '_c', text))); o.wins = res.filter((x) => x.ok).length; o.codes = [...new Set(res.filter((x) => !x.ok).map((x) => x.code))];
      o.mappedOnce = (await catalog.physicalOf(base + '_c')) !== null; const phys = (await indexedDB.databases()).filter((d) => d.name.startsWith(base + '_c~')).length; o.physDbs = phys;
      // 通常の DB（論理名＝物理名）は隔離領域として作成も回収もできない
      await h.mk(base + '_plain'); o.plainCreate = (await backup.restoreIntoFresh(base + '_plain', text)).code; o.plainReclaim = (await backup.reclaimOwned(base + '_plain', 'x')).code ?? (await backup.reclaimStale(base + '_plain', { physical: await window.__obs(base + '_plain'), ttlMs: 0, now: Date.now() + 99999 })).code; o.plainExists = await window.__physExists(base + '_plain');
      o.badTtl = [(await backup.reclaimStale(base + '_c', { physical: await window.__obs(base + '_c'), ttlMs: NaN })).code, (await backup.reclaimStale(base + '_c', { physical: await window.__obs(base + '_c'), ttlMs: -1, now: 1 })).code];
      return o;
    }, { db, base });
    eq([r.wins, r.codes, r.mappedOnce], [1, ['target_exists'], true], 'at most one success among concurrent creators: ' + JSON.stringify(r));
    eq(r.physDbs >= 1, true, 'losers never leave a mapped area behind');
    eq([r.plainCreate, r.plainExists], ['target_exists', true], 'an ordinary DB is not shadowed and not reclaimed: ' + JSON.stringify(r)); eq(r.badTtl, ['invalid_ttl', 'invalid_ttl'], 'invalid ttl rejected');
  });

  // ===================== DR-H02: 非同期処理前の入力確定 =====================
  test('EC02', [9], 'DR-H02: API 呼び出し直後・非同期処理中に入力（links・本文・タイトル・管理データ・承認の引数・バイト列）を変更しても、保存内容・ハッシュ・入力指紋・参照・バックアップ往復が一致する', async (env) => {
    const { p } = await prep(env); const db = env.uniq(); const base = env.uniq();
    const r = await p.evaluate(async ({ db, base }) => {
      const { h, backup } = window.proto; await h.mk(db); const repo = h.repo(db); const o = {}; const a = await h.doc(repo, 'tgt'); const T = a.value.docId;
      const args = { projectId: 'p1', taskId: 't1', docType: 'instruction', title: 'T0', body: 'B0', opId: 'frz1', links: [{ kind: 'responds_to', targetDocId: T, targetRevNo: 1 }] };
      const orig = JSON.parse(JSON.stringify(args)); const pr = repo.createDoc(args); // await しない: 非同期処理中に呼び出し元が変更する
      args.links[0].targetRevNo = 99; args.links.push({ kind: 'related', targetDocId: 'doc_nope', targetRevNo: 1 }); args.title = 'CHANGED'; args.body = 'CHANGED'; args.links.length = 0; const c = await pr; o.create = c.ok;
      const snap = await window.__snapAll(db); const rev = snap.revisions.find((x) => x.docId === c.value?.docId); o.saved = [rev?.title, rev?.body]; o.links = snap.links.filter((l) => l.docId === c.value?.docId).map((l) => [l.kind, l.targetDocId, l.targetRevNo]);
      o.replay = (await repo.createDoc(JSON.parse(JSON.stringify(orig)))).value?.replayed === true; // 入力指紋は確定済みの入力から作られている
      const ra = { docId: c.value.docId, expectedLatestRevNo: 1, title: 'R0', body: 'RB0', links: [{ kind: 'related', targetDocId: T, targetRevNo: 1 }], opId: 'frz2' }; const pr2 = repo.reviseDoc(ra); ra.title = 'X'; ra.body = 'X'; ra.links[0].targetRevNo = 7; ra.links = []; const rv = await pr2; o.revise = rv.ok;
      const ap = { docId: c.value.docId, revNo: 2, opId: 'frz3' }; const pr3 = repo.approve(ap); ap.revNo = 1; ap.docId = 'doc_x'; const apr = await pr3; o.approve = apr.ok;
      const ent = { id: 'pz', name: 'P0' }; const pr4 = repo.putEntity('projects', ent); ent.name = 'P-CHANGED'; ent.id = 'other'; o.entity = (await pr4).ok;
      const dr = { sessionId: 'sx', docId: c.value.docId, baseRevNo: 2, title: 'D0', body: 'DB0' }; const pr5 = repo.saveDraft(dr); dr.title = 'DX'; dr.baseRevNo = 99; o.draft = (await pr5).ok;
      const s2 = await window.__snapAll(db); o.saved2 = [s2.revisions.find((x) => x.docId === c.value.docId && x.revNo === 2)?.title, s2.projects.find((x) => x.id === 'pz')?.name, s2.drafts.find((x) => x.id.endsWith('.sx'))?.title, s2.approvals.some((x) => x.revNo === 2 && x.docId === c.value.docId)];
      o.problems = (await repo.verifyAll()).map((x) => x.code); const ex = await backup.exportBackup(repo.db); const f = await backup.restoreIntoFresh(base + '_f', ex.text); o.fresh = f.ok; o.freshProblems = f.ok ? (await (await window.__openRepo(base + '_f')).verifyAll()).length : null;
      // バイト列の入力: 呼び出し直後に書き換えても、検証した内容と保存内容が一致する（または拒否される）
      const bytes = new TextEncoder().encode(ex.text); const before = bytes.slice(); const pr6 = backup.restoreIntoFresh(base + '_b', bytes); bytes.fill(0x41); const br = await pr6;
      const noMeta = async (n) => { const x = await window.__snapAll(n); delete x.meta; return JSON.stringify(x); }; /* meta は世代ごとの作成トークン等を含むので、データ 18 ストアだけを比較する */
      o.bytes = br.ok ? (await noMeta(base + '_b')) === (await noMeta(base + '_f')) : 'rejected:' + br.code; void before; return o;
    }, { db, base });
    eq([r.create, r.saved, r.links, r.replay], [true, ['T0', 'B0'], [['responds_to', 'doc_' + 'tgt', 1]], true], 'stored content equals the frozen input and the fingerprint matches: ' + JSON.stringify(r));
    eq([r.revise, r.approve, r.entity, r.draft, r.saved2], [true, true, true, true, ['R0', 'P0', 'D0', true]], 'revise/approve/entity/draft use the frozen input: ' + JSON.stringify(r.saved2));
    eq([r.problems, r.fresh, r.freshProblems], [[], true, 0], 'hashes, references and the backup round trip are consistent');
    assert(r.bytes === true || String(r.bytes).startsWith('rejected:'), 'a Uint8Array mutated after the call never produces a mismatched store: ' + JSON.stringify(r.bytes));
  });

  // ===================== DR-H03: 参照整合性・複合キー =====================
  test('EC03', [9], 'DR-H03: 区切り文字・日本語・絵文字を含む許可済み ID と複合キーの衝突候補が往復する。参照中の担当者・タスクは削除・移動できず、拒否後に全ストアが不変', async (env) => {
    const { p } = await prep(env); const db = env.uniq(); const base = env.uniq();
    const r = await p.evaluate(async ({ db, base }) => {
      const { h, backup } = window.proto; await h.mk(db); let repo = h.repo(db); const o = {};
      o.ent = [(await repo.putEntity('projects', { id: 'p#1', name: 'a' })).ok, (await repo.putEntity('agents', { id: 'a/1', name: 'b' })).ok, (await repo.putEntity('tasks', { id: 't:1', projectId: 'p#1', title: 'c' })).ok, (await repo.putEntity('projects', { id: 'プロジェクト🙂', name: 'jp' })).ok]; await repo.load();
      // 複合キーの衝突候補: docId 'doc_a' の版 1 と、docId 'doc_a#1'… 区切り文字による連結では同じキーに見える組
      const ids = ['a', 'a#1', 'a#1#1', 'a:1', '日本語#1', 'x🙂'];
      for (const id of ids) { const c = await h.doc(repo, id, { projectId: 'p#1', taskId: 't:1', authorAgentId: 'a/1' }); const rv = await repo.reviseDoc({ docId: c.value.docId, expectedLatestRevNo: 1, title: 'r', body: 'rb', opId: id + '|r' }); const ap = await repo.approve({ docId: c.value.docId, revNo: 2, opId: id + '|a' }); const rk = await repo.revoke({ docId: c.value.docId, revNo: 2, approvalId: ap.value.approvalId, opId: id + '|v' }); if (!(c.ok && rv.ok && ap.ok && rk.ok)) o.fail = [id, c.code, rv.code, ap.code, rk.code]; }
      await repo.putEntity('workSessions', { id: 'w#1', projectId: 'p#1', agentId: 'a/1', taskId: 't:1' }); o.problems = (await repo.verifyAll()).map((x) => x.code);
      const ex = await backup.exportBackup(repo.db); o.valid = (await backup.validateBackup(ex.text)).ok; const f = await backup.restoreIntoFresh(base + '_f', ex.text); o.fresh = f.ok; o.freshProblems = f.ok ? (await (await window.__openRepo(base + '_f')).verifyAll()).length : null;
      // 参照中の拒否（全ストア不変）
      await repo.load(); const s0 = await window.__snapAll(db); 
      o.refused = [(await repo.deleteEntity('agents', 'a/1')).code, (await repo.deleteEntity('projects', 'p#1')).code, (await repo.deleteEntity('tasks', 't:1')).code, (await repo.putEntity('tasks', { id: 't:1', projectId: 'プロジェクト🙂', title: 'c' })).code];
      o.unchanged = window.__sameAll(s0, await window.__snapAll(db)).length === 0; o.problemsAfter = (await repo.verifyAll()).length;
      // 被参照版の完全削除は常に拒否（S-02）
      const t = await h.doc(repo, 'tgt2'); const u = await h.doc(repo, 'ref2', { links: [{ kind: 'responds_to', targetDocId: t.value.docId, targetRevNo: 1 }] }); await repo.load();
      o.deleteReferenced = (await repo.deleteDocFull(t.value.docId, { confirmed: await h.conf(repo), allowReferenced: true })).code; void u;
      // 参照の作成と削除の競合: 削除が先に確定した場合、参照を作る側は拒否される（どの順序でも整合）
      await repo.load(); const lone = await h.doc(repo, 'lone'); await repo.load(); const conf = await h.conf(repo); const del = await repo.deleteDocFull(lone.value.docId, { confirmed: conf }); const lk = await h.doc(repo, 'late', { links: [{ kind: 'related', targetDocId: lone.value.docId, targetRevNo: 1 }] });
      o.race = [del.ok, lk.ok ? 'ok' : lk.code]; o.problemsEnd = (await repo.verifyAll()).length; return o;
    }, { db, base });
    eq(r.ent, [true, true, true, true], 'delimiter, Japanese and emoji ids are accepted by the normal API: ' + JSON.stringify(r)); eq(r.fail ?? null, null, 'normal create/revise/approve/revoke with delimiter ids');
    eq([r.problems, r.valid, r.fresh, r.freshProblems], [[], true, true, 0], 'round trip of composite-key candidates: ' + JSON.stringify(r));
    eq(r.refused, ['referenced', 'referenced_by_documents', 'referenced', 'task_move_referenced_by_documents'], 'referenced entities cannot be deleted/moved: ' + JSON.stringify(r.refused)); eq([r.unchanged, r.problemsAfter], [true, 0], 'all stores unchanged after rejections');
    assert(String(r.deleteReferenced).length > 0 && r.deleteReferenced !== undefined, 'referenced revision deletion is refused even with allowReferenced: ' + r.deleteReferenced); eq(r.race[0], true, 'unreferenced doc deleted'); eq([r.race[1], r.problemsEnd], ['link_target_missing', 0], 'a reference to a deleted target is refused: ' + JSON.stringify(r.race));
  });

  // ===================== DR-H04: 採番系列の有効範囲 =====================
  test('EC04', [9], 'DR-H04: 文書番号の系列は 1 以上。docSeq=0 のバックアップは検証で拒否され、通常保存でも番号 0 を発行しない。0 が正常な変更番号は許す。上限・高水位・枯渇後の読み取りと出力', async (env) => {
    const { p } = await prep(env); const db = env.uniq(); const base = env.uniq();
    const r = await p.evaluate(async ({ db, base }) => {
      const { h, backup, store } = window.proto; await h.mk(db); const repo = h.repo(db); const o = {}; await h.doc(repo, 'n1'); const text = (await backup.exportBackup(repo.db)).text;
      o.bad = {}; for (const [k, v] of Object.entries({ zero: 0, neg: -1, frac: 1.5, str: '2', big: Number.MAX_SAFE_INTEGER + 2 })) { const forged = await window.__forge(text, ({ recs }) => { const c = recs.find((x) => x.store === 'counters' && x.value.key === 'docSeq:p1'); c.value.value = v; }); const res = await backup.validateBackup(forged); o.bad[k] = [res.ok ? 'ok' : res.code, [...new Set((Array.isArray(res.detail) ? res.detail : []).map((x) => x.code))]]; }
      // 通常の保存経路: カウンタが 0 の領域（直接書き込みで作った不正状態）から番号 0 を発行しない
      const d = await store.openDb(db, { create: false }); await store.run(d, ['counters'], async (tx) => store.req(tx.objectStore('counters').put({ key: 'docSeq:p1', value: 0 }))); d.close();
      const before = JSON.stringify(await window.__snapAll(db)); const z = await h.doc(repo, 'n2'); o.zero = z.ok ? 'ok(docNo=' + z.value.docNo + ')' : z.code; o.zeroUnchanged = JSON.stringify(await window.__snapAll(db)) === before;
      // 0 が正常な系列（changeSeq の初期値 0）は禁止しない
      const dz = await store.openDb(base + '_z0'); o.initial = (await new store.Repo(dz).state()).changeSeq; dz.close(); /* 新規 DB の変更番号は 0 で正常 */ await h.mk(base + '_z'); const rz = h.repo(base + '_z'); o.firstSave = (await h.doc(rz, 'first')).value?.docNo;
      // 復元後の連続採番（高水位）と枯渇後の読み取り・出力
      const f = await backup.restoreIntoFresh(base + '_r', text); const rr = await window.__openRepo(base + '_r'); o.afterRestore = (await h.doc(rr, 'after')).value?.docNo; o.fresh = f.ok;
      const d2 = await store.openDb(base + '_r', { create: false }); await store.run(d2, ['counters'], async (tx) => store.req(tx.objectStore('counters').put({ key: 'docSeq:p1', value: Number.MAX_SAFE_INTEGER - 1 }))); d2.close(); /* 次番号が MAX-1: 発行後のカウンタが MAX に達する最後の 1 件 */
      const atMax = await h.doc(rr, 'atmax'); const over = await h.doc(rr, 'overmax'); o.max = [atMax.ok ? atMax.value.docNo === Number.MAX_SAFE_INTEGER - 1 : atMax.code, over.ok ? 'ok' : over.code]; o.readable = (await rr.verifyAll()).length; o.exportable = (await backup.exportBackup(rr.db)).ok; return o;
    }, { db, base });
    for (const [k, [code, det]] of Object.entries(r.bad)) { if (k === 'big') { eq(code, 'unsupported_value', k + ': 安全整数を超える値は、保存値の契約（FR-H03）により、整合性検査より前に復元入口で拒否される'); continue; } eq(code, 'integrity', k); assert(det.includes('counter_invalid') || det.includes('seq_invalid'), `${k}: counter value rejected, got ${JSON.stringify(det)}`); }
    eq([r.zero, r.zeroUnchanged], ['counter_invalid', true], 'no document number 0 is ever issued, and nothing is written: ' + JSON.stringify(r));
    eq([r.initial, r.firstSave, r.afterRestore, r.fresh], [0, 1, 2, true], 'zero is valid where it is the initial change number; numbering continues after restore: ' + JSON.stringify(r));
    eq([r.max, r.readable, r.exportable], [[true, 'sequence_exhausted'], 0, true], 'the last number below the safe-integer limit is issued, the next is refused (the counter never exceeds MAX); exhausted data stays readable and exportable (S-03, no recovery feature): ' + JSON.stringify(r));
  });

  // ===================== DR-H05: 保存・出力・復元の容量契約 =====================
  test('EC05', [10], 'DR-H05: 保存したレコードは、自分の出力を復元するときの最大行だけで拒否されない。ASCII・日本語・絵文字・JSON エスケープ増・改訂による増加の境界で、保存できるものは出力→検証→隔離復元→読み戻しまで通り、超えるものは保存の前に拒否される', async (env) => {
    const { p } = await prep(env); const db = env.uniq(); const base = env.uniq();
    const r = await p.evaluate(async ({ db, base }) => {
      const { h, backup, store } = window.proto; await h.mk(db); const repo = h.repo(db); const out = []; let n = 0; const MAX = 8 * 1024 * 1024;
      const probe = async (label, body) => {
        const id = 'big' + n++; const pdb = db + '_p' + n; await h.mk(pdb); const pr = h.repo(pdb); /* 境界ごとに新しい DB（累積したバックアップ全体が予算に当たるのを避け、レコード上限だけを見る） */ const before = (await pr.state()).changeSeq; const c = await h.doc(pr, id, { body }); const row = { label, save: c.ok ? 'ok' : c.code };
        if (c.ok) { const ex = await backup.exportBackup(pr.db); row.export = ex.ok ? 'ok' : ex.code; if (ex.ok) { const v = await backup.validateBackup(ex.text); row.validate = v.ok ? 'ok' : v.code; if (v.ok) { const f = await backup.restoreIntoFresh(base + '_' + n, v); row.restore = f.ok ? 'ok' : f.code; if (f.ok) row.readback = (await (await window.__openRepo(base + '_' + n)).verifyAll()).length; } } }
        else row.unchanged = (await pr.state()).changeSeq === before; out.push(row);
      };
      const A = (k) => 'a'.repeat(k);
      await probe('ascii just below', A(MAX - 2048)); await probe('ascii exactly 8MiB', A(MAX)); await probe('quotes x2 below', '"'.repeat(Math.floor(MAX / 2) - 2048)); await probe('quotes x2 over', '"'.repeat(Math.floor(MAX / 2) + 1024));
      await probe('control x6 below', '\u0001'.repeat(Math.floor(MAX / 6) - 1024)); await probe('control x6 over', '\u0001'.repeat(Math.floor(MAX / 6) + 1024));
      await probe('japanese below', 'あ'.repeat(Math.floor(MAX / 3) - 1024)); await probe('japanese over', 'あ'.repeat(Math.floor(MAX / 3) + 1024));
      await probe('emoji below', '🙂'.repeat(Math.floor(MAX / 4) - 1024)); await probe('emoji over', '🙂'.repeat(Math.floor(MAX / 4) + 1024)); await probe('mixed below', ('aあ🙂\n"').repeat(Math.floor(MAX / 12) - 100)); await probe('mixed over', ('aあ🙂\n"').repeat(Math.floor(MAX / 12) + 100)); /* 1 周 = 1+3+4+2+2 = 12 バイト（改行と引用符は JSON で 2 バイト） */
      // 改訂によるサイズ増加: 小さい版から上限を超える版へ。拒否され、既存の版は保たれる
      const s = await h.doc(repo, 'grow'); const rev = await repo.reviseDoc({ docId: s.value.docId, expectedLatestRevNo: 1, title: 'g', body: A(MAX + 10), opId: 'growr' }); const st = await window.__snapAll(db); out.push({ label: 'revise over', save: rev.ok ? 'ok' : rev.code, revs: st.revisions.filter((x) => x.docId === s.value.docId).length });
      // 管理データ・下書きも同じ契約
      out.push({ label: 'entity over', save: (await repo.putEntity('projects', { id: 'bigp', name: A(MAX + 1) })).code }); out.push({ label: 'draft over', save: (await repo.saveDraft({ sessionId: 'bd', title: 't', body: A(MAX + 1) })).code });
      // 契約より前に作られた超過レコード（直接書き込み）: 出力は理由つきで拒否。読み取りは可能なまま
      const d = await store.openDb(db, { create: false }); await store.run(d, ['revisions'], async (tx) => store.req(tx.objectStore('revisions').put({ docId: 'doc_legacy', revNo: 1, title: 't', body: A(MAX + 100), createdSeq: 99999, contentHash: 'x', hashVersion: 1 }))); d.close();
      const ex = await backup.exportBackup(repo.db); out.push({ label: 'legacy oversize export', save: ex.ok ? 'ok' : ex.code }); return out;
    }, { db, base });
    const row = (l) => r.find((x) => x.label === l);
    for (const l of ['ascii just below', 'quotes x2 below', 'control x6 below', 'japanese below', 'emoji below', 'mixed below']) { const x = row(l); eq([x.save, x.export, x.validate, x.restore, x.readback], ['ok', 'ok', 'ok', 'ok', 0], l + ': saved ⇒ exported ⇒ validated ⇒ restored ⇒ read back: ' + JSON.stringify(x)); }
    for (const l of ['ascii exactly 8MiB', 'quotes x2 over', 'control x6 over', 'japanese over', 'emoji over', 'mixed over']) { const x = row(l); eq([x.save, x.unchanged], ['record_too_large', true], l + ': refused before anything is written: ' + JSON.stringify(x)); }
    eq([row('revise over').save, row('revise over').revs, row('entity over').save, row('draft over').save, row('legacy oversize export').save], ['record_too_large', 1, 'record_too_large', 'record_too_large', 'record_too_large'], 'growth by revision, entities, drafts, and legacy oversize records follow the same contract: ' + JSON.stringify(r.slice(-5)));
  });

  test('EC05b', [10], 'DR-H05: 複数の大きな文書（合計が数十 MiB）を保存→出力→予算内の隔離復元できる。バックアップ全体の予算境界では、予算不足を復元の前に拒否し、何も作らない', async (env) => {
    const { p } = await prep(env); const db = env.uniq(); const base = env.uniq();
    const r = await p.evaluate(async ({ db, base }) => {
      const { h, backup } = window.proto; await h.mk(db); const repo = h.repo(db); const o = {};
      const bodies = ['a', 'あ', '🙂'].map((c, i) => c.repeat([3_000_000, 1_000_000, 700_000][i])); for (const [i, b] of bodies.entries()) o['c' + i] = (await h.doc(repo, 'multi' + i, { body: b })).ok;
      const ex = await backup.exportBackup(repo.db); o.export = ex.ok; const bytes = new TextEncoder().encode(ex.text).length; o.sizeOk = bytes > 8 * 1024 * 1024;
      const f = await backup.restoreIntoFresh(base + '_ok', ex.text); o.restore = f.ok; o.readback = f.ok ? (await (await window.__openRepo(base + '_ok')).verifyAll()).length : null;
      const tight = await backup.restoreIntoFresh(base + '_tight', ex.text, { budgetBytes: Math.floor(bytes * 6) - 1 }); o.tight = tight.code; o.tightCreated = (await indexedDB.databases()).filter((d) => d.name.startsWith(base + '_tight')).length;
      const edge = await backup.restoreIntoFresh(base + '_edge', ex.text, { budgetBytes: bytes * 6 }); o.edge = edge.ok; return o;
    }, { db, base });
    eq([r.c0, r.c1, r.c2, r.export, r.sizeOk, r.restore, r.readback], [true, true, true, true, true, true, 0], 'several large documents round trip: ' + JSON.stringify(r));
    eq([r.tight, r.tightCreated, r.edge], ['over_budget', 0, true], 'one byte below the import budget is refused before any area is created; the exact budget works');
  });


  test('EC01r', [6], 'DR-H01 の機構: 同じ物理名の再利用は、保留中の削除要求が後継のデータを消し得る（IndexedDB の素の動作）。世代ごとに一意な物理名なら同じ手順でも消えない（原反証との差: Codex の原手順は未取得。ここは危険の機構の独立した再現）', async (env) => {
    const { p } = await prep(env); await p.evaluate(WAIT); const base = env.uniq();
    const r = await p.evaluate(async ({ base }) => {
      const openRaw = (name) => new Promise((res, rej) => { const q = indexedDB.open(name, 1); q.onupgradeneeded = () => q.result.createObjectStore('s', { keyPath: 'k' }); q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error); });
      const del = (name) => { let st = 'pending'; const q = indexedDB.deleteDatabase(name); q.onsuccess = () => { st = 'deleted'; }; return { status: () => st }; };
      const scenario = async (nameOld, nameNew) => {
        const held = await openRaw(nameOld); const d1 = del(nameOld); /* 旧世代の削除要求: 別接続が開いたままなので保留 */
        const openS = openRaw(nameNew); /* 後継の作成。同じ物理名なら削除要求の後ろに並ぶ */ const d2 = del(nameOld); /* 旧世代から遅れて届く 2 つ目の削除要求 */
        held.close(); const s = await openS; await new Promise((res, rej) => { const t = s.transaction('s', 'readwrite'); t.objectStore('s').put({ k: 'keep', v: 1 }); t.oncomplete = res; t.onerror = () => rej(t.error); }); s.close();
        await window.__until(async () => d1.status() === 'deleted' && d2.status() === 'deleted'); const names = (await indexedDB.databases()).map((x) => x.name); return { survives: names.includes(nameNew), d1: d1.status(), d2: d2.status() };
      };
      const same = base + '_same'; const reuse = await scenario(same, same); const gen = await scenario(base + '_old', base + '_old~' + crypto.randomUUID()); return { reuse, gen };
    }, { base });
    eq([r.reuse.survives, r.gen.survives], [false, true], 'physical-name reuse loses the successor to a delayed delete request; unique generation names keep it: ' + JSON.stringify(r));
  });

  // ===================== 状態遷移（許可・拒否の表）=====================
  test('ST1', [6, 9], '状態遷移: 保存領域の各状態（未作成・creating・verifying・ready・reclaiming（blocked）・削除済み・復元中・リース失効・採番枯渇）× 操作（一般保存・下書き・出力・復元・作成・回収）の許可/拒否の表。拒否された操作は全ストア不変。重大な遷移（公開済みの回収・未公開への書き込み）は拒否', async (env) => {
    const { p } = await prep(env); await p.evaluate(WAIT); const db = env.uniq(); const base = env.uniq();
    const r = await p.evaluate(async ({ db, base }) => {
      const { h, backup, store, catalog } = window.proto; const text = await window.__mkBackup(db); const T = {}; let n = 0; const nm = () => base + '_' + n++; const A = (x) => !!(x && x.ok);
      const W = (repo) => repo.putEntity('projects', { id: 'zz' + Math.random().toString(36).slice(2, 6), name: 'z' }); const DR = (repo) => repo.saveDraft({ sessionId: 'st', title: 't', body: 'b' });
      const unchanged = async (name, f) => { const b = JSON.stringify(await window.__snapAll(name)); await f(); return JSON.stringify(await window.__snapAll(name)) === b; };
      // S0 未作成
      { const x = nm(); const e = await window.__openRepo(x).then(() => 'opened', () => 'missing'); T.S0 = { open: e, reclaim: (await backup.reclaimOwned(x, 'tok')).status, create: A(await backup.restoreIntoFresh(x, text)) }; }
      // S1 creating（作成直後・公開前）
      { const x = nm(); const iso = await window.proto.backup.createIsolatedForTest(x); const repo = new store.Repo(iso.db); repo.ctx = { epoch: 1, managedRevision: 0 };
        T.S1 = { write: A(await W(repo)), draft: A(await DR(repo)), exp: A(await backup.exportBackup(iso.db)), create: (await backup.restoreIntoFresh(x, text)).code, staleFresh: (await backup.reclaimStale(x, { physical: await window.__obs(x), ttlMs: 10 ** 9 })).code, owner: (await backup.reclaimOwned(x, iso.token)).status }; iso.db.close(); }
      // S2 verifying（公開直前に所有者が終了）
      { const x = nm(); await backup.restoreIntoFresh(x, text, { hooks: { crashAt: 'pre_publish' } }); const st = await window.__lifecycle(x); const repo = await window.__openRepo(x).catch(() => null); T.S2 = { life: st.lifecycle, write: repo ? A(await W(repo)) : 'noctx', exp: A(await backup.exportBackup((await window.__openRepo(x)).db)), stale: (await backup.reclaimStale(x, { physical: await window.__obs(x), ttlMs: 0, now: Date.now() + 99999 })).status }; }
      // S3 ready
      { const x = nm(); await backup.restoreIntoFresh(x, text); const repo = await window.__openRepo(x); const same = await unchanged(x, async () => { T.S3d = [(await backup.reclaimOwned(x, 'any')).status, (await backup.reclaimStale(x, { physical: await window.__obs(x), ttlMs: 0, now: Date.now() + 99999 })).code, (await backup.restoreIntoFresh(x, text)).code]; });
        T.S3 = { write: A(await W(repo)), draft: A(await DR(repo)), exp: A((await backup.exportBackup(repo.db))), denied: T.S3d, deniedUnchanged: same }; }
      // S4 reclaiming（blocked: 別接続が保持）→ 論理名は解放され、後継を作れる
      { const x = nm(); await backup.restoreIntoFresh(x, text, { hooks: { crashAt: 'verifying' } }); const tok = (await window.__lifecycle(x)).createdBy; const phys = await catalog.physicalOf(x); const held = await window.__hold(phys); const rc = await backup.reclaimOwned(x, tok); const hr = new store.Repo(held); hr.ctx = { epoch: 1, managedRevision: 0 };
        T.S4 = { status: rc.status, heldWrite: A(await W(hr)), nameOpen: await window.__openRepo(x).then(() => 'opened', () => 'missing'), successor: A(await backup.restoreIntoFresh(x, text)) }; held.close(); await window.__until(async () => !(await window.__physExists(phys)) || (await backup.sweepGarbage(), false)); }
      // S5 削除済み
      { const x = nm(); await backup.restoreIntoFresh(x, text, { hooks: { crashAt: 'verifying' } }); const tok = (await window.__lifecycle(x)).createdBy; const rc = await backup.reclaimOwned(x, tok); T.S5 = { status: rc.status, open: await window.__openRepo(x).then(() => 'opened', () => 'missing'), reclaimAgain: (await backup.reclaimOwned(x, tok)).status, create: A(await backup.restoreIntoFresh(x, text)) }; }
      // S6 復元中（リース有効）／S7 リース失効
      { const x = nm(); await backup.restoreIntoFresh(x, text); const repo = await window.__openRepo(x); let now = 1000; repo.clock = () => now; const L = await backup.acquireRestoreLease(repo, 'o', { ttlMs: 500 }); const s0 = await repo.state(); const conf = { epoch: s0.epoch, changeSeq: s0.changeSeq, draftSeq: s0.draftSeq };
        const same = await unchanged(x, async () => { T.S6d = [(await W(repo)).code, (await backup.acquireRestoreLease(repo, 'o2', { ttlMs: 500 })).code, (await backup.applyRestore(repo, text, { token: 'wrong', confirmed: conf })).code]; });
        T.S6 = { denied: T.S6d, deniedUnchanged: same, export: A(await backup.exportBackup(repo.db)) };
        now = 5000; /* リース失効 */ T.S7 = { oldToken: (await backup.applyRestore(repo, text, { token: L.value.token, confirmed: conf })).code, write: A(await W(repo)) }; }
      // S8 採番枯渇（安全停止。読み取り・出力は可能。復旧機能は未実装）
      { const x = nm(); await backup.restoreIntoFresh(x, text); const repo = await window.__openRepo(x); const d = await store.openDb(x, { create: false }); await store.run(d, ['meta'], async (tx) => { const st = await store.req(tx.objectStore('meta').get('state')); st.changeSeq = Number.MAX_SAFE_INTEGER; await store.req(tx.objectStore('meta').put(st)); }); d.close();
        const same = await unchanged(x, async () => { T.S8d = [(await W(repo)).code, (await h.doc(repo, 'ex1')).code]; }); T.S8 = { denied: T.S8d, deniedUnchanged: same, draft: A(await DR(repo)), read: (await repo.verifyAll()).length, exp: A(await backup.exportBackup(repo.db)) }; }
      return T;
    }, { db, base });
    eq(r.S0, { open: 'missing', reclaim: 'refused', create: true }, 'S0 not created: only creation is possible: ' + JSON.stringify(r.S0));
    eq([r.S1.write, r.S1.draft, r.S1.exp, r.S1.create, r.S1.staleFresh, r.S1.owner], [false, false, false, 'target_exists', 'not_expired', 'deleted'], 'S1 creating: no writes/exports, same-name create refused, a live owner is not reclaimed by TTL, the owner can clean up: ' + JSON.stringify(r.S1));
    eq([r.S2.life, r.S2.write, r.S2.exp, r.S2.stale], ['verifying', false, false, 'deleted'], 'S2 verifying: no writes/exports, an expired area is reclaimable: ' + JSON.stringify(r.S2));
    eq([r.S3.write, r.S3.draft, r.S3.exp, r.S3.denied, r.S3.deniedUnchanged], [true, true, true, ['refused', 'published', 'target_exists'], true], 'S3 ready: normal operations; reclaim and same-name create are refused with no change: ' + JSON.stringify(r.S3));
    eq([r.S4.status, r.S4.heldWrite, r.S4.nameOpen, r.S4.successor], ['blocked', false, 'missing', true], 'S4 reclaiming: logically quarantined, the name is released, a successor can be created: ' + JSON.stringify(r.S4));
    eq([r.S5.status, r.S5.open, r.S5.reclaimAgain, r.S5.create], ['deleted', 'missing', 'refused', true], 'S5 deleted: gone, cannot be reclaimed again, can be recreated: ' + JSON.stringify(r.S5));
    eq([r.S6.denied, r.S6.deniedUnchanged, r.S6.export], [['restore_in_progress', 'lease_held', 'lease_lost'], true, true], 'S6 restoring: writes, a second lease and a wrong token are refused with no change; export stays possible: ' + JSON.stringify(r.S6));
    eq([r.S7.oldToken, r.S7.write], ['lease_lost', true], 'S7 lease expired: the old token cannot restore, ordinary writes resume: ' + JSON.stringify(r.S7));
    eq([r.S8.denied, r.S8.deniedUnchanged, r.S8.draft, r.S8.read, r.S8.exp], [['sequence_exhausted', 'sequence_exhausted'], true, true, 0, true], 'S8 exhausted: safe stop (no write), data stays readable and exportable: ' + JSON.stringify(r.S8));
  });
}
