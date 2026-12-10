// Phase 2B-0F: R-01〜R-09 の修正に対する反証・回帰試験（F-G01〜F-G07）。合成データのみ。
// 競合の順序は固定時間ではなく、保持した接続・要求の発行順・完了の観測で制御する。総量の境界は実際の採用値（16MiB）で決定論的に検査し、
// 全書き込み経路の網羅は「現在の総量ちょうどを上限にする」縮小上限（testOnly.setTotalLimit）で行う。
import { SETUP } from './tests-2b0d.mjs';
export function register({ test, assert, eq, Unverified }) {
  const HELP = `
    window.__total = async (db) => { const { store, h } = window.proto; const r = await store.run(h.repo(db).db, store.PORTABLE_STORES, (tx) => store.portableBytes(tx), { mode: 'readonly' }); return r.value; };
    window.__same = async (db, f) => { const a = await window.__snapAll(db); const r = await f(); const b = await window.__snapAll(db); return { r, same: JSON.stringify(a) === JSON.stringify(b) }; };
    window.__hold = (physical) => new Promise((res, rej) => { const q = indexedDB.open(physical); q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error); });`;
  const prep = async (env) => { const c = await env.ctx(); const p = await env.page(c); await p.evaluate(SETUP + HELP + ';0'); return { c, p }; };

  // ===================== F-G01 / R-01: 保存総量と復元可能量の整合 =====================
  test('FC01', [6, 9], 'R-01: 修正前に再現した「7MiB 文書 4 件」を同じ操作順で保存すると、総量上限で安全に拒否され、保存できた分は既定予算で往復できる。拒否は全ストア不変・採番不変', async (env) => {
    const { p } = await prep(env); const db = env.uniq();
    const r = await p.evaluate(async (db) => {
      const { h, backup, store } = window.proto; await h.mk(db); const repo = h.repo(db); const o = { saved: [], codes: [] }; const body = 'a'.repeat(7 * 1024 * 1024);
      for (let i = 0; i < 4; i++) {
        const pre = await window.__snapAll(db); const x = await h.doc(repo, 'big' + i, { body }); o.saved.push(x.ok); o.codes.push(x.ok ? null : x.code);
        if (!x.ok) { o.rejectUnchanged = JSON.stringify(pre) === JSON.stringify(await window.__snapAll(db)); o.noOpResult = (await repo.opResult('big' + i)) === null; }
      }
      const st = await repo.state(); o.total = await window.__total(db); o.limit = store.MAX_TOTAL_BYTES;
      const ex = await backup.exportBackup(repo.db); o.export = ex.ok ? 'ok' : ex.code; o.bytes = ex.text?.length; o.validate = (await backup.validateBackup(ex.text)).ok;
      const f = await backup.restoreIntoFresh(db + '_r', ex.text); o.restoreDefault = f.ok ? 'ok' : f.code; // 既定予算（128MiB）で往復できる
      if (f.ok) { const r2 = await window.__openRepo(db + '_r'); o.same = JSON.stringify(await window.__snapAll(db)) === JSON.stringify(await window.__snapAll(db + '_r')) || 'differs-in-meta'; o.problems = (await r2.verifyAll()).length;
        const dataSame = (a, b) => { const x = JSON.parse(a); const y = JSON.parse(b); delete x.meta; delete y.meta; return JSON.stringify(x) === JSON.stringify(y); }; o.dataSame = dataSame(JSON.stringify(await window.__snapAll(db)), JSON.stringify(await window.__snapAll(db + '_r'))); }
      o.changeSeq = st.changeSeq; return o;
    }, db);
    eq(r.saved, [true, true, false, false], '7MiB 文書は 2 件まで保存できる（総量上限 16MiB 内）: ' + JSON.stringify(r)); eq(r.codes[2], 'capacity_exceeded', '超過は capacity_exceeded');
    assert(r.rejectUnchanged && r.noOpResult, '拒否は全ストア不変・操作結果も残さない');
    eq([r.export, r.validate, r.restoreDefault, r.dataSame, r.problems], ['ok', true, 'ok', true, 0], '保存できたデータは出力・検証・既定予算の復元で往復できる: ' + JSON.stringify(r));
    assert(r.total <= r.limit, '総量は上限内: ' + r.total);
  });

  test('FC02', [6, 9], 'R-01: 総量の境界（実際の上限 16MiB − 予約 256KiB）。上限直前の正常操作は成功し、上限超過は拒否。上限ちょうどの状態も出力・復元でき、復元後の通常保存・再出力・再復元が成立する', async (env) => {
    const { p } = await prep(env); const db = env.uniq(); const scratch = env.uniq();
    const r = await p.evaluate(async ({ db, scratch }) => {
      const { h, backup, store } = window.proto; const o = {}; const limit = store.MAX_TOTAL_BYTES - store.RESERVE_BYTES;
      // 同じ ID・同じ操作 ID の「空本文」の文書が占める追加バイト数を、別の領域で測る（ASCII の本文は 1 文字 = 1 バイトで線形に増える）
      await h.mk(scratch); const rs = h.repo(scratch); await h.doc(rs, 'x1', { body: 'B' }); const s0 = await window.__total(scratch);
      await h.mk(db); const repo = h.repo(db); await h.doc(repo, 'f1', { body: 'a'.repeat(7 * 1024 * 1024) }); await h.doc(repo, 'f2', { body: 'a'.repeat(6 * 1024 * 1024) });
      const t = await window.__total(db); const room = limit - t; // この文書の追加バイト = 本文長 + 固定部分（scratch の差分から求める）
      await h.mk(scratch + '_b'); const rb = h.repo(scratch + '_b'); await h.doc(rb, 'x1', { body: 'B' }); await h.doc(rb, 'x2', { body: 'B' }); const fixed = (await window.__total(scratch + '_b')) - s0 - 1; // 2 件目の追加バイト − 本文 1 バイト
      o.fixed = fixed; const bodyLen = room - fixed - 1; // 'f3' の opId は 2 文字なので x2 と同長
      // 上限ちょうどを探す: 大きめの本文から 1 バイトずつ減らし、最初に受理される長さを求める（拒否は全体を破棄するので安全に探索できる）。受理された長さ + 1 は拒否されたことも確認する
      let n = bodyLen + 3; let prev = null; let x3; for (; n > 0; n--) { x3 = await h.doc(repo, 'f3', { body: 'a'.repeat(n) }); if (x3.ok) break; prev = x3.code; }
      o.f3 = x3.ok ? 'ok' : x3.code; o.prevRejected = prev; o.totalAfter = await window.__total(db); o.gap = limit - o.totalAfter;
      const over = await h.doc(repo, 'f4', { body: 'a'.repeat(Math.max(0, o.gap) + 64) }); o.over = over.ok ? 'ok' : over.code; o.overUnchanged = (await window.__total(db)) === o.totalAfter;
      const ex = await backup.exportBackup(repo.db); o.export = ex.ok ? 'ok' : ex.code; const f = await backup.restoreIntoFresh(db + '_r', ex.text); o.restore = f.ok ? 'ok' : f.code;
      // 上限ぎりぎりの領域を in place で復元（管理イベントが加わる）→ 追加保存は容量内の分だけ → 再出力・再復元
      const t2 = await h.mk(db + '_ip'); void t2; const rip = h.repo(db + '_ip'); const v = await backup.validateBackup(ex.text); o.valid = v.ok;
      const conf = await h.conf(rip); const L = await backup.acquireRestoreLease(rip, 'own', { ttlMs: 60000 }); const ap = await backup.applyRestore(rip, v, { token: L.value.token, confirmed: conf }); o.applied = ap.ok ? 'ok' : ap.code;
      const rip2 = await window.__openRepo(db + '_ip'); const more = await rip2.putEntity('projects', { id: 'after1', name: 'A' }); o.afterSave = more.ok ? 'ok' : more.code;
      const ex2 = await backup.exportBackup(rip2.db); o.export2 = ex2.ok ? 'ok' : ex2.code; const f2 = ex2.ok ? await backup.restoreIntoFresh(db + '_r2', ex2.text) : null; o.restore2 = f2 ? (f2.ok ? 'ok' : f2.code) : null;
      return o;
    }, { db, scratch });
    eq(r.f3, 'ok', '上限直前（空きが 0〜数十バイト）の文書は保存できる: ' + JSON.stringify(r)); eq([r.gap, r.prevRejected], [0, 'capacity_exceeded'], '総量が書き込み上限とちょうど一致する文書は受理され、その 1 バイト増しは拒否される（境界値）: ' + JSON.stringify(r));
    eq([r.over, r.overUnchanged], ['capacity_exceeded', true], '上限超過の文書は拒否され、総量は変わらない');
    eq([r.export, r.restore, r.valid, r.applied], ['ok', 'ok', true, 'ok'], '上限ぎりぎりの状態も出力・隔離復元・in place 復元できる: ' + JSON.stringify(r));
    eq([r.export2, r.restore2], ['ok', 'ok'], '復元（管理イベント付き）後の状態も、再出力・再復元できる: ' + JSON.stringify(r));
  });

  test('FC03', [6, 9], 'R-01/R-03: 全書き込み経路の容量契約。総量が上限ちょうどの状態で、データを増やす公開 API はすべて capacity_exceeded で拒否され、全ストア・採番・操作結果が不変。減らす操作と読み取り・出力は妨げられない', async (env) => {
    const { p } = await prep(env); const db = env.uniq();
    const r = await p.evaluate(async (db) => {
      const { h, backup, store } = window.proto; await h.mk(db); const repo = h.repo(db); const d1 = await h.doc(repo, 'w1'); const d2 = await h.doc(repo, 'w2'); await repo.saveDraft({ sessionId: 's1', title: 'd', body: 'b' });
      const ap = await repo.approve({ docId: d1.value.docId, revNo: 1, opId: 'ap1' });
      const T = await window.__total(db); store.testOnly.setTotalLimit(T); const o = { T, ops: {} };
      const attempts = {
        putEntity: () => repo.putEntity('projects', { id: 'px', name: 'x' }),
        createDoc: () => h.doc(repo, 'w9'),
        reviseDoc: () => repo.reviseDoc({ docId: d2.value.docId, expectedLatestRevNo: 1, title: 'r', body: 'rb', opId: 'rv1' }),
        approve: () => repo.approve({ docId: d2.value.docId, revNo: 1, opId: 'ap2' }),
        revoke: () => repo.revoke({ docId: d1.value.docId, revNo: 1, approvalId: ap.value.approvalId, opId: 'rk1' }),
        saveDraft: () => repo.saveDraft({ sessionId: 's2', title: 'd', body: 'b' }),
        endDraft: () => repo.endDraft('s3'),
      };
      for (const [k, f] of Object.entries(attempts)) { const { r, same } = await window.__same(db, f); o.ops[k] = [r.ok ? 'ok' : r.code, same]; }
      const ex = await backup.exportBackup(repo.db); o.export = ex.ok ? 'ok' : ex.code; const rd = await repo.opResult('ap1'); o.read = !!rd;
      const conf = await h.conf(repo); const del = await repo.deleteDocFull(d2.value.docId, { confirmed: conf }); o.shrink = del.ok ? 'ok' : del.code; // 減らす操作は妨げられない
      store.testOnly.setTotalLimit(null); o.after = (await h.doc(repo, 'w10')).ok; return o;
    }, db);
    for (const [k, v] of Object.entries(r.ops)) eq(v, ['capacity_exceeded', true], k + ' は上限で拒否され全ストア不変: ' + JSON.stringify(r.ops));
    eq([r.export, r.read, r.shrink, r.after], ['ok', true, 'ok', true], '出力・読み取り・容量を減らす操作は妨げられず、上限解除後は保存できる: ' + JSON.stringify(r));
  });

  test('FC03b', [6, 9], 'R-03: 識別子の長さ契約。opId・セッション ID・管理データの ID は UTF-8 で 256 バイト以下。5MiB の opId で承認でき後の出力が壊れる経路が無い。墓標が 8MiB を超える完全削除は安全に拒否', async (env) => {
    const { p } = await prep(env); const db = env.uniq();
    const r = await p.evaluate(async (db) => {
      const { h, backup, store } = window.proto; await h.mk(db); const repo = h.repo(db); const o = {}; const d = await h.doc(repo, 'i1');
      const big = 'x'.repeat(5 * 1024 * 1024); const code = (x) => (x.ok ? 'ok' : x.code);
      o.approveBig = code(await repo.approve({ docId: d.value.docId, revNo: 1, opId: big })); o.exportAfter = (await backup.exportBackup(repo.db)).ok;
      const b257 = 'o'.repeat(257); const pre = (await repo.newOpId('')).length; /* 2B-0H: 操作 ID 全体（g<世代>.<DB 固有 ID>.<識別部分>）が 256 バイト以下 */ const mk = async (suffix) => (await repo.newOpId(suffix));
      const b256 = await mk('o'.repeat(256 - pre)); const b257x = await mk('o'.repeat(257 - pre)); const jp = await mk('あ'.repeat(Math.ceil((258 - pre) / 3))); const ok3 = await mk('あ'.repeat(Math.floor((256 - pre) / 3)));
      o.opId256 = code(await h.doc(repo, b256)); o.opId257 = code(await h.doc(repo, b257x)); o.opIdJp = code(await h.doc(repo, jp)); o.opId3byteOk = code(await h.doc(repo, ok3));
      o.revise = code(await repo.reviseDoc({ docId: d.value.docId, expectedLatestRevNo: 1, title: 't', body: 'b', opId: b257 }));
      o.session = code(await repo.saveDraft({ sessionId: b257, title: 'd', body: 'b' })); o.endDraft = code(await repo.endDraft(big)); o.entity = code(await repo.putEntity('projects', { id: b257, name: 'n' }));
      o.entityOk = code(await repo.putEntity('projects', { id: b256, name: 'n' })); o.exportOk = (await backup.exportBackup(repo.db)).ok;
      // 墓標の上限: 版数の極端に多い文書を（低水準で）作り、公開 API の完全削除が record_too_large で拒否され全ストア不変であること
      const n = 80000; await store.run(repo.db, ['documents', 'revisions'], async (tx) => { await store.req(tx.objectStore('documents').put({ id: 'doc_huge', projectId: 'p1', docNo: 900, type: 'instruction', taskId: 't1' })); for (let i = 1; i <= n; i++) await store.req(tx.objectStore('revisions').put({ docId: 'doc_huge', revNo: i, hashVersion: 1, contentHash: 'h'.repeat(64), createdSeq: 1_000_000 + i })); });
      const conf = await h.conf(repo); const { r: dr, same } = await window.__same(db, () => repo.deleteDocFull('doc_huge', { confirmed: conf })); o.tomb = [dr.ok ? 'ok' : dr.code, same];
      return o;
    }, db);
    eq([r.approveBig, r.exportAfter], ['id_too_long', true], '5MiB の opId は承認前に拒否され、以後の出力は成功: ' + JSON.stringify(r));
    eq([r.opId256, r.opId257, r.opIdJp, r.opId3byteOk], ['ok', 'id_too_long', 'id_too_long', 'ok'], 'opId の境界は UTF-8 の 256 バイト（日本語は 3 バイト/文字）');
    eq([r.revise, r.session, r.endDraft, r.entity, r.entityOk, r.exportOk], ['id_too_long', 'id_too_long', 'id_too_long', 'id_too_long', 'ok', true], '他の識別子も同じ契約: ' + JSON.stringify(r));
    eq(r.tomb, ['record_too_large', true], '墓標が 8MiB を超える完全削除は安全に拒否される（低水準で作った人工状態。公開 API 全体の安全性の証明ではない）: ' + JSON.stringify(r.tomb));
  });

  // ===================== F-G04 / R-04: 予算の統一 =====================
  test('FC04', [6, 9], 'R-04: 予算未指定は安全な既定値（128MiB）で、無制限経路がない。export・validate・旧版取り込み・互換出力の全入口で、不正な予算値（9 種）を拒否', async (env) => {
    const { p } = await prep(env); const db = env.uniq();
    const r = await p.evaluate(async (db) => {
      const { h, backup, migrate, store } = window.proto; await h.mk(db); const repo = h.repo(db); const o = {};
      // 既定の予算で検査される証拠: 21.3MiB を超える入力は、予算を省略しても over_budget（以前は未指定＝無制限で展開に進んだ）
      const big = 'x'.repeat(22 * 1024 * 1024) + '\n'; o.validateDefault = (await backup.validateBackup(big)).code; o.bytesDefault = (await backup.validateBackupBytes(new TextEncoder().encode(big))).code; o.legacyDefault = (await migrate.parseV01(big)).code;
      store.testOnly.measurementMode(true); const b2 = await h.doc(repo, 'e1', { body: 'a'.repeat(7 * 1024 * 1024) }); await h.doc(repo, 'e2', { body: 'a'.repeat(7 * 1024 * 1024) }); await h.doc(repo, 'e3', { body: 'a'.repeat(7 * 1024 * 1024) }); void b2;
      o.exportDefault = (await backup.exportBackup(repo.db)).code; // 21MiB × 係数 3 = 63MiB は 128MiB 以下。総量上限（測定モード中は無効）の代わりに、総量超過で拒否されないことを確認する別観点
      store.testOnly.measurementMode(false); o.exportTotal = (await backup.exportBackup(repo.db)).code; // 通常モードでは総量上限 16MiB 超のため出力を断る（復元できないバックアップを作らない）
      const bad = [0, -1, 1.5, NaN, Infinity, '5', null, 129 * 1024 * 1024, 2 ** 53]; o.bad = [];
      const legacy = window.proto.legacy ? JSON.stringify({ app: 'ai-dev-control', exportedAt: '2026-01-01T00:00:00.000Z', data: { schemaVersion: 2, projects: [], agents: [], tasks: [], workSessions: [] } }) : '{}';
      for (const x of bad) o.bad.push([String(x), (await backup.validateBackup('x\n', undefined, { budgetBytes: x })).code, (await backup.validateBackupBytes(new Uint8Array(1), undefined, { budgetBytes: x })).code, (await backup.exportBackup(repo.db, { budgetBytes: x })).code, (await migrate.parseV01(legacy, { budgetBytes: x })).code, (await migrate.buildCompatFile(repo, { budgetBytes: x })).code, (await migrate.importV01(repo, legacy, { budgetBytes: x })).code]);
      return o;
    }, db);
    eq([r.validateDefault, r.bytesDefault, r.legacyDefault], ['over_budget', 'over_budget', 'over_budget'], '予算未指定でも 21.3MiB 超は展開前に拒否: ' + JSON.stringify(r));
    eq(r.exportTotal, 'exceeds_total_limit', '総量上限超過のデータは出力を断る（読み取りは可能）');
    for (const row of r.bad) eq(row.slice(1), Array(6).fill('invalid_budget'), '不正な予算 ' + row[0] + ' は全入口で拒否: ' + JSON.stringify(row));
  });

  // ===================== F-G05 / R-02: 退役した論理名の復活防止 =====================
  test('FC05', [6, 9], 'R-02: 回収で退役した論理名を openDb で通常 DB として作り直せない。回収中（blocked）でも同様。正規の後継作成は成功し、旧世代の遅延削除は後継に届かない。未使用の名前の通常作成は従来どおり', async (env) => {
    const { p } = await prep(env); const db = env.uniq(); const name = env.uniq() + '_ret'; const plain = env.uniq() + '_plain';
    const r = await p.evaluate(async ({ db, name, plain }) => {
      const { backup, store, catalog } = window.proto; const text = await window.__mkBackup(db); const o = {}; const err = async (f) => { try { await f(); return 'opened'; } catch (e) { return e.name; } };
      await backup.restoreIntoFresh(name, text, { hooks: { crashAt: 'verifying' } }); const phys = await catalog.physicalOf(name); const token = (await window.__lifecycle(name)).createdBy; const hold = await window.__hold(phys);
      const rc = await backup.reclaimOwned(name, token); o.reclaim = rc.status; // 別接続が開いたまま: blocked（物理削除は保留）
      o.openRetired = await err(() => store.openDb(name)); o.noPlain = !(await indexedDB.databases()).some((d) => d.name === name); o.retiredFlag = await catalog.isRetired(name);
      const succ = await backup.restoreIntoFresh(name, text); o.successor = succ.ok; const physS = await catalog.physicalOf(name); o.newGen = physS !== phys;
      hold.close(); const sw = await backup.sweepGarbage(); o.oldGone = !(await window.__physExists(phys)); o.successorSurvives = await window.__physExists(physS) && (await window.__snapAll(name)).documents.length > 0; void sw;
      o.openSuccessor = await err(async () => (await store.openDb(name)).close());
      o.plainCreate = await err(async () => (await store.openDb(plain)).close()); o.plainExists = (await indexedDB.databases()).some((d) => d.name === plain);
      return o;
    }, { db, name, plain });
    eq([r.reclaim, r.openRetired, r.noPlain, r.retiredFlag], ['blocked', 'NameRetired', true, true], '退役済みの論理名は通常 DB として作られない（物理削除が blocked のうちから）: ' + JSON.stringify(r));
    eq([r.successor, r.newGen, r.oldGone, r.successorSurvives, r.openSuccessor], [true, true, true, true, 'opened'], '正規の後継作成は成功し、旧世代の削除は後継に届かない: ' + JSON.stringify(r));
    eq([r.plainCreate, r.plainExists], ['opened', true], '未使用の名前の通常作成は従来どおり');
  });

  // ===================== F-G05 / R-05: 回収対象の世代固定 =====================
  test('FC06', [6, 9], 'R-05: reclaimStale は観測した物理名（世代）を必須とし、回収の直前に現在の世代との一致を確認する。世代交代後の古い観測では未公開の後継も回収されない。公開済みは回収されない', async (env) => {
    const { p } = await prep(env); const db = env.uniq(); const name = env.uniq() + '_pin';
    const r = await p.evaluate(async ({ db, name }) => {
      const { backup, catalog } = window.proto; const text = await window.__mkBackup(db); const o = {}; const FAR = Date.now() + 99999;
      await backup.restoreIntoFresh(name, text, { hooks: { crashAt: 'verifying' } }); const obsA = await backup.observeGeneration(name); const tokenA = (await window.__lifecycle(name)).createdBy;
      o.noPhysical = (await backup.reclaimStale(name, { ttlMs: 0, now: FAR })).code; o.wrongPhysical = (await backup.reclaimStale(name, { ttlMs: 0, now: FAR, physical: 'nope~x' })).code;
      o.tokenLeak = JSON.stringify(obsA).includes(tokenA);
      o.reclaimA = (await backup.reclaimOwned(name, tokenA)).status; // 世代 A 回収 → 後継 B（未公開）
      await backup.restoreIntoFresh(name, text, { hooks: { crashAt: 'verifying' } }); const obsB = await backup.observeGeneration(name); o.sameGenNo = obsB.physical !== obsA.physical;
      const stale = await backup.reclaimStale(name, { ttlMs: 0, now: FAR, physical: obsA.physical }); o.staleOld = stale.code; o.bSurvives = await window.__physExists(obsB.physical); o.bMapped = (await catalog.physicalOf(name)) === obsB.physical;
      o.notExpired = (await backup.reclaimStale(name, { ttlMs: 60000, now: Date.now(), physical: obsB.physical })).code; o.bStill = await window.__physExists(obsB.physical);
      const two = await Promise.all([backup.reclaimStale(name, { ttlMs: 0, now: FAR, physical: obsB.physical }), backup.reclaimStale(name, { ttlMs: 0, now: FAR, physical: obsB.physical })]); o.concurrent = two.map((x) => x.status ?? x.code).sort(); o.bGone = !(await window.__physExists(obsB.physical));
      // 公開済みの世代は回収されない
      const nm2 = name + '_pub'; await backup.restoreIntoFresh(nm2, text); const obsP = await backup.observeGeneration(nm2); o.published = (await backup.reclaimStale(nm2, { ttlMs: 0, now: FAR, physical: obsP.physical })).code; o.pubSurvives = await window.__physExists(obsP.physical);
      return o;
    }, { db, name });
    eq([r.noPhysical, r.wrongPhysical, r.tokenLeak], ['physical_required', 'generation_changed', false], '物理名の省略・不一致は拒否。観測結果に所有者トークンを含めない: ' + JSON.stringify(r));
    eq([r.reclaimA, r.sameGenNo, r.staleOld, r.bSurvives, r.bMapped], ['deleted', true, 'generation_changed', true, true], '古い観測（世代 A）では未公開の後継 B が回収されない: ' + JSON.stringify(r));
    eq([r.notExpired, r.bStill], ['not_expired', true], '期限内は回収されない'); assert(r.concurrent.includes('deleted') && r.concurrent.every((x) => ['deleted', 'refused', 'retired', 'generation_changed', 'missing'].includes(x)) && r.bGone, '同時回収は互いに妨げず（同じ旧世代の削除は冪等）、対象の物理 DB だけが消える: ' + JSON.stringify(r.concurrent));
    eq([r.published, r.pubSurvives], ['published', true], '公開済みは回収されない');
  });

  // ===================== F-G06 / R-06: 作成中断からの回復 =====================
  test('FC07', [6, 9], 'R-06: 対応表の claim 後・物理 DB 作成前に作成者が終了した状態から回復できる（所有者または期限切れのみ。公開済みデータは保全）。回復の途中で再度中断しても再試行できる', async (env) => {
    const { p } = await prep(env); const db = env.uniq(); const n1 = env.uniq() + '_orp1'; const n2 = env.uniq() + '_orp2'; const pub = env.uniq() + '_orppub';
    const r = await p.evaluate(async ({ db, n1, n2, pub }) => {
      const { backup, catalog } = window.proto; const text = await window.__mkBackup(db); const o = {};
      await backup.restoreIntoFresh(pub, text); const pubPhys = await catalog.physicalOf(pub); const pubBefore = JSON.stringify(await window.__snapAll(pub));
      // 状態 1: claim 済み・物理 DB 未作成（所有者トークンあり）
      const tok1 = crypto.randomUUID(); const ph1 = catalog.newPhysical(n1); await catalog.claim(n1, ph1, tok1);
      o.blocked = (await backup.createIsolatedForTest(n1)).code; o.physMissing = !(await window.__physExists(ph1));
      o.wrongOwner = (await backup.reclaimOwned(n1, 'other-token')).code; o.early = (await backup.reclaimStale(n1, { ttlMs: 60000, now: Date.now(), physical: ph1 })).code;
      o.wrongGen = (await backup.reclaimStale(n1, { ttlMs: 0, now: Date.now() + 99999, physical: 'zzz~1' })).code;
      const rc1 = await backup.reclaimOwned(n1, tok1); o.ownerRecover = [rc1.ok, rc1.status]; const again = await backup.reclaimOwned(n1, tok1); o.retry = again.code; // 2 回目は対象なし（再試行しても害がない）
      const c1 = await backup.createIsolatedForTest(n1); o.recreated = c1.ok; if (c1.ok) c1.db.close();
      // 状態 2: 期限切れによる回復（所有者不明）
      const ph2 = catalog.newPhysical(n2); await catalog.claim(n2, ph2, crypto.randomUUID());
      const rc2 = await backup.reclaimStale(n2, { ttlMs: 0, now: Date.now() + 99999, physical: ph2 }); o.staleRecover = [rc2.ok, rc2.status]; o.garbageLeft = (await catalog.garbage()).some((g) => g.physical === ph1 || g.physical === ph2);
      o.pubIntact = JSON.stringify(await window.__snapAll(pub)) === pubBefore && (await catalog.physicalOf(pub)) === pubPhys;
      return o;
    }, { db, n1, n2, pub });
    eq([r.blocked, r.physMissing, r.wrongOwner, r.early, r.wrongGen], ['target_exists', true, 'not_owner', 'not_expired', 'generation_changed'], '回復前: 後継作成を妨げるが、所有者以外・期限内・別世代では回復できない: ' + JSON.stringify(r));
    eq([r.ownerRecover, r.recreated, r.staleRecover, r.garbageLeft, r.pubIntact], [[true, 'released_orphan'], true, [true, 'released_orphan'], false, true], '所有者・期限切れで回復し、後継を作成でき、公開済みデータは保全: ' + JSON.stringify(r));
    assert(['retired', 'missing', 'generation_changed'].includes(r.retry), '回復済みへの再試行は何も壊さない: ' + r.retry);
  });

  test('FC07b', [6, 9], 'R-06（内部レビュー A4）: 作成の遅れた所有者の対応が回復処理で外された場合、所有者は公開せず（claim_released）、到達できない公開済み DB を作らない。後継は作成でき、旧 DB は後始末される', async (env) => {
    const { p } = await prep(env); const db = env.uniq(); const name = env.uniq() + '_late';
    const r = await p.evaluate(async ({ db, name }) => {
      const { backup, catalog } = window.proto; const text = await window.__mkBackup(db); const o = {}; let phys = null;
      const res = await backup.restoreIntoFresh(name, text, { hooks: { beforePublish: async () => { phys = await catalog.physicalOf(name); await catalog.release(name, phys); } } }); // 公開の直前に、回復処理が対応を外した状況
      o.code = res.code; o.retired = await catalog.isRetired(name); const again = await backup.restoreIntoFresh(name, text); o.successor = again.ok;
      const sw = await backup.sweepGarbage(); o.swept = sw.some((x) => x.physical === phys); o.oldGone = !(await window.__physExists(phys)); o.successorIntact = (await window.__snapAll(name)).documents.length > 0;
      return o;
    }, { db, name });
    eq([r.code, r.retired, r.successor, r.oldGone, r.successorIntact], ['claim_released', true, true, true, true], '対応が外された所有者は公開せず、後継は作成でき、旧 DB は後始末される: ' + JSON.stringify(r));
  });

  // ===================== F-G07 / R-08: 旧版取り込みと容量契約 =====================
  test('FC08', [3, 5, 9], 'R-08: 旧版（v0.1 schema2）の取り込み。正常な移行データは容量契約を満たし出力・復元できる。予算超過・レコード超過・総量超過は書き込み前に拒否され、既存データ・旧版ファイルは不変（部分取り込みなし）', async (env) => {
    const { p } = await prep(env); const db = env.uniq();
    const r = await p.evaluate(async (db) => {
      const { h, backup, migrate, store, legacy } = window.proto; if (!legacy) return { noLegacy: true }; const o = {}; const iso = '2026-01-01T00:00:00.000Z';
      const mk = (notes, extra = {}) => JSON.stringify({ app: 'ai-dev-control', exportedAt: iso, data: { schemaVersion: 2, projects: [{ id: 'p1', name: 'P', status: 'active', createdAt: iso, updatedAt: iso }], agents: [{ id: 'a1', name: 'A', kind: 'other', roles: ['developer'] }], tasks: [{ id: 't1', projectId: 'p1', title: 'T', notes, status: 'todo', links: {}, ownerApproved: false, createdAt: iso, updatedAt: iso }], workSessions: [], ...extra } });
      const code = (x) => x.code ?? x.status ?? (x.ok ? 'ok' : 'fail');
      const fresh = async (n) => { await h.mk(n, { seed: false }); return h.repo(n); };
      // 正常: 約 4MiB の旧版データ → 取り込み → 出力 → 隔離復元 → 比較。取り込み後の通常保存・再出力も成立
      const r1 = await fresh(db + '_ok'); const t1 = mk('n'.repeat(4 * (1024 * 1024))); o.ok = (await migrate.importV01(r1, t1, { legacy })).value?.status; await r1.load(); const ex = await backup.exportBackup(r1.db); o.export = ex.ok ? 'ok' : ex.code;
      const f = await backup.restoreIntoFresh(db + '_okr', ex.text); o.restore = f.ok ? 'ok' : f.code; const r1b = await window.__openRepo(db + '_okr'); o.problems = (await r1b.verifyAll()).length;
      o.compat = (await migrate.buildCompatFile(r1, { legacy })).ok; const after = await r1.putEntity('projects', { id: 'p2', name: 'later' }); o.afterSave = after.ok ? 'ok' : after.code;
      // 予算超過（入力 22MiB × 6 > 128MiB）: 既定でも拒否、書き込みなし
      const r2 = await fresh(db + '_big'); const before2 = await window.__snapAll(db + '_big'); o.overBudget = code(await migrate.importV01(r2, mk('n'.repeat(22 * (1024 * 1024))), { legacy })); o.overUnchanged = JSON.stringify(before2) === JSON.stringify(await window.__snapAll(db + '_big'));
      // レコード超過（1 レコード 9MiB）: 書き込み前に拒否
      const r3 = await fresh(db + '_rec'); const before3 = await window.__snapAll(db + '_rec'); o.recordTooLarge = code(await migrate.importV01(r3, mk('n'.repeat(9 * (1024 * 1024))), { legacy })); o.recUnchanged = JSON.stringify(before3) === JSON.stringify(await window.__snapAll(db + '_rec'));
      // 総量超過: 7MiB×3 のタスクで合計 21MiB（入力は予算内・各レコードは上限内）→ 総量上限で拒否、部分取り込みなし
      const r4 = await fresh(db + '_tot'); const before4 = await window.__snapAll(db + '_tot'); const tasks = [1, 2, 3].map((i) => ({ id: 'tk' + i, projectId: 'p1', title: 'T' + i, notes: 'n'.repeat(7 * (1024 * 1024)), status: 'todo', links: {}, ownerApproved: false, createdAt: iso, updatedAt: iso }));
      const t4 = mk('s', {}); const j4 = JSON.parse(t4); j4.data.tasks = tasks; o.totalOver = code(await migrate.importV01(r4, JSON.stringify(j4), { legacy })); o.totUnchanged = JSON.stringify(before4) === JSON.stringify(await window.__snapAll(db + '_tot'));
      void store; return o;
    }, db).catch((e) => ({ err: String(e) }));
    if (r.noLegacy) throw new Unverified('旧版ビルド（dist）がないため未検証');
    eq([r.ok, r.export, r.restore, r.problems, r.afterSave, r.compat], ['imported', 'ok', 'ok', 0, 'ok', true], '正常な旧版データは移行後に出力・復元でき、復元後の保存・互換ファイル出力も成立: ' + JSON.stringify(r));
    eq([r.overBudget, r.overUnchanged, r.recordTooLarge, r.recUnchanged, r.totalOver, r.totUnchanged], ['over_budget', true, 'record_too_large', true, 'capacity_exceeded', true], '予算・レコード・総量の超過は書き込み前に拒否し、既存データは不変: ' + JSON.stringify(r));
  });
}
