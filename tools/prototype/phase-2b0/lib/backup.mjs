// 完全バックアップ（NDJSON v3）と復元の試作（docs/v0.2/backup-spec.md）。製品コードではない。
// 設計意図:
//  - 出力は 1 つの readonly トランザクションで全可搬ストアと state を読む（途中で他タブが保存しても一貫した断面）。
//  - 検証は書き込みの前にすべて行い、1 つでも失敗したら DB を一切変更しない（異常時 DB 不変）。
//  - 復元は単一 readwrite トランザクションで「epoch・writable・リースのトークン・復元フラグ・確認時の changeSeq/draftSeq」を再検査してから置換する。
//    確認後に他タブが保存していたら abort（古い状態を黙って上書きしない）。
//  - 環境固有（meta の lease/restore/migration、legacyArchive）は可搬形式に含めず、復元でも保持する。
import { req, run, verifySnapshot, openDb, deleteDb, INITIAL_STATE } from './store.mjs';
import { parseStrictJson } from './strict-json.mjs';
import { sha256Hex } from './canonical.mjs';

export const PORTABLE = ['projects', 'agents', 'tasks', 'workSessions', 'counters', 'documents', 'revisions', 'links', 'approvals', 'templates', 'drafts', 'endedDrafts', 'events', 'opResults'];
const KP = { counters: 'key', revisions: ['docId', 'revNo'], opResults: 'opId' };
const keyOf = (s, v) => { const kp = KP[s] ?? 'id'; return Array.isArray(kp) ? kp.map((k) => v[k]).join('\u0000') : v[kp]; };
export const LIMITS = { maxBytes: 512 * 1024 * 1024, maxLine: 8 * 1024 * 1024, maxLines: 2_000_000 };
/** メモリ予算モデル（試作の仮定。2B-0C の実測で保守側に検証する）。単位はすべて UTF-8 バイト数（文字列長ではない）。
 *  ピークの目安 = 係数 × 入力の UTF-8 バイト数。export: 読み出したレコード＋NDJSON 行配列＋結合文字列で約 3 倍。
 *  import/復元: バイト列＋復号文字列＋行配列＋解析済みオブジェクト＋IDB 書き込み時の複製で約 6 倍。係数は ASCII（最悪ケース）で測る。 */
export const MEMORY_FACTORS = { export: 3, import: 6 };
const utf8Len = (s) => new TextEncoder().encode(s).length;

/** 先にカーソルで推定サイズだけを数える（レコードを保持しない＝メモリを使わない）。予算超過なら getAll せず中止する。 */
const sizePass = async (tx, budget, signal) => {
  let n = 0;
  for (const s of PORTABLE) {
    await new Promise((res, rej) => { const c = tx.objectStore(s).openCursor(); c.onerror = () => rej(c.error); c.onsuccess = () => { const cur = c.result; if (!cur) return res(); n += utf8Len(JSON.stringify(cur.value)) + 40; if (n > budget || signal?.aborted) return res(); cur.continue(); }; });
    if (n > budget) return n;
  }
  return n;
};
export async function exportBackup(db, { budgetBytes = Infinity, signal = null } = {}) {
  const r = await run(db, ['meta', ...PORTABLE], async (tx) => {
    const st = await req(tx.objectStore('meta').get('state')); const data = {};
    // 予算超過・取消は読み込み前に中止（完成フッターも出さない）。予算は「推定 UTF-8 バイト × export 係数」で判定する。
    if (Number.isFinite(budgetBytes) && (await sizePass(tx, budgetBytes / MEMORY_FACTORS.export, signal)) * MEMORY_FACTORS.export > budgetBytes) return { over: true };
    if (signal?.aborted) return { cancelled: true };
    for (const s of PORTABLE) data[s] = await req(tx.objectStore(s).getAll());
    return { st, data };
  }, { mode: 'readonly' });
  if (!r.ok) return { ok: false, code: r.code };
  if (r.value.over) return { ok: false, code: 'over_budget' };
  if (r.value.cancelled) return { ok: false, code: 'cancelled' };
  const { st, data } = r.value;
  const counts = {}; const lines = [];
  for (const s of PORTABLE) { const rows = data[s].slice().sort((a, b) => (keyOf(s, a) < keyOf(s, b) ? -1 : keyOf(s, a) > keyOf(s, b) ? 1 : 0)); counts[s] = rows.length; for (const v of rows) lines.push(JSON.stringify({ type: 'rec', store: s, value: v })); }
  const header = JSON.stringify({ type: 'header', format: 'adc-backup', formatVersion: 3, schemaVersion: 3, hashVersion: 1, stores: PORTABLE, counts, changeSeq: st.changeSeq, draftSeq: st.draftSeq });
  const body = header + '\n' + lines.map((l) => l + '\n').join('');
  const digest = await sha256Hex(body); // 非同期ハッシュはトランザクション終了後
  return { ok: true, text: body + JSON.stringify({ type: 'footer', complete: true, counts, sha256: digest }) + '\n', snapshot: { epoch: st.epoch, changeSeq: st.changeSeq, draftSeq: st.draftSeq } };
}

