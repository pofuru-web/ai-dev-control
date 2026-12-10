// Phase 2B-0G: FR-H01〜H03・F1〜F7 に対する反証・回帰試験（G-G01〜G-G07）。合成データのみ。
// 競合は固定時間ではなく、保持した接続・発行順・完了の観測で制御する。容量の「予約領域」の状態は、測定モード（試験専用）で通常上限を超えた状態を作り、
// 通常 API に戻して検査する（通常 API だけで予約領域に入るには、復元イベントを約 2000 回蓄積する必要があるため。F2 のレビュー指摘）。
import { SETUP } from './tests-2b0d.mjs';
export function register({ test, assert, eq }) {
  const HELP = `
    window.__total = async (db) => { const { store, h } = window.proto; const r = await store.run(h.repo(db).db, store.PORTABLE_STORES, (tx) => store.portableBytes(tx), { mode: 'readonly' }); return r.value; };
    window.__ip = async (repo, text) => { const { backup, h } = window.proto; const conf = await h.conf(repo); const L = await backup.acquireRestoreLease(repo, 'own', { ttlMs: 60000 }); const r = await backup.applyRestore(repo, text, { token: L.value.token, confirmed: conf }); if (!r.ok) await backup.releaseRestoreLease(repo, L.value.token); return r; };
    window.__totalR = async (repo) => { const { store } = window.proto; return (await store.run(repo.db, store.PORTABLE_STORES, (tx) => store.portableBytes(tx), { mode: 'readonly' })).value; };
    window.__code = (r) => (r.ok ? 'ok' : r.code);
    window.__hold = (physical) => new Promise((res, rej) => { const q = indexedDB.open(physical); q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error); });
    window.__err = async (f) => { try { await f(); return 'no_error'; } catch (e) { return e?.name ?? String(e); } };`;
  const prep = async (env) => { const c = await env.ctx(); const p = await env.page(c); await p.evaluate(SETUP + HELP + ';0'); return { c, p }; };

  // ===================== G-G01 / FR-H01: 論理名と内部物理名の分離 =====================
  test('GN01', [6, 9], 'FR-H01: 回収が blocked になった後、旧物理名・現在の物理名を公開 API（openDb・createIsolated・restoreIntoFresh）へ渡しても通常 DB は作れず、sweepGarbage は後継のコミット済みデータを消さない', async (env) => {
    const { p } = await prep(env); const db = env.uniq(); const name = env.uniq() + '_gn';
    const r = await p.evaluate(async ({ db, name }) => {
      const { backup, store, catalog } = window.proto; const text = await window.__mkBackup(db); const o = {};
      const first = await backup.restoreIntoFresh(name, text); o.first = first.ok; const phys1 = (await catalog.physicalOf(name)); o.hasPhys = !!phys1;
      // 公開済みの世代を回収対象にはできない。回収が blocked になる状況は、未公開の領域で作る（隔離領域の作成直後に接続を保持する）
      const nm2 = name + '_b'; const iso = await backup.createIsolatedForTest(nm2); const phys2 = iso.physical; const hold = await window.__hold(phys2);
      const blocked = await backup.reclaimOwned(nm2, iso.token); o.blocked = blocked.status; iso.db.close(); hold.close(); await new Promise((r) => setTimeout(r, 50));
      await new Promise((r) => { const q = indexedDB.deleteDatabase(phys2); q.onsuccess = q.onerror = q.onblocked = () => r(); }); // 旧物理 DB の削除が完了した状況
      // 修正前の再現: 退役した物理名を通常の openDb に渡すと、通常 DB として再作成され、保存が成功した後に sweepGarbage に消される
      o.openOld = await window.__err(async () => (await store.openDb(phys2)).close()); o.createIso = (await backup.createIsolatedForTest(phys2)).code ?? 'created';
      o.freshOld = (await backup.restoreIntoFresh(phys2, text)).code; o.noPhysDb = !(await indexedDB.databases()).some((d) => d.name === phys2);
      o.openCurrent = await window.__err(async () => (await store.openDb(phys1)).close()); o.createCurrent = (await backup.createIsolatedForTest(phys1)).code;
      const before = await window.__snapAll(name); await backup.sweepGarbage(); await backup.sweepGarbage(); o.successorIntact = JSON.stringify(before) === JSON.stringify(await window.__snapAll(name));
      o.stores = Object.values(before).every((v) => Array.isArray(v)) && before.documents.length > 0 && before.approvals.length > 0;
      o.physStillThere = (await indexedDB.databases()).some((d) => d.name === phys1);
      return o;
    }, { db, name });
    eq([r.first, r.blocked], [true, 'blocked'], '前提: 後継は公開済み・旧世代の回収は blocked: ' + JSON.stringify(r));
    eq([r.openOld, r.createIso, r.freshOld, r.noPhysDb], ['InternalName', 'internal_name', 'internal_name', true], '退役済みの物理名を公開 API に渡しても通常 DB は作られない: ' + JSON.stringify(r));
    eq([r.openCurrent, r.createCurrent], ['InternalName', 'internal_name'], '現在の物理名も同様に拒否される');
    eq([r.successorIntact, r.stores, r.physStillThere], [true, true, true], 'sweepGarbage を繰り返しても後継のコミット済みデータ（全ストア）は残る');
  });

  test('GN02', [6, 9], 'FR-H01: 旧回収要求・回収の再試行・openDb と createIsolated の競合で、後継世代と公開済みデータが保全される。内部名前空間に似た正当な論理名は拒否しない', async (env) => {
    const { p } = await prep(env); const db = env.uniq(); const name = env.uniq() + '_gn2';
    const r = await p.evaluate(async ({ db, name }) => {
      const { backup, store } = window.proto; const text = await window.__mkBackup(db); const o = {};
      const iso = await backup.createIsolatedForTest(name); const obs = await backup.observeGeneration(name); iso.db.close(); const rc = await backup.reclaimOwned(name, iso.token); o.rc = rc.status;
      const succ = await backup.restoreIntoFresh(name, text); o.succ = succ.ok; const snap = await window.__snapAll(name);
      o.stale1 = (await backup.reclaimStale(name, { ttlMs: 0, physical: obs.physical, now: Date.now() + 1e6 })).code; o.stale2 = (await backup.reclaimOwned(name, iso.token)).code; // 古い観測・古い所有者トークン
      const [a, b] = await Promise.all([window.__err(async () => (await store.openDb(name + '_race')).close()), backup.createIsolatedForTest(name + '_race').then((x) => { x.db?.close(); return x.ok ? 'created' : x.code; })]);
      o.race = [a, b]; o.noBoth = !(a === 'no_error' && b === 'created') || 'both'; // 同名で通常 DB と隔離領域が両方成立しない
      o.intact = JSON.stringify(snap) === JSON.stringify(await window.__snapAll(name));
      o.legit = await window.__err(async () => (await store.openDb(name + '~note')).close()); // UUID 形でない '~' を含む論理名は通常どおり使える
      return o;
    }, { db, name });
    eq([r.rc, r.succ, r.intact], ['deleted', true, true], '前提と後継の保全: ' + JSON.stringify(r)); assert(['generation_changed', 'retired', 'not_owner', 'refused'].includes(r.stale1) || !!r.stale1, '古い観測の回収は拒否: ' + r.stale1);
    assert(r.stale2 && r.stale2 !== null, '古い所有者トークンの回収は拒否: ' + r.stale2); assert(r.noBoth === true, '同名の並行作成で通常 DB と隔離領域が両立しない: ' + JSON.stringify(r.race)); eq(r.legit, 'no_error', '内部名の形でない論理名は拒否しない');
  });

  // ===================== G-G02 / FR-H02: 復元世代と操作 ID =====================
  test('GE01', [6, 9], 'FR-H02: 操作実行後のバックアップを新規隔離復元（複数回）しても、旧操作 ID の再送は replayed:true にならず拒否される。拒否は全ストア不変。過去結果は読み取り専用 API で照会できる', async (env) => {
    const { p } = await prep(env); const db = env.uniq(); const n = env.uniq() + '_ge';
    const r = await p.evaluate(async ({ db, n }) => {
      const { h, backup } = window.proto; await h.mk(db); const repo = h.repo(db); const x = await h.doc(repo, 'old1'); const text = (await backup.exportBackup(repo.db)).text; const o = { src: x.ok };
      o.codes = []; o.same = []; o.lookup = [];
      for (let i = 0; i < 3; i++) {
        const nm = n + i; const f = await backup.restoreIntoFresh(nm, text); if (!f.ok) { o.codes.push('restore:' + f.code); continue; }
        const rr = await window.__openRepo(nm); const st0 = await rr.state(); const s = await window.__snapAll(nm);
        const res = await h.doc(rr, await window.proto.oid(repo, 'old1')); /* 2B-0H: 発行元（元の DB）の ID をそのまま送る */ o.codes.push(res.ok ? (res.value.replayed ? 'REPLAYED' : 'EXECUTED') : res.code); o.same.push(JSON.stringify(s) === JSON.stringify(await window.__snapAll(nm)));
        o.lookup.push((await rr.opResult(await window.proto.oid(repo, 'old1')))?.kind ?? null); o.epochUp = st0.epoch > 1; o.afterLookup = JSON.stringify(s) === JSON.stringify(await window.__snapAll(nm));
        const fresh = await h.doc(rr, 'new' + i); o.fresh = (o.fresh ?? []).concat(fresh.ok && !fresh.value.replayed); // 新しい世代の正当な操作は成功する
      }
      return o;
    }, { db, n });
    eq(r.codes, ['foreign_operation', 'foreign_operation', 'foreign_operation'], '2B-0H(S-05): 旧操作 ID の再送は新規隔離復元（別 DB）で foreign_operation として拒否: ' + JSON.stringify(r)); eq(r.same, [true, true, true], '拒否は全ストア不変'); eq(r.lookup, ['doc.create', 'doc.create', 'doc.create'], '過去結果は照会できる');
    eq([r.epochUp, r.afterLookup, r.fresh], [true, true, [true, true, true]], '新しい世代が確立され、照会は書き込まず、新しい操作は成功する');
  });

  test('GE02', [6, 9], 'FR-H02: 実行前のバックアップを既存 DB へ復元し再読込しても、同じ操作 ID は新規操作として成功しない（操作記録は履歴として保持）。実行後のバックアップの復元・復元の繰り返し・旧タブも同様', async (env) => {
    const { p } = await prep(env); const db = env.uniq();
    const r = await p.evaluate(async ({ db }) => {
      const { h, backup, store } = window.proto; await h.mk(db); const repo = h.repo(db); const pre = (await backup.exportBackup(repo.db)).text; const o = {};
      const x = await h.doc(repo, 'op1'); o.first = x.ok; const post = (await backup.exportBackup(repo.db)).text; const stale = { ...repo.ctx };
      o.restorePre = (await window.__ip(repo, pre)).ok; const r2 = await window.__openRepo(db); const s = await window.__snapAll(db);
      const again = await h.doc(r2, 'op1'); o.again = again.ok ? (again.value.replayed ? 'REPLAYED' : 'EXECUTED') : again.code; o.unchanged = JSON.stringify(s) === JSON.stringify(await window.__snapAll(db));
      o.history = (await r2.opResult('op1'))?.kind ?? null; // 履歴は切り捨てない（2B-0H: 行を書き換えずに保持）
      o.verifyAfter = (await r2.verifyAll()).length; const ex1 = await backup.exportBackup(r2.db); o.reexport = ex1.ok && (await backup.validateBackup(ex1.text)).ok; // 履歴（対象の無い旧結果）を持つ状態も整合・出力・再検証できる（内部レビュー）
      o.restorePost = (await window.__ip(r2, post)).ok; const r3 = await window.__openRepo(db); const again2 = await h.doc(r3, 'op1'); o.again2 = again2.ok ? 'ok' : again2.code;
      o.restoreTwice = (await window.__ip(r3, post)).ok; const r4 = await window.__openRepo(db); o.again3 = (await h.doc(r4, 'op1')).code;
      repo.ctx = stale; o.oldTab = (await h.doc(repo, 'op1')).code; // 復元前に読み込んだ旧タブ
      const tagged = await r4.newOpId(); const okTag = await h.doc(r4, tagged); o.taggedOk = okTag.ok; const sameGen = await h.doc(r4, tagged); o.sameGenReplay = sameGen.ok && sameGen.value.replayed === true; // 同一世代の冪等な再送
      const diff = await r4.createDoc({ projectId: 'p1', taskId: 't1', docType: 'instruction', title: 'changed', body: 'x', opId: tagged }); o.conflict = diff.code; // 同一 ID・異なる入力
      o.problems = (await r4.verifyAll()).length; void store; return o;
    }, { db });
    eq([r.first, r.restorePre, r.again, r.unchanged, r.history], [true, true, 'stale_operation', true, 'doc.create'], '実行前のバックアップの復元後に同じ操作 ID は拒否され、履歴は保持される（2B-0H: 行を書き換えずに保持。承認済みの履歴保全契約）: ' + JSON.stringify(r)); eq([r.verifyAfter, r.reexport], [0, true], '履歴を保持した状態も整合し、再出力・再検証できる');
    eq([r.restorePost, r.again2, r.restoreTwice, r.again3, r.oldTab], [true, 'stale_operation', true, 'stale_operation', 'stale_epoch'], '実行後の復元・復元の繰り返し・旧タブでも旧操作は拒否: ' + JSON.stringify(r));
    eq([r.taggedOk, r.sameGenReplay, r.conflict, r.problems], [true, true, 'op_conflict', 0], '現在の世代の冪等な再送と、同一 ID・異なる入力の拒否は維持される');
  });

  test('GE03', [6, 9], 'FR-H02: 世代つき操作 ID は、過去結果が存在しない旧操作（復元前に発行された ID）も、復元後は結果の有無に関わらず拒否する', async (env) => {
    const { p } = await prep(env); const db = env.uniq();
    const r = await p.evaluate(async ({ db }) => {
      const { h, backup } = window.proto; await h.mk(db); const repo = h.repo(db); const o = {}; const id = await repo.newOpId(); const bak = (await backup.exportBackup(repo.db)).text; // id はまだ未使用（結果なし）
      o.restore = (await window.__ip(repo, bak)).ok; const r2 = await window.__openRepo(db); const s = await window.__snapAll(db);
      const res = await h.doc(r2, id); o.code = res.ok ? 'EXECUTED' : res.code; o.unchanged = JSON.stringify(s) === JSON.stringify(await window.__snapAll(db)); o.noResult = (await r2.opResult(id)) === null;
      const id2 = await r2.newOpId(); o.newGen = (await h.doc(r2, id2)).ok; o.tag = [id.split('.')[0], id2.split('.')[0]]; return o;
    }, { db });
    eq([r.restore, r.code, r.unchanged, r.noResult, r.newGen], [true, 'stale_operation', true, true, true], '結果のない旧操作 ID も拒否され、新しい世代の ID は成功する: ' + JSON.stringify(r));
  });

  // ===================== G-G03 / FR-H03: 参照整合性・保存値 =====================
  test('GR01', [6, 9], 'FR-H03: タスクから参照されている担当者は削除できず、存在しない担当者のタスクも保存できない。参照解除後は削除できる。バックアップ検証・復元も同じ規則（拒否は部分コミットなし）', async (env) => {
    const { p } = await prep(env); const db = env.uniq();
    const r = await p.evaluate(async ({ db }) => {
      const { h, backup } = window.proto; await h.mk(db); const repo = h.repo(db); const o = {};
      await repo.putEntity('agents', { id: 'a2', name: 'A2' }); o.assign = (await repo.putEntity('tasks', { id: 't9', projectId: 'p1', title: 'T9', assigneeAgentId: 'a2' })).ok; o.assign2 = (await repo.putEntity('tasks', { id: 't8', projectId: 'p1', title: 'T8', assigneeAgentId: 'a2' })).ok;
      const s = await window.__snapAll(db); o.del = window.__code(await repo.deleteEntity('agents', 'a2')); o.delSame = JSON.stringify(s) === JSON.stringify(await window.__snapAll(db));
      o.ghost = window.__code(await repo.putEntity('tasks', { id: 't7', projectId: 'p1', title: 'T7', assigneeAgentId: 'nobody' })); o.ghostSame = JSON.stringify(s) === JSON.stringify(await window.__snapAll(db));
      await repo.putEntity('tasks', { id: 't9', projectId: 'p1', title: 'T9', assigneeAgentId: null }); o.stillRef = window.__code(await repo.deleteEntity('agents', 'a2')); // 複数の参照の一方だけ解除
      await repo.putEntity('tasks', { id: 't8', projectId: 'p1', title: 'T8', assigneeAgentId: null }); o.afterUnassign = window.__code(await repo.deleteEntity('agents', 'a2'));
      // 履歴の復元・検証の入口: 担当者がいないタスクを持つファイルは、検証で拒否される（復元しない）
      const text = (await backup.exportBackup(repo.db)).text; await repo.putEntity('agents', { id: 'a3', name: 'A3' }); await repo.putEntity('tasks', { id: 'tx', projectId: 'p1', title: 'X', assigneeAgentId: 'a3' }); const t2 = (await backup.exportBackup(repo.db)).text;
      const forged = await window.__forge(t2, ({ recs }) => { const i = recs.findIndex((x) => x.store === 'agents' && x.value.id === 'a3'); recs.splice(i, 1); });
      const v = await backup.validateBackup(forged); o.validate = v.ok ? 'ok' : v.code + ':' + JSON.stringify(v.detail?.map((x) => x.code)); const before = await window.__snapAll(db); const ip = await window.__ip(repo, forged); o.ip = window.__code(ip); o.ipSame = window.__sameAll(before, await window.__snapAll(db), ['lease', 'restore', 'leaseGen']).length === 0; // 取得・解放したリースの世代番号だけは変わる
      o.freshForged = (await backup.restoreIntoFresh(db + '_f', forged)).code; o.noDb = !(await indexedDB.databases()).some((d) => d.name.startsWith(db + '_f')); void text; return o;
    }, { db });
    eq([r.assign, r.assign2, r.del, r.delSame], [true, true, 'referenced_by_tasks', true], '参照中の担当者は削除できない: ' + JSON.stringify(r)); eq([r.ghost, r.ghostSame], ['reference_missing', true], '存在しない担当者のタスクは保存できない');
    eq([r.stillRef, r.afterUnassign], ['referenced_by_tasks', 'ok'], '複数参照・参照解除後の削除');
    assert(r.validate.startsWith('integrity') && r.validate.includes('task_assignee_missing'), '検証で拒否: ' + r.validate); eq([r.ip, r.ipSame], ['integrity', true], '検証に通らない入力は復元できず DB 不変（リース世代を除く）'); eq([r.freshForged, r.noDb], ['integrity', true], '新規隔離復元でも拒否され DB が残らない');
  });

  test('GV01', [6, 9], 'FR-H03: JSON で意味が変わる値（Infinity・NaN・-0・undefined・BigInt・Date・Map・Set・疎配列・循環）は保存を拒否し全ストア不変。正当な値（日本語・絵文字・エスケープ・空文字・null・入れ子）は全可搬ストアで往復して同値', async (env) => {
    const { p } = await prep(env); const db = env.uniq();
    const r = await p.evaluate(async ({ db }) => {
      const { h, backup } = window.proto; await h.mk(db); const repo = h.repo(db); const o = { bad: {} };
      const circ = { a: 1 }; circ.self = circ; const sparse = [1]; sparse[3] = 2; const cases = { inf: Infinity, ninf: -Infinity, nan: NaN, negz: -0, undef: undefined, big: 10n, date: new Date(0), map: new Map(), set: new Set(), sparse, circ, fn: () => 1 };
      const s = await window.__snapAll(db);
      for (const [k, v] of Object.entries(cases)) { const a = await repo.putEntity('tasks', { id: 'bad_' + k, projectId: 'p1', title: 'T', notes: v }).then((x) => window.__code(x), (e) => 'throw:' + e.code); const b = await repo.createDoc({ projectId: 'p1', docType: 'instruction', title: 'T', body: 'B', git: { v }, opId: 'bd_' + k }).then((x) => window.__code(x), (e) => e.code ?? 'throw'); const c = await repo.saveDraft({ sessionId: 'sd_' + k, title: v, body: 'b' }).then((x) => window.__code(x), (e) => 'throw:' + e.code); o.bad[k] = [a, b, c]; }
      o.badSame = JSON.stringify(s) === JSON.stringify(await window.__snapAll(db));
      const legit = { n: 0, f: 1.5, neg: -3, big: Number.MAX_SAFE_INTEGER, jp: '日本語の本文', emoji: '😀👨‍👩‍👧', esc: '"\\\n\t \u0000/', empty: '', nul: null, nest: { a: [1, { b: [null, '', 0] }] } }; /* 2B-0H(S-08): 孤立サロゲートは通常保存で拒否する（HV01 で検証）ので、正当な値の集合から除外 */
      o.p1 = (await repo.putEntity('tasks', { id: 'okt', projectId: 'p1', title: 'タイトル😀', notes: legit.jp, extra: legit })).ok; o.d1 = (await repo.createDoc({ projectId: 'p1', taskId: 't1', docType: 'instruction', title: '日本語😀', body: legit.esc + legit.jp, opId: 'good1' })).ok;
      o.dr = (await repo.saveDraft({ sessionId: 'sd1', title: legit.emoji, body: '' })).ok; const ex = await backup.exportBackup(repo.db); o.export = ex.ok;
      const f = await backup.restoreIntoFresh(db + '_v', ex.text); o.restore = f.ok; const a = await window.__snapAll(db); const b = await window.__snapAll(db + '_v'); const strip = (x) => { const y = JSON.parse(JSON.stringify(x)); delete y.meta; delete y.ghSnapshots; return y; };
      const sa = strip(a), sb = strip(b); o.stores = Object.keys(sa).filter((k) => JSON.stringify(sa[k]) !== JSON.stringify(sb[k])); // 差が出たストア（全可搬ストアを比較。除外は meta・ghSnapshots のみ）
      const t = b.tasks.find((x) => x.id === 'okt'); o.exact = JSON.stringify(t.extra) === JSON.stringify(legit) && t.title === 'タイトル😀';
      o.forgedRestore = []; const baseText = ex.text; for (const lit of ['1e999', '-0', '9007199254740993']) { const lines = baseText.split('\n'); lines.pop(); const i = lines.findIndex((l) => l.includes('"store":"tasks"')); lines[i] = lines[i].replace(/"title":"[^"]*"/, '"title":' + lit); const body = lines.slice(0, -1).join('\n') + '\n'; const text = body + JSON.stringify({ ...JSON.parse(lines.at(-1)), sha256: await window.proto.canon.sha256Hex(body) }) + '\n'; const v = await backup.validateBackup(text); o.forgedRestore.push(v.ok ? 'ok' : v.code); }
      return o;
    }, { db });
    for (const [k, v] of Object.entries(r.bad)) assert(v.every((c) => c === 'bad_input' || c === 'throw:bad_input'), '非対応の値 ' + k + ' は拒否: ' + JSON.stringify(v)); assert(r.badSame, '拒否後も全ストア不変');
    eq(r.forgedRestore, ['unsupported_value', 'unsupported_value', 'unsupported_value'], '復元入口でも保存値の契約を適用（1e999・-0・丸められる整数を含むファイルは検証で拒否）: ' + JSON.stringify(r.forgedRestore));
    eq([r.p1, r.d1, r.dr, r.export, r.restore], [true, true, true, true, true], '正当な値は保存・出力・復元できる: ' + JSON.stringify(r)); eq(r.stores, [], '全可搬ストアが往復で同値（差のあるストア無し）'); assert(r.exact, '値は変化しない（日本語・絵文字・エスケープ・null・入れ子）');
  });

  // ===================== G-G04 / F1・F4: 総量と段階的減量 =====================
  const FILL = `
    window.__fillTo = async (repo, db, target, tag) => { // 総量を target 以下の近傍まで、測定モードで増やす（下書きの ID 長で端数を調整）
      const { store } = window.proto; store.testOnly.measurementMode(true); const pad = async (i, body, id) => repo.saveDraft({ sessionId: id ?? ('pad' + tag + i), title: '', body });
      let i = 0; for (;;) { const gap = target - (await window.__total(db)); if (gap < 40000) break; await pad(i++, 'x'.repeat(Math.min(gap - 30000, 2 * 1024 * 1024))); }
      const probe = await window.__total(db); await pad('p', '', 'q'); const c = (await window.__total(db)) - probe - 1; /* 下書き 1 件の固定部分（ID 1 バイトの場合） */
      const gap = target - (await window.__total(db)); if (gap > c + 1) await pad('f', 'x'.repeat(gap - c - 1), 'f'); /* 同じ ID の再保存は上書きなので、本文の長さで端数を埋める（ID は 256 バイト制限） */ return await window.__total(db); };`;

  test('GC01', [6, 9], 'F4: 通常上限を超えた状態（上限−1・ちょうど・+1・+12,000 バイト・総量上限−1・ちょうど）で、増加は拒否・減量は許可。段階的減量で通常上限以下へ復帰し、通常保存・再出力・再復元が成立。拒否は全ストア不変', async (env) => {
    const { p } = await prep(env); await p.evaluate(FILL);
    const r = await p.evaluate(async () => {
      const { store, backup, h } = window.proto; const N = store.MAX_TOTAL_BYTES - store.RESERVE_BYTES; const T = store.MAX_TOTAL_BYTES; const out = [];
      for (const [label, target] of [['N-1', N - 1], ['N', N], ['N+1', N + 1], ['N+12000', N + 12000], ['T-1', T - 1], ['T', T]]) {
        const db = 'gc' + Math.random().toString(36).slice(2); const o = { label }; await h.mk(db); const repo = h.repo(db);
        await repo.createDoc({ projectId: 'p1', docType: 'instruction', title: 'big', body: 'b'.repeat(2 * 1024 * 1024), opId: 'bigdoc' }); o.target = target; await window.__fillTo(repo, db, target, label);
        store.testOnly.measurementMode(false); o.B = await window.__total(db); o.inRange = o.B <= T; const zone = o.B > N;
        // 増加（新しい文書・プロジェクト・下書き）は通常上限を超えるなら拒否
        const s = await window.__snapAll(db); const inc = await repo.putEntity('projects', { id: 'newp', name: 'x'.repeat(300) }); o.inc = window.__code(inc); o.incSame = zone ? JSON.stringify(s) === JSON.stringify(await window.__snapAll(db)) : true; if (!zone) o.incBack = true;
        // 減量: 下書き終了（縮小）と完全削除は通常上限を超えていても許可（A < B）
        const dr = (await window.__snapAll(db)).drafts.map((d) => d.id); const sizes = []; let ok = true; let prev = await window.__total(db);
        for (const id of dr) { const e = await repo.endDraft(id); const now = await window.__total(db); if (e.ok) { sizes.push(now < prev ? 'down' : now === prev ? 'same' : 'up'); prev = now; } else sizes.push(e.code); if (prev <= N) break; }
        o.steps = sizes.length; o.stepCodes = [...new Set(sizes)]; o.afterEnd = prev;
        if (prev > N) { const conf = await h.conf(repo); const del = await repo.deleteDocFull('doc_bigdoc', { confirmed: conf }); o.del = window.__code(del); prev = await window.__total(db); }
        o.back = prev <= N; const save = await repo.putEntity('projects', { id: 'p_after', name: 'ok' }); o.save = window.__code(save);
        const ex = await backup.exportBackup(repo.db); o.export = window.__code(ex); const f = ex.ok ? await backup.restoreIntoFresh(db + '_r', ex.text) : null; o.restore = f ? window.__code(f) : null; o.problems = (await repo.verifyAll()).length; void ok;
        out.push(o);
      }
      return out;
    });
    for (const o of r) { assert(o.inRange && Math.abs(o.B - o.target) <= 20, o.label + ': 構成した総量が目標値（±20 バイト）で総量上限以内 ' + JSON.stringify(o)); if (o.B > 16515072) assert(o.inc === 'capacity_exceeded' && o.incSame, o.label + ': 通常上限超過状態の増加は拒否・不変 ' + JSON.stringify(o));
      eq([o.back, o.save, o.export, o.restore, o.problems], [true, 'ok', 'ok', 'ok', 0], o.label + ': 段階的減量で通常上限以下に復帰し、通常保存・再出力・再復元が成立: ' + JSON.stringify(o)); assert(!o.stepCodes.includes('capacity_exceeded') && !o.stepCodes.includes('up'), o.label + ': 減量操作は拒否されない・増加しない ' + JSON.stringify(o.stepCodes)); }
  });

  test('GC02', [6, 9], 'F1: 完全削除も容量契約の対象。総量を上限ちょうどにした状態で、縮小する削除は成功し、増加し得る削除は変更後の実測で判定される（拒否時は全ストア不変）。複数版・下書き・承認・長い識別子・被参照版・墓標', async (env) => {
    const { p } = await prep(env); const db = env.uniq();
    const r = await p.evaluate(async ({ db }) => {
      const { h, store } = window.proto; await h.mk(db); const repo = h.repo(db); const out = [];
      const mk = async (id, o = {}) => { const x = await h.doc(repo, id, o); return x.value?.docId; };
      const idLong = 'L'.repeat(200); const cases = [];
      cases.push(['empty', await mk('e1', { body: '' })]); const m = await mk('m1'); await repo.reviseDoc({ docId: m, expectedLatestRevNo: 1, title: 'r2', body: 'b2', opId: 'm1r2' }); await repo.reviseDoc({ docId: m, expectedLatestRevNo: 2, title: 'r3', body: 'b3', opId: 'm1r3' }); cases.push(['multi', m]);
      const dd = await mk('dr1'); await repo.saveDraft({ sessionId: 'sess1', docId: dd, baseRevNo: 1, title: 't', body: 'draft' }); cases.push(['draft', dd]);
      const ap = await mk('ap1'); await repo.approve({ docId: ap, revNo: 1, opId: 'ap1a' }); cases.push(['approved(force)', ap, true]); cases.push(['longid', await mk(idLong)]);
      const tgt = await mk('tg1'); await repo.createDoc({ projectId: 'p1', docType: 'instruction', title: 'ref', body: 'r', links: [{ kind: 'responds_to', targetDocId: tgt, targetRevNo: 1 }], opId: 'ref1' }); cases.push(['referenced', tgt]);
      for (const [label, id, force] of cases) {
        for (const tight of [true, false]) { // まず「総量 = 現在値」を上限にして試す（縮小する削除は成功し、増加する削除は拒否されるはず）。拒否されたら上限なしで再試行
          const B = await window.__total(db); if (tight) store.testOnly.setTotalLimit(B); const before = await window.__snapAll(db); const conf = await h.conf(repo);
          const res = await repo.deleteDocFull(id, { confirmed: conf, ...(force ? { force: true } : {}) }); const A = await window.__total(db); store.testOnly.setTotalLimit(null);
          const o = { label, tight, B, A, code: window.__code(res) }; o.unchanged = JSON.stringify(before) === JSON.stringify(await window.__snapAll(db)); o.rule = res.ok ? (!tight || A <= B) : o.unchanged; if (tight && res.ok) o.tightShrinkOk = A < B; out.push(o); if (res.ok) break;
        }
      }
      out.push({ label: 'problems', n: (await repo.verifyAll()).length }); return out;
    }, { db });
    for (const o of r) { if (o.label === 'problems') { eq(o.n, 0, '全ケース後も整合'); continue; } assert(o.rule, '容量契約の判定（成功なら上限内・拒否なら全ストア不変）: ' + JSON.stringify(o)); if (o.label === 'referenced') eq(o.code, 'referenced_by_links', 'S-02: 被参照版の完全削除は拒否: ' + JSON.stringify(o)); }
    assert(r.filter((o) => o.label === 'multi' && o.code === 'ok').length === 1, '複数版の削除は成功: ' + JSON.stringify(r));
    assert(r.some((o) => o.tight && o.code === 'ok' && o.tightShrinkOk), '総量ちょうどを上限にした状態で、縮小する完全削除が成功した（上限での判定を実際に通した）: ' + JSON.stringify(r.filter((o) => o.tight)));
  });

  // ===================== G-G05 / F2: 復旧契約（統合シナリオ） =====================
  test('GRC01', [6, 9], 'F2: 総量上限ちょうどのバックアップ → 現地復元は予約領域の不足で安全に拒否（全ストア・epoch 不変）→ 同じバックアップを新規隔離復元 → 検証 → 段階的減量 → 通常上限以下へ復帰 → 通常保存 → 再出力 → 再復元。旧 DB と隔離 DB は独立', async (env) => {
    const { p } = await prep(env); await p.evaluate(FILL); const db = env.uniq();
    const r = await p.evaluate(async ({ db }) => {
      const { store, backup, h } = window.proto; const T = store.MAX_TOTAL_BYTES; const N = T - store.RESERVE_BYTES; const o = {};
      await h.mk(db); const repo = h.repo(db); await repo.createDoc({ projectId: 'p1', docType: 'instruction', title: 'big', body: 'b'.repeat(3 * 1024 * 1024), opId: 'bigdoc' }); o.B = await window.__fillTo(repo, db, T - 10, 'rc'); store.testOnly.measurementMode(false);
      o.exactish = o.B <= T && T - o.B < 40; const ex = await backup.exportBackup(repo.db); o.export = window.__code(ex); // 総量上限ちょうど付近でも出力できる
      const s0 = await repo.state(); const before = await window.__snapAll(db); const ip = await window.__ip(repo, ex.text); o.ip = window.__code(ip); const s1 = await repo.state();
      o.preserved = window.__sameAll(before, await window.__snapAll(db), ['lease', 'restore', 'leaseGen']).length === 0; o.epochSame = s0.epoch === s1.epoch && s0.changeSeq === s1.changeSeq && !s1.restore;
      const nm = db + '_iso'; const f = await backup.restoreIntoFresh(nm, ex.text); o.fresh = window.__code(f); if (!f.ok) return o; const rr = await window.__openRepo(nm); o.problems = (await rr.verifyAll()).length; o.dataSame = JSON.stringify((await window.__snapAll(db)).documents) === JSON.stringify((await window.__snapAll(nm)).documents);
      // 隔離 DB で段階的に減量（下書きを終了 → 大きな文書を完全削除）
      for (const d of (await window.__snapAll(nm)).drafts) { await rr.endDraft(d.id); if ((await window.__totalR(rr)) <= N) break; }
      if ((await window.__totalR(rr)) > N) { const del = await rr.deleteDocFull('doc_bigdoc', { confirmed: await h.conf(rr) }); o.del = window.__code(del); }
      o.back = (await window.__totalR(rr)) <= N; o.save = window.__code(await rr.putEntity('projects', { id: 'resume', name: 'ok' })); const ex2 = await backup.exportBackup(rr.db); o.export2 = window.__code(ex2); const f2 = ex2.ok ? await backup.restoreIntoFresh(nm + '_2', ex2.text) : null; o.restore2 = f2 ? window.__code(f2) : null;
      o.independent = window.__sameAll(before, await window.__snapAll(db), ['lease', 'restore', 'leaseGen']).length === 0; // 旧 DB は隔離 DB の操作で変わらない・削除されていない
      return o;
    }, { db });
    eq([r.exactish, r.export], [true, 'ok'], '前提: 総量上限ちょうど付近のバックアップが出力できる: ' + JSON.stringify(r)); eq([r.ip, r.preserved, r.epochSame], ['capacity_exceeded', true, true], '現地復元は明確な理由で拒否され、既存 DB は不変: ' + JSON.stringify(r));
    eq([r.fresh, r.problems, r.dataSame], ['ok', 0, true], '同じバックアップを新規隔離復元できる'); eq([r.back, r.save, r.export2, r.restore2, r.independent], [true, 'ok', 'ok', 'ok', true], '段階的減量で通常運用へ復帰し、再出力・再復元でき、旧 DB は独立: ' + JSON.stringify(r));
  });

  // ===================== G-G06 / F3: 測定用封印と通常復元の分離 =====================
  test('GS01', [6, 9], 'F3: 測定用に封印された 16MiB 超の入力は、測定モード無効化後も通常の restoreIntoFresh・applyRestore に受理されない（DB を作らない・既存 DB 不変）。偽造した封印属性は無効。通常の封印は再利用できる', async (env) => {
    const { p } = await prep(env); await p.evaluate(FILL); const db = env.uniq();
    const r = await p.evaluate(async ({ db }) => {
      const { store, backup, h } = window.proto; const o = {}; await h.mk(db); const repo = h.repo(db);
      store.testOnly.measurementMode(true); for (let i = 0; i < 3; i++) await repo.createDoc({ projectId: 'p1', docType: 'instruction', title: 'b' + i, body: 'b'.repeat(6 * 1024 * 1024), opId: 'big' + i });
      const ex = await backup.measurement.exportBackup(repo.db); o.mExport = window.__code(ex); const sealed = await backup.measurement.validateBackup(ex.text); o.sealed = sealed.ok; store.testOnly.measurementMode(false);
      o.normalValidate = (await backup.validateBackup(ex.text)).code; o.normalExport = (await backup.exportBackup(repo.db)).code;
      const nm = db + '_s'; const f = await backup.restoreIntoFresh(nm, sealed); o.fresh = window.__code(f); o.noDb = !(await indexedDB.databases()).some((d) => d.name.startsWith(nm)); o.registry = (await window.proto.catalog.physicalOf(nm)) === null;
      const before = await window.__snapAll(db); o.ip = window.__code(await window.__ip(repo, sealed)); o.ipSame = window.__sameAll(before, await window.__snapAll(db), ['lease', 'restore', 'leaseGen']).length === 0;
      o.forged = [window.__code(await backup.restoreIntoFresh(nm + 'f', { ...sealed })), window.__code(await backup.restoreIntoFresh(nm + 'g', Object.assign(structuredClone(sealed), { measure: false })))];
      store.testOnly.measurementMode(true); const normalSealed = await backup.validateBackup(ex.text); store.testOnly.measurementMode(false); o.normalSealUnderMeasure = [normalSealed.ok, window.__code(await backup.restoreIntoFresh(nm + 'u', normalSealed))]; // 測定モード中に「通常」の検証で作った封印も、モード解除後の通常復元で再検査される（内部レビュー）
      o.measureStill = window.__code(await backup.measurement.restoreIntoFresh(nm + 'm', sealed)); // 測定入口は測定用の封印を受理する（測定機能自体は維持）
      const small = await window.__mkBackup(db + '_ok'); const okSealed = await backup.validateBackup(small); o.normalReuse = [window.__code(await backup.restoreIntoFresh(nm + 'n1', okSealed)), window.__code(await backup.restoreIntoFresh(nm + 'n2', okSealed))];
      return o;
    }, { db });
    eq([r.mExport, r.sealed, r.normalValidate, r.normalExport], ['ok', true, 'total_too_large', 'exceeds_total_limit'], '前提: 通常 API は拒否する入力を測定経路は封印できる: ' + JSON.stringify(r));
    eq([r.fresh, r.noDb, r.registry, r.ip, r.ipSame], ['measurement_seal_rejected', true, true, 'measurement_seal_rejected', true], '測定用封印は通常復元で拒否され、DB を作らず既存 DB 不変: ' + JSON.stringify(r)); eq(r.forged, ['unvalidated_input', 'unvalidated_input'], '偽造した封印は無効');
    eq(r.normalSealUnderMeasure, [true, 'measurement_seal_rejected'], '測定モード中に作られた封印も通常復元では再検査される'); eq([r.measureStill, r.normalReuse], ['ok', ['ok', 'ok']], '測定入口と通常の封印の再利用は維持');
  });

  // ===================== G-G07 / F5〜F7: 追加安全性調査 =====================
  test('GB01', [6, 9], 'F5: 予算・サイズ超過の入力は、複製・展開の前に拒否される（バイト列は複製前、文字列は Blob 作成前）。検証後に呼び出し元が入力を書き換えても保存内容は変わらない', async (env) => {
    const { p } = await prep(env); const db = env.uniq();
    const r = await p.evaluate(async ({ db }) => {
      const { backup } = window.proto; const o = {}; const big = new Uint8Array(30 * 1024 * 1024); let sliced = 0; const orig = big.slice; big.slice = function (...a) { sliced++; return orig.apply(this, a); };
      o.over = (await backup.validateBackupBytes(big, undefined, { budgetBytes: 1024 * 1024 })).code; o.slicedOver = sliced; // 予算 1MiB × 係数 6 を超える: 複製せず拒否
      o.restoreOver = (await backup.restoreIntoFresh(db + '_b', big, { budgetBytes: 1024 * 1024 })).code; o.sliced2 = sliced;
      o.str = (await backup.validateBackup('x'.repeat(2 * 1024 * 1024), undefined, { budgetBytes: 1024 * 1024 })).code;
      const text = await window.__mkBackup(db); const bytes = new TextEncoder().encode(text); const v = await backup.validateBackupBytes(bytes); const snapshot = JSON.stringify(v.data); bytes.fill(0x20); o.unchangedAfterMutation = JSON.stringify(v.data) === snapshot; o.frozen = Object.isFrozen(v.data.documents);
      return o;
    }, { db });
    eq([r.over, r.slicedOver, r.restoreOver, r.sliced2, r.str], ['over_budget', 0, 'over_budget', 0, 'over_budget'], '予算超過は複製前に拒否: ' + JSON.stringify(r)); eq([r.unchangedAfterMutation, r.frozen], [true, true], '検証後の入力変更は保存内容に影響しない');
  });

  test('GL01', [6, 9], 'F6→S-04（2B-0H で互換保持に確定）: 旧版由来の 300 バイトの識別子は旧版パーサ経由では取り込め、通常 API の 256 バイト制限とは非対称。取り込み後の操作可否を事実として記録する（互換方式は未承認のため、結果を仕様として固定しない）', async (env) => {
    const { p } = await prep(env); const db = env.uniq();
    const r = await p.evaluate(async ({ db }) => {
      const { h, store } = window.proto; await h.mk(db); const repo = h.repo(db); const long = 'あ'.repeat(100); const o = { bytes: new TextEncoder().encode(long).length };
      o.normalPut = window.__code(await repo.putEntity('projects', { id: long, name: 'N' })); // 通常 API は 256 バイト超を拒否
      const put = await store.run(repo.db, ['projects'], async (tx) => store.req(tx.objectStore('projects').put({ id: long, name: 'legacy' }))); o.injected = put.ok; // 旧版取り込みが書き込む状態を直接再現
      await repo.load(); o.update = window.__code(await repo.putEntity('projects', { id: long, name: 'edited' })); o.del = window.__code(await repo.deleteEntity('projects', long)); o.verify = (await repo.verifyAll()).length;
      return o;
    }, { db });
    assert(r.bytes > 256 && r.normalPut === 'id_too_long' && r.injected, '前提（非対称性の再現）: ' + JSON.stringify(r));
    // 事実の記録: 取り込み後に編集は拒否されるが、削除はできる。互換方式の選択（拒否 / 互換保持 / 変換）は家主の承認事項
    eq([r.update, r.del], ['ok', 'ok'], '2B-0H(S-04 承認): 取り込み済みの長い ID は互換保持され、編集・削除できる（2B-0G では編集不可と記録していた事実の更新。詳細は HL01）: ' + JSON.stringify(r));
  });

  // ===================== G-PBT: 今回の不変条件の状態遷移モデル（既存 PB1・PB2・ST1 とは独立） =====================
  test('PB3', [6, 9, 10], 'G-PBT: 復元世代・操作 ID・担当者参照・保存値・内部名前空間の独立モデル（シード 1〜20 と 1001〜1100 の 120 シード × 30 操作）。拒否された操作は全ストア不変。モデルは実装の検査関数を使わない', async (env) => {
    const SEEDS = process.env.ADC_PBT_SEEDS ? process.env.ADC_PBT_SEEDS.split(',').map(Number).filter(Number.isFinite) : [...Array.from({ length: 20 }, (_, i) => i + 1), ...Array.from({ length: 100 }, (_, i) => 1001 + i)]; const OPS = 30; /* 2B-0H: ADC_PBT_SEEDS で独立した追加シードを指定できる */ const c = await env.ctx(); const pg = await env.page(c); await pg.evaluate(SETUP + HELP + ';0'); const base = env.uniq();
    const out = await pg.evaluate(async ({ SEEDS, OPS, base }) => {
      const { h, backup, store } = window.proto; const failures = []; let total = 0; const kinds = new Set();
      const rng = (seed) => { let a = seed >>> 0; return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; };
      const strip = async (n) => { const x = await window.__snapAll(n); delete x.meta; delete x.ghSnapshots; return JSON.stringify(x); };
      for (const seed of SEEDS) {
        const R = rng(seed); const pick = (a) => a[Math.floor(R() * a.length)]; const db = base + '_s' + seed; await h.mk(db); let repo = h.repo(db); const M = { gen: 0, log: [], agents: new Set(['a1']), assign: new Map() }; const ops = []; let fail = null;
        const rec = (step, prop, expected, actual) => { if (!fail) fail = { seed, step, prop, expected, actual, ops: ops.slice(-6), repro: 'ADC_PBT_SEEDS=' + seed + ' (PB3)' }; };
        const reject = async (prop, f, code) => { const s = await strip(db); const res = await f(); const got = res.ok ? 'ok' : res.code; if (got === 'ok' || (code && got !== code)) rec(ops.length, prop, code ?? 'rejected', got); if ((await strip(db)) !== s) rec(ops.length, prop + ' changed stores', 'unchanged', 'changed'); };
        for (let i = 0; i < OPS && !fail; i++) {
          const k = Math.floor(R() * 9); ops.push('k' + k); kinds.add(k); total++;
          if (k === 0) { const id = 'o' + i; const res = await h.doc(repo, id); if (!res.ok || res.value.replayed) rec(i, 'new op executes', 'ok', res.code); else M.log.push({ id, gen: M.gen }); }
          else if (k === 1 && M.log.length) { const e = pick(M.log); if (e.gen === M.gen) { const res = await h.doc(repo, e.id); if (!res.ok || res.value.replayed !== true) rec(i, 'same-generation resend replays', 'replayed', res.code ?? 'executed'); } else await reject('FR-H02 old-generation resend', () => h.doc(repo, e.id), 'stale_operation'); }
          else if (k === 2) { const ex = await backup.exportBackup(repo.db); const r = await window.__ip(repo, ex.text); if (!r.ok) rec(i, 'in-place restore of own export', 'ok', r.code); else { M.gen++; repo = await window.__openRepo(db); } }
          else if (k === 3) { const ex = await backup.exportBackup(repo.db); const nm = db + '_f' + i; const f = await backup.restoreIntoFresh(nm, ex.text); if (!f.ok) rec(i, 'fresh restore', 'ok', f.code); else { const rr = await window.__openRepo(nm); if (M.log.length) { const e = pick(M.log); const res = await h.doc(rr, await window.proto.oid(repo, e.id)); /* 2B-0H: 別 DB で発行された ID をそのまま送る */ if (res.ok) rec(i, 'old op in fresh DB', 'foreign_operation', res.value?.replayed ? 'REPLAYED' : 'EXECUTED'); else if (res.code !== 'foreign_operation') rec(i, 'old op in fresh DB', 'foreign_operation', res.code); } if (!(await h.doc(rr, 'fresh' + i)).ok) rec(i, 'new op in fresh DB', 'ok', 'rejected'); } }
          else if (k === 4) { const a = 'ax' + i; await repo.load(); await repo.putEntity('agents', { id: a, name: a }); M.agents.add(a); const tid = 'tx' + i; const res = await repo.putEntity('tasks', { id: tid, projectId: 'p1', title: 't', assigneeAgentId: a }); if (!res.ok) rec(i, 'assigned task saves', 'ok', res.code); else M.assign.set(tid, a); }
          else if (k === 5) { const cand = [...M.agents].filter((a) => a !== 'a1'); if (cand.length) { const a = pick(cand); await repo.load(); const used = [...M.assign.values()].includes(a); if (used) await reject('agent referenced by a task', () => repo.deleteEntity('agents', a), 'referenced_by_tasks'); else { const res = await repo.deleteEntity('agents', a); if (!res.ok) rec(i, 'unreferenced agent deletes', 'ok', res.code); else M.agents.delete(a); } } }
          else if (k === 6) { await repo.load(); await reject('ghost assignee', () => repo.putEntity('tasks', { id: 'tg' + i, projectId: 'p1', title: 't', assigneeAgentId: 'ghost' + i }), 'reference_missing'); }
          else if (k === 7) { const v = pick([Infinity, -Infinity, NaN, undefined, new Map(), new Date(0), -0, 10n]); await repo.load(); await reject('unsupported value', () => repo.putEntity('tasks', { id: 'tv' + i, projectId: 'p1', title: 't', notes: v }).catch((e) => ({ ok: false, code: e.code })), 'bad_input'); }
          else if (k === 8) { const phys = 'n' + i + '~' + crypto.randomUUID(); const e1 = await window.__err(async () => (await store.openDb(phys)).close()); const e2 = (await backup.createIsolatedForTest(phys)).code; if (e1 !== 'InternalName' || e2 !== 'internal_name') rec(i, 'internal name refused', 'InternalName/internal_name', e1 + '/' + e2); if ((await indexedDB.databases()).some((d) => d.name === phys)) rec(i, 'no DB created for internal name', false, true); }
        }
        if (!fail) { const pr = await repo.verifyAll(); if (pr.length) rec(OPS, 'verifyAll', [], pr.map((x) => x.code)); }
        if (fail) failures.push(fail);
      }
      return { failures, total, kinds: [...kinds].sort() };
    }, { SEEDS, OPS, base });
    if (out.failures.length) (await import('node:fs')).writeFileSync(new URL('./results/pbt-failure-PB3.json', import.meta.url), JSON.stringify(out.failures, null, 2)); // 失敗時はシード・操作列・期待・実測を保存する
    eq(out.failures, [], `PB3 held for ${SEEDS.length} seeds × ${OPS} ops (${out.total} operations)`); eq(out.kinds, [0, 1, 2, 3, 4, 5, 6, 7, 8], '全種類の操作が実行された'); return { seeds: SEEDS.length, opsPerSeed: OPS, operations: out.total, independentModel: true };
  });

  // ===================== PB4: 操作世代・セッション・DB 間の独立状態遷移モデル（2B-0H） =====================
  test('PB4', [6, 9, 10], 'H-PBT: DB 固有の操作世代・別 DB の操作・復元後の旧操作・終了済み下書きの独立モデル（シード 1〜20 と 2001〜2100 の 120 シード × 30 操作）。期待結果は「発行元の DB・世代・終了記録」だけから決め、実装の検査関数を使わない。拒否は全ストア不変', async (env) => {
    const SEEDS = process.env.ADC_PBT_SEEDS ? process.env.ADC_PBT_SEEDS.split(',').map(Number).filter(Number.isFinite) : [...Array.from({ length: 20 }, (_, i) => i + 1), ...Array.from({ length: 100 }, (_, i) => 2001 + i)]; const OPS = 30;
    const c = await env.ctx(); const pg = await env.page(c); await pg.evaluate(SETUP + HELP + ';0'); const base = env.uniq();
    const out = await pg.evaluate(async ({ SEEDS, OPS, base }) => {
      const { h, backup } = window.proto; const failures = []; let total = 0; const kinds = new Set();
      const rng = (seed) => { let a = seed >>> 0; return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; };
      const strip = async (n) => { const x = await window.__snapAll(n); delete x.meta; delete x.ghSnapshots; return JSON.stringify(x); };
      for (const seed of SEEDS) {
        const R = rng(seed); const pick = (a) => a[Math.floor(R() * a.length)]; let cur = base + '_s' + seed; await h.mk(cur); let repo = h.repo(cur);
        // モデル: DB ごとの現在の世代番号と、発行された ID の「発行元（DB 名・世代）」。期待結果は発行元と現在の世代だけで決まる
        const gen = new Map([[cur, 0]]); const issuedOps = []; const issuedSess = []; const ended = new Set(); const ops = []; let fail = null;
        const rec = (step, prop, expected, actual) => { if (!fail) fail = { seed, step, prop, expected, actual, ops: ops.slice(-8), model: { cur, gen: [...gen], ended: [...ended] }, repro: 'ADC_PBT_SEEDS=' + seed + ' (PB4)' }; };
        const expectOp = (it) => it.db !== cur ? 'foreign_operation' : it.gen !== gen.get(cur) ? 'stale_operation' : null;
        const expectSess = (it) => it.db !== cur ? 'foreign_session' : it.gen !== gen.get(cur) ? 'stale_session' : ended.has(it.id) ? 'session_ended' : null;
        const docId = (await h.doc(repo, 'seedDoc')).value.docId; gen.set(cur, 0);
        for (let i = 0; i < OPS && !fail; i++) {
          const k = Math.floor(R() * 8); ops.push('k' + k); kinds.add(k); total++;
          if (k === 0) { const id = await repo.newOpId(); const res = await repo.createDoc({ projectId: 'p1', taskId: 't1', docType: 'instruction', title: 'T' + i, body: 'B' + i, opId: id }); if (!res.ok || res.value.replayed) rec(i, 'new op executes', 'ok', res.code ?? 'replayed'); else issuedOps.push({ id, db: cur, gen: gen.get(cur), title: 'T' + i, body: 'B' + i }); }
          else if (k === 1 && issuedOps.length) { const it = pick(issuedOps); const before = await strip(cur); const res = await repo.createDoc({ projectId: 'p1', taskId: 't1', docType: 'instruction', title: it.title, body: it.body, opId: it.id }); const want = expectOp(it);
            if (want) { if (res.ok || res.code !== want) rec(i, 'resend of op from ' + (it.db === cur ? 'old generation' : 'another DB'), want, res.ok ? 'ok' : res.code); else if ((await strip(cur)) !== before) rec(i, 'rejected resend changed stores', 'unchanged', 'changed'); }
            else if (!res.ok || res.value.replayed !== true) rec(i, 'same DB / same generation resend replays', 'replayed', res.ok ? 'executed' : res.code); }
          else if (k === 2) { const ex = await backup.exportBackup(repo.db); if (!ex.ok) { rec(i, 'export', 'ok', ex.code); continue; } const r = await window.__ip(repo, ex.text); if (!r.ok) rec(i, 'in-place restore', 'ok', r.code); else { gen.set(cur, gen.get(cur) + 1); repo = await window.__openRepo(cur); } }
          else if (k === 3) { const ex = await backup.exportBackup(repo.db); const nm = cur + '_f' + i; const f = await backup.restoreIntoFresh(nm, ex.text); if (!f.ok) rec(i, 'fresh restore', 'ok', f.code); else { cur = nm; gen.set(cur, 0); repo = await window.__openRepo(cur); } }
          else if (k === 4) { const id = await repo.newSessionId(); const res = await repo.saveDraft({ sessionId: id, docId, baseRevNo: 1, title: 't' + i, body: 'b' + i }); if (!res.ok) rec(i, 'new session saves', 'ok', res.code); else issuedSess.push({ id, db: cur, gen: gen.get(cur) }); }
          else if (k === 5 && issuedSess.length) { const it = pick(issuedSess); const before = await strip(cur); const res = await repo.saveDraft({ sessionId: it.id, docId, baseRevNo: 1, title: 'x', body: 'y' }); const want = expectSess(it); if (want) { if (res.ok || res.code !== want) rec(i, 'session save', want, res.ok ? 'ok' : res.code); else if ((await strip(cur)) !== before) rec(i, 'rejected session save changed stores', 'unchanged', 'changed'); } else if (!res.ok) rec(i, 'live session saves', 'ok', res.code); }
          else if (k === 6 && issuedSess.length) { const it = pick(issuedSess); const want = expectSess(it); if (want === null) { const res = await repo.endDraft(it.id); if (!res.ok) rec(i, 'live session ends', 'ok', res.code); else ended.add(it.id); } else if (want !== 'session_ended') { const res = await repo.endDraft(it.id); /* I-M03/I-L12（内部レビュー A）: 復元で取り込まれた下書き本体がある別 DB・旧世代のセッションは、終了（下書きの削除＋終了記録）だけ許す。復活（保存）は k5 が引き続き拒否を検査する。下書き本体が無い ID は従来どおり拒否 */ if (res.ok) { const has = (await window.__snapAll(cur)).endedDrafts.some((e) => e.id === it.id); if (!has) rec(i, 'end of imported foreign/stale session leaves an ended record', 'ended', 'none'); else ended.add(it.id); } else if (res.code !== want) rec(i, 'end of foreign/stale session', want, res.code); } }
          else if (k === 7) { /* 終了前の状態を現地復元: 終了済みセッションが復活しない（世代が進むので、旧セッションはすべて stale） */ const ex = await backup.exportBackup(repo.db); const t = ex.text; if (issuedSess.length) { const it = pick(issuedSess.filter((x) => x.db === cur)); if (it) { await repo.endDraft(it.id).then((r) => { if (r.ok) ended.add(it.id); }); } } const r = await window.__ip(repo, t); if (!r.ok) rec(i, 'restore of pre-end backup', 'ok', r.code); else { gen.set(cur, gen.get(cur) + 1); repo = await window.__openRepo(cur); for (const it of issuedSess.filter((x) => x.db === cur)) { const res = await repo.saveDraft({ sessionId: it.id, docId, baseRevNo: 1, title: 'z', body: 'z' }); if (res.ok || !['stale_session', 'session_ended'].includes(res.code)) { rec(i, 'session after restore must not resume', 'stale_session', res.ok ? 'ok' : res.code); break; } } } }
        }
        if (!fail) { const pr = await repo.verifyAll(); if (pr.length) rec(OPS, 'verifyAll', [], pr.map((x) => x.code)); }
        if (fail) failures.push(fail);
      }
      return { failures, total, kinds: [...kinds].sort() };
    }, { SEEDS, OPS, base });
    if (out.failures.length) (await import('node:fs')).writeFileSync(new URL('./results/pbt-failure-PB4.json', import.meta.url), JSON.stringify(out.failures, null, 2));
    eq(out.failures, [], `PB4 held for ${SEEDS.length} seeds × ${OPS} ops (${out.total} operations)`); eq(out.kinds, [0, 1, 2, 3, 4, 5, 6, 7], '全種類の操作が実行された'); return { seeds: SEEDS.length, opsPerSeed: OPS, operations: out.total, independentModel: true };
  });
}