/** バイト列の入力（ファイル）用。復号の「前」に UTF-8 バイト数でサイズ・予算を検査し、不正な UTF-8 は fatal 復号で拒否する。
 *  文字列長ではなくバイト数で判定する（日本語は 1 文字 3 バイト・UTF-16 では 1 単位）。取消は復号・解析の前と、行解析の区切りで確認する。 */
export async function validateBackupBytes(bytes, limits = LIMITS, { budgetBytes = Infinity, signal = null } = {}) {
  const fail = (code, detail) => ({ ok: false, code, detail });
  if (!(bytes instanceof Uint8Array)) return fail('not_bytes');
  if (bytes.length > limits.maxBytes) return fail('too_large');
  if (bytes.length * MEMORY_FACTORS.import > budgetBytes) return fail('over_budget'); // 全体を展開する前に拒否
  if (signal?.aborted) return fail('cancelled');
  let text; try { text = new TextDecoder('utf-8', { fatal: true }).decode(bytes); } catch { return fail('invalid_utf8'); }
  return validateBackup(text, limits, { signal });
}

/** 検証のみ（書き込まない）。成功すると { ok, header, data }。 */
export async function validateBackup(text, limits = LIMITS, { signal = null } = {}) {
  const fail = (code, detail) => ({ ok: false, code, detail });
  if (typeof text !== 'string') return fail('not_text');
  if (new Blob([text]).size > limits.maxBytes) return fail('too_large'); // UTF-8 バイト数。不正 UTF-8 の検出は、ファイルを読む境界の TextDecoder(fatal) で行う（U+FFFD は正当な利用者文字として許す）
  if (!text.endsWith('\n')) return fail('truncated_or_no_final_lf');
  const raw = text.split('\n'); raw.pop();
  if (raw.length > limits.maxLines) return fail('too_many_lines');
  if (raw.some((l) => l.length > limits.maxLine)) return fail('line_too_large');
  if (raw.length < 2) return fail('truncated');
  let header, footer; const recs = [];
  try {
    header = parseStrictJson(raw[0]); footer = parseStrictJson(raw.at(-1));
    for (let i = 1; i < raw.length - 1; i++) { recs.push(parseStrictJson(raw[i])); if (i % 500 === 0) { await new Promise((r) => setTimeout(r)); if (signal?.aborted) return fail('cancelled'); } } // 区切りごとに取消を確認
  } catch (e) { return fail('bad_json', e.message); }
  if (signal?.aborted) return fail('cancelled');
  if (header.type !== 'header' || header.format !== 'adc-backup') return fail('bad_header');
  if (header.formatVersion !== 3 || header.schemaVersion !== 3 || header.hashVersion !== 1) return fail('unknown_version');
  if (JSON.stringify(header.stores) !== JSON.stringify(PORTABLE)) return fail('unknown_or_missing_store');
  if (!Number.isSafeInteger(header.changeSeq) || header.changeSeq < 0 || !Number.isSafeInteger(header.draftSeq) || header.draftSeq < 0) return fail('bad_seq');
  if (footer.type !== 'footer' || footer.complete !== true) return fail('no_complete_footer');
  const bodyLen = raw.slice(0, -1).reduce((n, l) => n + l.length + 1, 0);
  if ((await sha256Hex(text.slice(0, bodyLen))) !== footer.sha256) return fail('digest_mismatch');
  const counts = Object.fromEntries(PORTABLE.map((s) => [s, 0])); const data = Object.fromEntries(PORTABLE.map((s) => [s, []])); const seen = new Set();
  for (const r of recs) {
    if (r.type !== 'rec' || !PORTABLE.includes(r.store) || typeof r.value !== 'object' || r.value === null) return fail('bad_record');
    const k = r.store + '|' + keyOf(r.store, r.value); if (seen.has(k)) return fail('duplicate_primary_key', k); seen.add(k);
    counts[r.store]++; data[r.store].push(r.value);
  }
  if (JSON.stringify(counts) !== JSON.stringify(header.counts) || JSON.stringify(counts) !== JSON.stringify(footer.counts)) return fail('count_mismatch');
  const problems = await verifySnapshot(data);
  if (problems.length) return fail('integrity', problems);
  return { ok: true, header, data };
}

/** リース＋復元フラグの取得。fencing: gen が単調増加し、旧所有者のトークンでは解除・書き込みできない。
 *  不変条件: 期限の判定時刻は、トランザクション内で状態を読んだ後に評価する（待機中の期限切れを見逃さない）。 */
export async function acquireRestoreLease(repo, owner, { ttlMs = 30000 } = {}) {
  return run(repo.db, ['meta'], async (tx, abort) => {
    const st = await req(tx.objectStore('meta').get('state')); const now = repo.clock();
    if (st.epoch !== repo.ctx.epoch) return abort('stale_epoch');
    if (st.lease && now <= st.lease.expiresAt) return abort('lease_held');
    const gen = (st.lease?.gen ?? 0) + 1; const token = crypto.randomUUID();
    st.lease = { owner, token, gen, expiresAt: now + ttlMs }; st.restore = { owner, token, startedAt: now };
    await req(tx.objectStore('meta').put(st)); return { token, gen };
  });
}
export async function releaseRestoreLease(repo, token) {
  return run(repo.db, ['meta'], async (tx) => {
    const st = await req(tx.objectStore('meta').get('state'));
    if (!st.lease || st.lease.token !== token) return { released: false }; // 後継のリースは解除しない
    st.lease = null; st.restore = null; await req(tx.objectStore('meta').put(st)); return { released: true };
  });
}

const isSeq = (n) => Number.isSafeInteger(n) && n >= 0;
/** 置換。confirmed は確認時点の { epoch, changeSeq, draftSeq }（3 つとも必須。欠落・型違いは書き込み前に拒否）。
 *  signal（AbortSignal）が中止されたらトランザクションを abort し、何も変更しない。コミット後の中止は無効（完了を取消として扱わない）。
 *  hooks.afterPuts はテスト用の注入点（置換の途中で呼ばれる）。 */
export async function applyRestore(repo, parsed, { token, confirmed, signal = null, hooks = {} }) {
  if (!confirmed || !isSeq(confirmed.epoch) || !isSeq(confirmed.changeSeq) || !isSeq(confirmed.draftSeq)) return { ok: false, code: 'confirmation_required' };
  return run(repo.db, ['meta', ...PORTABLE], async (tx, abort) => {
    const m = tx.objectStore('meta'); const st = await req(m.get('state')); const now = repo.clock(); // 状態を読んだ後に時刻を評価する
    if (st.epoch !== repo.ctx.epoch) return abort('stale_epoch');
    if (!st.writable) return abort('not_writable');
    if (!st.lease || st.lease.token !== token || now > st.lease.expiresAt) return abort('lease_lost');
    if (!st.restore || st.restore.token !== token) return abort('restore_flag_lost');
    if (st.epoch !== confirmed.epoch || st.changeSeq !== confirmed.changeSeq || st.draftSeq !== confirmed.draftSeq) return abort('changed_since_confirmation');
    if (signal?.aborted) return abort('cancelled');
    const curCtr = await req(tx.objectStore('counters').getAll()); // 採番は高水位統合: max(現在値, ファイル値, 最大 docNo+1)（巻き戻して番号を再利用しない）
    for (const s of PORTABLE) { const o = tx.objectStore(s); await req(o.clear()); for (const v of parsed.data[s]) await req(o.put(v)); if (signal?.aborted) return abort('cancelled'); }
    await hooks.afterPuts?.(); if (signal?.aborted) return abort('cancelled');
    const merged = new Map(parsed.data.counters.map((c) => [c.key, c.value]));
    for (const c of curCtr) merged.set(c.key, Math.max(merged.get(c.key) ?? 0, c.value));
    for (const d of parsed.data.documents) { const k = 'docSeq:' + d.projectId; merged.set(k, Math.max(merged.get(k) ?? 0, d.docNo + 1)); }
    for (const [key, value] of merged) await req(tx.objectStore('counters').put({ key, value }));
    // 両変更番号は現在・ファイル・復元後の行の最大値より大きくする
    const maxRow = Math.max(0, ...parsed.data.events.map((e) => e.createdSeq ?? 0), ...parsed.data.revisions.map((r) => r.createdSeq ?? 0), ...parsed.data.approvals.map((a) => a.createdSeq ?? 0));
    st.changeSeq = Math.max(st.changeSeq, parsed.header.changeSeq, maxRow) + 1;
    st.draftSeq = Math.max(st.draftSeq, parsed.header.draftSeq) + 1;
    st.epoch += 1; st.managedRevision += 1; st.lease = null; st.restore = null;
    await req(m.put(st)); await req(tx.objectStore('events').put({ id: 'ev_restore_' + st.epoch, createdSeq: st.changeSeq, kind: 'restore', entityId: null }));
    return { epoch: st.epoch, changeSeq: st.changeSeq };
  });
}

/** 破損した DB は残したまま、正常バックアップを「新しい隔離領域（別名 DB）」へ復元する（Q-04）。元 DB は開かない・変更しない。
 *  所有権: 領域を「作成した」呼び出し（upgradeneeded を受けた 1 者だけ）が所有者。所有者だけが復元し、失敗時に自分の領域だけを削除する。
 *  既存名（他者が作成済み）は target_exists で拒否し、一切触れない・消さない。 */
export async function restoreIntoFresh(newName, text, { hooks = {}, signal = null, budgetBytes = Infinity } = {}) {
  // 入力は検証済み結果・文字列・バイト列のいずれか。バイト列は復号前に UTF-8 バイト数と予算で拒否する（領域を作る前）。
  const v = text instanceof Uint8Array ? await validateBackupBytes(text, LIMITS, { budgetBytes, signal }) : typeof text === 'string' ? await validateBackup(text, LIMITS, { signal }) : text; if (!v.ok) return v;
  if (signal?.aborted) return { ok: false, code: 'cancelled' };
  const token = crypto.randomUUID(); let created = false;
  let db; try { db = await openDb(newName, { creatorToken: token, onCreated: () => { created = true; } }); } catch (e) { return { ok: false, code: created ? 'open_failed_after_create' : 'open_failed', detail: e.message }; }
  if (!created) { db.close(); return { ok: false, code: 'target_exists' }; }
  const r = await run(db, ['meta', ...PORTABLE], async (tx, abort) => {
    const st0 = await req(tx.objectStore('meta').get('state')); if (st0.createdBy !== token) return abort('not_owner');
    for (const s of PORTABLE) { const o = tx.objectStore(s); for (const x of v.data[s]) await req(o.put(x)); }
    if (hooks.failAt === 'after_puts') throw Object.assign(new Error('injected'), { code: 'injected_after_puts' });
    await hooks.afterPuts?.();
    if (signal?.aborted) return abort('cancelled');
    const st = INITIAL_STATE(); st.changeSeq = v.header.changeSeq + 1; st.draftSeq = v.header.draftSeq + 1; st.epoch = 1; st.createdBy = token;
    await req(tx.objectStore('meta').put(st)); return true;
  });
  db.close();
  if (!r.ok) await deleteOwned(newName, token); // 自分が作成した領域だけを片付ける
  return r.ok ? { ok: true } : { ok: false, code: r.code };
}
/** 作成トークンが一致する場合に限り削除する（他者の領域を消さない）。 */
export async function deleteOwned(name, token) {
  let db; try { db = await openDb(name, { create: false }); } catch { return false; }
  const st = (await run(db, ['meta'], async (tx) => req(tx.objectStore('meta').get('state')), { mode: 'readonly' })).value; db.close();
  if (st?.createdBy !== token) return false; await deleteDb(name); return true;
}
