// 完全バックアップ（NDJSON v3）と復元の試作（docs/v0.2/backup-spec.md）。製品コードではない。
// 設計意図:
//  - 出力は 1 つの readonly トランザクションで全可搬ストアと state を読む（途中で他タブが保存しても一貫した断面）。
//  - 検証は書き込みの前にすべて行い、1 つでも失敗したら DB を一切変更しない（異常時 DB 不変）。
//  - 復元は単一 readwrite トランザクションで「epoch・writable・リースのトークン・復元フラグ・確認時の changeSeq/draftSeq」を再検査してから置換する。
//    確認後に他タブが保存していたら abort（古い状態を黙って上書きしない）。
//  - 環境固有（meta の lease/restore/migration、legacyArchive）は可搬形式に含めず、復元でも保持する。
import { parseTag, req, run, verifySnapshot, INITIAL_STATE, isSeq, canAdvance, advance, MAX_RECORD_LINE_BYTES, freezeInput, valueProblem, isPosInt, recordLineBytes, PORTABLE_STORES, portableBytes, totalLimit } from './store.mjs';
import { createIsolated, reclaimOwned } from './isolated.mjs';
import * as catalog from './catalog.mjs';
import { parseStrictJson } from './strict-json.mjs';
import { sha256Hex } from './canonical.mjs';
import { utf8Bytes } from './utf8.mjs';

export const PORTABLE = PORTABLE_STORES; // 容量計算（store.mjs）と同じ一覧。食い違うと「保存できたのに復元できない」が起きる
const KP = { counters: 'key', revisions: ['docId', 'revNo'], opResults: 'opId' };
export const keyOf = (s, v) => { const kp = KP[s] ?? 'id'; return Array.isArray(kp) ? JSON.stringify(kp.map((k) => v[k])) : v[kp]; }; // 複合キーは JSON 配列（区切り文字を含む ID でも衝突しない）
export const LIMITS = { maxBytes: 512 * 1024 * 1024, maxLine: MAX_RECORD_LINE_BYTES, maxLines: 2_000_000 }; /* 最大行＝レコード容量契約（store.mjs）。保存側と同じ値 */
/** メモリ予算モデル（試作の仮定。2B-0C の実測で保守側に検証する）。単位はすべて UTF-8 バイト数（文字列長ではない）。
 *  ピークの目安 = 係数 × 入力の UTF-8 バイト数。export: 読み出したレコード＋NDJSON 行配列＋結合文字列で約 3 倍。
 *  import/復元: バイト列＋復号文字列＋行配列＋解析済みオブジェクト＋IDB 書き込み時の複製で約 6 倍。係数は ASCII（最悪ケース）で測る。 */
export const MEMORY_FACTORS = { export: 3, import: 6 };
const utf8Len = utf8Bytes; // 中間バッファを作らない計数（HR-09）
/** 復元入口の既定のメモリ予算（UTF-8 バイト）。呼び出し側が budgetBytes を明示しない限りこの値が適用される（「未指定＝無制限」の入口を作らない）。
 *  無制限にしたい場合（計測など）は Infinity を明示すること。 */
export const DEFAULT_BUDGET_BYTES = 128 * 1024 * 1024;
/** 最大行は仕様どおり UTF-8 バイトで判定する（文字列長ではない。日本語は 1 文字 3 バイト）。長さ×3 を超えない行は計算を省く。 */
/** 行数が多くても安全な最大値（可変長引数の展開はスタックを使い果たすので使わない）。 */
const maxBy = (rows, f) => rows.reduce((m, r) => Math.max(m, r[f] ?? 0), 0);
/** 予算の検査値。有限の正の数のみ有効（Infinity・NaN・0・負数・非数値は拒否。比較が常に偽になって検査を迂回するのを防ぐ）。undefined は「呼び出し側の既定」。 */
/** 通常 API が受け付ける予算の上限（既定と同じ 128MiB）。呼び出し側は予算を厳しくできるが、緩められない。規模測定用の経路（measurement）だけが上限を外す。 */
export const MAX_BUDGET_BYTES = 128 * 1024 * 1024;
const MEASURE = Symbol('adc.measurement'); // 非公開。measurement 以外から付けられない
const ceilingOf = (o) => (o?.[MEASURE] === true ? Number.MAX_SAFE_INTEGER : MAX_BUDGET_BYTES);
const validBudget = (b, ceiling = MAX_BUDGET_BYTES) => Number.isSafeInteger(b) && b > 0 && b <= ceiling; // 正の安全整数のみ（Infinity・NaN・0・負数・小数・非数値・上限超過は拒否）
const lineTooLarge = (l, max) => l.length * 3 > max && utf8Len(l) > max;

/** 正準行（ストア順・主キー順）。出力と、読み戻し検証のダイジェストが同じ並びを使う。 */
const canonicalLines = (data) => PORTABLE.flatMap((s) => data[s].slice().sort((a, b) => (keyOf(s, a) < keyOf(s, b) ? -1 : keyOf(s, a) > keyOf(s, b) ? 1 : 0)).map((v) => JSON.stringify({ store: s, value: v })));
export const contentDigest = (data) => sha256Hex(canonicalLines(data).join('\n'));

/** 検証済み入力の封印（INV-03）。validateBackup が返す結果だけがここに登録され、書き込み入口はこの登録を要求する。
 *  登録済みの結果は deep-freeze されており、呼び出し側が検証後に内容を変更できない。複製して改変した偽物は登録されないので受理されない。 */
const SEALED = new WeakMap();
const deepFreeze = (o) => { if (o && typeof o === 'object' && !Object.isFrozen(o)) { Object.freeze(o); for (const v of Object.values(o)) deepFreeze(v); } return o; };

/** 先にカーソルで推定サイズだけを数える（レコードを保持しない＝メモリを使わない）。予算超過なら getAll せず中止する。 */
const sizePass = async (tx, budget, signal) => {
  let n = 0;
  for (const s of PORTABLE) {
    await new Promise((res, rej) => { const c = tx.objectStore(s).openCursor(); c.onerror = () => rej(c.error); c.onsuccess = () => { const cur = c.result; if (!cur) return res(); n += utf8Len(JSON.stringify(cur.value)) + 40; if (n > budget || signal?.aborted) return res(); cur.continue(); }; });
    if (n > budget) return n;
  }
  return n;
};
export async function exportBackup(db, opts = {}) {
  let { budgetBytes, signal = null } = opts;
  if (budgetBytes !== undefined && !validBudget(budgetBytes, ceilingOf(opts))) return { ok: false, code: 'invalid_budget' };
  if (budgetBytes === undefined) budgetBytes = DEFAULT_BUDGET_BYTES; // 未指定は安全な既定値（無制限にしない。R-04）。明示した Infinity・NaN は拒否
  const r = await run(db, ['meta', ...PORTABLE], async (tx) => {
    const st = await req(tx.objectStore('meta').get('state')); const data = {};
    if (st.lifecycle && st.lifecycle !== 'ready') return { unpublished: true }; // 未公開の隔離領域は不完全なので出力しない
    // 予算超過・取消は読み込み前に中止（完成フッターも出さない）。予算は「推定 UTF-8 バイト × export 係数」で判定する。
    if (Number.isFinite(budgetBytes) && (await sizePass(tx, budgetBytes / MEMORY_FACTORS.export, signal)) * MEMORY_FACTORS.export > budgetBytes) return { over: true };
    if (signal?.aborted) return { cancelled: true };
    for (const s of PORTABLE) data[s] = await req(tx.objectStore(s).getAll());
    return { st, data };
  }, { mode: 'readonly' });
  if (!r.ok) return { ok: false, code: r.code };
  if (r.value.unpublished) return { ok: false, code: 'not_published' };
  if (r.value.over) return { ok: false, code: 'over_budget' };
  if (r.value.cancelled) return { ok: false, code: 'cancelled' };
  const { st, data } = r.value;
  const counts = {}; const lines = [];
  for (const s of PORTABLE) { const rows = data[s].slice().sort((a, b) => (keyOf(s, a) < keyOf(s, b) ? -1 : keyOf(s, a) > keyOf(s, b) ? 1 : 0)); counts[s] = rows.length; for (const v of rows) lines.push(JSON.stringify({ type: 'rec', store: s, value: v })); }
  // 総量契約: 出力できるのは、既定の復元で戻せる大きさまで（保存側の上限 MAX_TOTAL_BYTES と同じ。超過データは読み取りだけ可能で、出力は断る）
  if (lines.reduce((n, l) => n + utf8Len(l) + 1, 0) > totalLimit()) return { ok: false, code: 'exceeds_total_limit' };
  if (lines.some((l) => lineTooLarge(l, MAX_RECORD_LINE_BYTES))) return { ok: false, code: 'record_too_large' }; // 復元できない出力を作らない（データは読み取り可能なまま。保存契約より前に作られたレコード向け）
  const header = JSON.stringify({ type: 'header', format: 'adc-backup', formatVersion: 3, schemaVersion: 3, hashVersion: 1, stores: PORTABLE, counts, changeSeq: st.changeSeq, draftSeq: st.draftSeq, epoch: st.epoch, ...(st.dbId ? { dbId: st.dbId } : {}) }); // epoch は加算的な任意項目（旧ファイルには無い）。新規隔離復元が元 DB の世代より後の世代を確立するために使う
  const body = header + '\n' + lines.map((l) => l + '\n').join('');
  const digest = await sha256Hex(body); // 非同期ハッシュはトランザクション終了後
  return { ok: true, text: body + JSON.stringify({ type: 'footer', complete: true, counts, sha256: digest }) + '\n', snapshot: { epoch: st.epoch, changeSeq: st.changeSeq, draftSeq: st.draftSeq } };
}

/** バイト列の入力（ファイル）用。復号の「前」に UTF-8 バイト数でサイズ・予算を検査し、不正な UTF-8 は fatal 復号で拒否する。
 *  文字列長ではなくバイト数で判定する（日本語は 1 文字 3 バイト・UTF-16 では 1 単位）。取消は復号・解析の前と、行解析の区切りで確認する。 */
const clampLimits = (l) => Object.fromEntries(Object.entries(LIMITS).map(([k, max]) => [k, Number.isFinite(l?.[k]) ? Math.min(l[k], max) : max])); // 呼び出し側は上限を厳しくできるが、緩められない（INV-08）
export async function validateBackupBytes(bytes, limits = LIMITS, opts = {}) {
  let { budgetBytes, signal = null } = opts;
  limits = clampLimits(limits);
  const fail = (code, detail) => ({ ok: false, code, detail });
  if (!(bytes instanceof Uint8Array)) return fail('not_bytes');
  // F5: 大きさ・予算の検査は、複製の「前」に行う（拒否する入力のために大容量の複製を作らない）。検査は長さだけを見るので、呼び出し元が後から書き換えても結果は変わらない。
  if (bytes.length > limits.maxBytes) return fail('too_large');
  if (budgetBytes !== undefined && !validBudget(budgetBytes, ceilingOf(opts))) return fail('invalid_budget'); /* 未指定のみ無制限 */
  if (budgetBytes === undefined) budgetBytes = DEFAULT_BUDGET_BYTES; // 未指定は既定の予算（無制限にしない。R-04）
  if (bytes.length * MEMORY_FACTORS.import > budgetBytes) return fail('over_budget'); // 全体を展開する前に拒否
  bytes = bytes.slice(); // 呼び出し元の可変バッファを以後参照しない（DR-H02。以降の復号・検証は複製だけを見る）
  if (signal?.aborted) return fail('cancelled');
  let text; try { text = new TextDecoder('utf-8', { fatal: true }).decode(bytes); } catch { return fail('invalid_utf8'); }
  return validateBackup(text, limits, { signal, budgetBytes, [MEASURE]: opts[MEASURE] });
}

/** 検証のみ（書き込まない）。成功すると { ok, header, data }。 */
export async function validateBackup(text, limits = LIMITS, opts = {}) {
  let { signal = null, budgetBytes } = opts;
  limits = clampLimits(limits);
  const fail = (code, detail) => ({ ok: false, code, detail });
  if (typeof text !== 'string') return fail('not_text');
  if (budgetBytes === undefined) budgetBytes = DEFAULT_BUDGET_BYTES; else if (!validBudget(budgetBytes, ceilingOf(opts))) return fail('invalid_budget'); // 未指定は安全な既定値（R-04）
  // F5: UTF-16 の長さ（文字数）は UTF-8 バイト数の下限。Blob を作る前に、確実に超過する入力を安価に拒否する
  if (text.length > limits.maxBytes) return fail('too_large'); if (text.length * MEMORY_FACTORS.import > budgetBytes) return fail('over_budget');
  const sizeBytes = utf8Len(text); // Blob を作らず数える（HR-09）
  if (sizeBytes > limits.maxBytes) return fail('too_large');
  if (sizeBytes * MEMORY_FACTORS.import > budgetBytes) return fail('over_budget'); // UTF-8 バイト数。不正 UTF-8 の検出は、ファイルを読む境界の TextDecoder(fatal) で行う（U+FFFD は正当な利用者文字として許す）
  if (!text.endsWith('\n')) return fail('truncated_or_no_final_lf');
  const raw = text.split('\n'); raw.pop();
  if (raw.length > limits.maxLines) return fail('too_many_lines');
  if (raw.some((l) => lineTooLarge(l, limits.maxLine))) return fail('line_too_large');
  // 総量契約（R-01）: レコード行の合計が保存側の総量上限を超えるファイルは、アプリ自身が出力したものではない。自己矛盾の入力として拒否する。
  if (raw.slice(1, -1).reduce((n, l) => n + utf8Len(l) + 1, 0) > totalLimit()) return fail('total_too_large');
  if (raw.length < 2) return fail('truncated');
  let header, footer; const recs = [];
  try {
    header = parseStrictJson(raw[0]); footer = parseStrictJson(raw.at(-1));
    for (let i = 1; i < raw.length - 1; i++) { recs.push(parseStrictJson(raw[i])); if (i % 500 === 0) { await new Promise((r) => setTimeout(r)); if (signal?.aborted) return fail('cancelled'); } } // 区切りごとに取消を確認
  } catch (e) { return fail('bad_json', e.message); }
  if (signal?.aborted) return fail('cancelled');
  const isObj = (x) => x !== null && typeof x === 'object' && !Array.isArray(x); // null・配列・数値の行は例外にせず拒否する
  if (!isObj(header)) return fail('bad_header'); if (!isObj(footer)) return fail('no_complete_footer');
  if (header.type !== 'header' || header.format !== 'adc-backup') return fail('bad_header');
  if (header.formatVersion !== 3 || header.schemaVersion !== 3 || header.hashVersion !== 1) return fail('unknown_version');
  if (JSON.stringify(header.stores) !== JSON.stringify(PORTABLE)) return fail('unknown_or_missing_store');
  if (!Number.isSafeInteger(header.changeSeq) || header.changeSeq < 0 || !Number.isSafeInteger(header.draftSeq) || header.draftSeq < 0) return fail('bad_seq');
  // 世代 epoch は任意項目（旧ファイルには無い）。ある場合は 1 以上の安全整数でなければならない（文字列・負数・小数・範囲外を黙って無視しない。S-07）
  if ('epoch' in header && !isPosInt(header.epoch)) return fail('invalid_epoch');
  // dbId（出力元の DB 固有 ID）も任意項目（旧ファイルには無い。I-04 の内部レビュー B）。履歴の判定で「出力元 DB の世代」と「別 DB で発行された履歴」を区別するために使う。ある場合は小文字 UUID でなければならない
  if ('dbId' in header && !(typeof header.dbId === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(header.dbId))) return fail('invalid_dbid');
  if (footer.type !== 'footer' || footer.complete !== true) return fail('no_complete_footer');
  const bodyLen = raw.slice(0, -1).reduce((n, l) => n + l.length + 1, 0);
  if ((await sha256Hex(text.slice(0, bodyLen))) !== footer.sha256) return fail('digest_mismatch');
  const counts = Object.fromEntries(PORTABLE.map((s) => [s, 0])); const data = Object.fromEntries(PORTABLE.map((s) => [s, []])); const seen = new Set();
  let canonTotal = 0; // 保存後に再直列化した行の合計（1e9 のような別表記は保存後に長くなる。ファイル上の長さではなく保存形で契約を判定する）
  for (const r of recs) {
    if (!isObj(r)) return fail('bad_record');
    if (r.type !== 'rec' || !PORTABLE.includes(r.store) || typeof r.value !== 'object' || r.value === null) return fail('bad_record');
    { const vp = valueProblem(r.value); if (vp) return fail('unsupported_value', vp); } // 保存値の契約を復元入口でも適用する（1e999→Infinity、-0、丸められる整数は、次の出力で別の値になる。FR-H03）
    { const lb = recordLineBytes(r.store, r.value); if (lb > limits.maxLine) return fail('line_too_large'); canonTotal += lb + 1; if (canonTotal > totalLimit()) return fail('total_too_large'); }
    const k = r.store + '|' + keyOf(r.store, r.value); if (seen.has(k)) return fail('duplicate_primary_key', k); seen.add(k);
    counts[r.store]++; data[r.store].push(r.value);
  }
  if (JSON.stringify(counts) !== JSON.stringify(header.counts) || JSON.stringify(counts) !== JSON.stringify(footer.counts)) return fail('count_mismatch');
  const problems = await verifySnapshot(data, { epoch: header.epoch, dbId: header.dbId ?? null });
  if (problems.length) return fail('integrity', problems);
  // 行の連番がヘッダの高水位を超えるファイルは自己矛盾（復元後の採番を壊す）。
  if (Math.max(...['events', 'revisions', 'approvals', 'links', 'opResults'].map((x) => maxBy(data[x], 'createdSeq'))) > header.changeSeq || maxBy(data.drafts, 'updatedSeq') > header.draftSeq) return fail('seq_beyond_header');
  const res = deepFreeze({ ok: true, header, data }); SEALED.set(res, { sizeBytes, digest: await contentDigest(data), measure: opts[MEASURE] === true, total: canonTotal });
  return res;
}

/** リース＋復元フラグの取得。fencing: gen が単調増加し、旧所有者のトークンでは解除・書き込みできない。
 *  不変条件: 期限の判定時刻は、トランザクション内で状態を読んだ後に評価する（待機中の期限切れを見逃さない）。 */
export async function acquireRestoreLease(repo, owner, { ttlMs = 30000 } = {}) {
  return run(repo.db, ['meta'], async (tx, abort) => {
    const st = await req(tx.objectStore('meta').get('state')); const now = repo.clock();
    if (st.lifecycle && st.lifecycle !== 'ready') return abort('not_published');
    if (st.epoch !== repo.ctx.epoch) return abort('stale_epoch');
    if (st.lease && now <= st.lease.expiresAt) return abort('lease_held');
    const gen = advance(st.leaseGen ?? st.lease?.gen ?? 0); const token = crypto.randomUUID(); st.leaseGen = gen; // gen は解除・復元をまたいで単調増加（運用上の連番。安全性の根拠はトークンによる fencing）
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

/** トランザクション内で呼ぶ試験用フックは同期関数に限る。外部の非同期待ちを挟むと IndexedDB が自動コミットし、途中までの書き込みが確定してしまうため
 *  （DR2-H01）。Promise を返すフックは検出して abort する（コミット前なので何も変わらない）。 */
const syncHook = (f, abort) => { const r = f?.(); if (r && typeof r.then === 'function') { abort('hook_async_forbidden'); return false; } return true; };

/** 検証済み入力の受理（すべての復元入口の共通の入口）。封印済みの結果、または生の文字列・バイト列（ここで検証する）のみを受け付ける。
 *  封印されていないオブジェクト（解析結果の複製・手作りの結果）は受理しない。予算は入口ごとに必ず適用する（INV-03・INV-08）。 */
async function acceptInput(input, { budgetBytes, signal, [MEASURE]: measure }) {
  if (!validBudget(budgetBytes, ceilingOf({ [MEASURE]: measure }))) return { ok: false, code: 'invalid_budget' }; // 復元の入口は有限の安全整数の予算が必須で、上限を超えられない
  if (input instanceof Uint8Array) { if (input.length * MEMORY_FACTORS.import > budgetBytes) return { ok: false, code: 'over_budget' }; input = input.slice(); } // 予算検査の後に複製する（F5）。最初の非同期境界より前に複製するので、呼び出し元がその後に書き換えても、検証する内容と保存する内容は同一（DR-H02）
  if (input && typeof input === 'object' && !(input instanceof Uint8Array)) {
    const m = SEALED.get(input); if (!m) return { ok: false, code: 'unvalidated_input' };
    if (m.sizeBytes * MEMORY_FACTORS.import > budgetBytes) return { ok: false, code: 'over_budget' };
    // 測定用に封印された結果（F3）は、通常制約（総量・予算の上限）を検査していない。封印の「真正さ」は通常制約の充足を意味しないので、通常の入口では制約を再検査する。
    // 封印の印は WeakMap の内部記録で、呼び出し側が属性を付けても偽造できない。測定入口（MEASURE）だけが測定用の封印を受理する。
    if (measure !== true && (m.total > totalLimit() || m.sizeBytes > MAX_BUDGET_BYTES)) // 測定用の封印だけでなく、封印した時点の上限（測定モード・縮小上限）が今と違う場合に備え、全ての封印を通常の入口で再検査する
     return { ok: false, code: 'measurement_seal_rejected' };
    return input;
  }
  if (input instanceof Uint8Array) return validateBackupBytes(input, LIMITS, { budgetBytes, signal, [MEASURE]: measure });
  if (typeof input === 'string') return validateBackup(input, LIMITS, { budgetBytes, signal, [MEASURE]: measure });
  return { ok: false, code: 'unvalidated_input' };
}

/** 復元後の番号の計画（INV-05）。現在値・ファイルのヘッダ・行の最大値の最大 + 1。いずれかが上限に達していれば null（枯渇＝復元しない）。 */
export function planSeqs(parsed, cur = null) {
  const d = parsed.data; const mx = (st, f) => maxBy(d[st], f);
  const cs = Math.max(cur?.changeSeq ?? 0, parsed.header.changeSeq, ...['events', 'revisions', 'approvals', 'links', 'opResults'].map((x) => mx(x, 'createdSeq')));
  const ds = Math.max(cur?.draftSeq ?? 0, parsed.header.draftSeq, mx('drafts', 'updatedSeq'));
  if (!canAdvance(cs) || !canAdvance(ds)) return null;
  if (cur && (!canAdvance(cur.epoch) || !canAdvance(cur.managedRevision))) return null;
  return { changeSeq: cs + 1, draftSeq: ds + 1 };
}

/** 復元でコミットされる最終保存状態の検査（J-02）。返り値は拒否コード（問題なしは null）。
 *  ① 出力できない行（1 行 8MiB 超）: 統合で値の桁が増える採番行など。出力時に record_too_large になる状態を作らない。
 *  ② 検証規則（verifySnapshot）: 新しい世代・この DB の識別子を基準に、終了記録と下書きの矛盾・参照・形状・ID 長などを検査する。
 *  矛盾する状態を自動修復（下書きの破棄など）はしない。安全に整合できないなら復元全体を拒否する（現在のデータを保全）。 */
async function finalStateProblem(tx, st) {
  const all = {}; for (const s of PORTABLE) all[s] = await req(tx.objectStore(s).getAll());
  for (const s of PORTABLE) for (const v of all[s]) if (lineTooLarge(JSON.stringify({ type: 'rec', store: s, value: v }), MAX_RECORD_LINE_BYTES)) return 'record_too_large';
  const problems = await verifySnapshot(all, { epoch: st.epoch, dbId: st.dbId ?? null });
  if (!problems.length) return null;
  return problems.some((x) => x.code === 'draft_session_ended') ? 'ended_session_conflict' : 'final_state_invalid';
}

/** 置換（既存 DB へ）。input は封印済みの検証結果、または文字列・バイト列。confirmed は確認時点の { epoch, changeSeq, draftSeq }（3 つとも必須）。
 *  書き込むデータは受理した入力そのもの（封印済み＝検証後に変更不能）。リース・確認番号・番号の上限はトランザクション内で検査する。
 *  signal が中止されたらトランザクションを abort し、何も変更しない。コミット後の中止は無効（完了を取消として扱わない）。
 *  hooks.afterPuts はテスト用の注入点（置換の途中で呼ばれる）。 */
export async function applyRestore(repo, input, { token, confirmed, signal = null, hooks = {}, budgetBytes = DEFAULT_BUDGET_BYTES, [MEASURE]: measure }) {
  confirmed = (() => { try { return confirmed ? freezeInput(confirmed) : confirmed; } catch { return null; } })(); // 最初の非同期境界の前に確定
  if (!confirmed || !isSeq(confirmed.epoch) || !isSeq(confirmed.changeSeq) || !isSeq(confirmed.draftSeq)) return { ok: false, code: 'confirmation_required' };
  const parsed = await acceptInput(input, { budgetBytes, signal, [MEASURE]: measure }); if (!parsed.ok) return parsed;
  return run(repo.db, ['meta', 'ghSnapshots', ...PORTABLE], async (tx, abort) => {
    const m = tx.objectStore('meta'); const st = await req(m.get('state')); const now = repo.clock(); // 状態を読んだ後に時刻を評価する
    if (st.lifecycle && st.lifecycle !== 'ready') return abort('not_published');
    if (st.epoch !== repo.ctx.epoch) return abort('stale_epoch');
    if (!st.writable) return abort('not_writable');
    if (!st.lease || st.lease.token !== token || now > st.lease.expiresAt) return abort('lease_lost');
    if (!st.restore || st.restore.token !== token) return abort('restore_flag_lost');
    if (st.epoch !== confirmed.epoch || st.changeSeq !== confirmed.changeSeq || st.draftSeq !== confirmed.draftSeq) return abort('changed_since_confirmation');
    const plan = planSeqs(parsed, st); if (!plan) return abort('sequence_exhausted'); // 加算が安全整数を超える復元はコミットしない
    // 実行世代とバックアップ世代の分離（I-04）: 復元後の実行世代は、この DB 自身の現在の世代の次（+1）に限る。ファイルの header.epoch・行の epoch は「履歴の世代情報」として保持するだけで、実行世代には採用しない
    // （外部ファイルの値で世代の空間を使い切らせない）。代わりに、この DB を名乗る操作 ID・セッション ID が未来の世代（復元後の世代以上）を持つ行は、再送として通用し得る偽の履歴になるので復元全体を拒否する。
    const newEpoch = st.epoch + 1;
    for (const o of parsed.data.opResults) { const t = parseTag(o.opId); if ((t && t.dbId === st.dbId && t.epoch >= newEpoch) || (o.retired !== true && o.epoch >= newEpoch && t?.dbId === st.dbId)) return abort('future_generation'); }
    for (const d of parsed.data.drafts) { const t = parseTag(d.id); if (t && t.dbId === st.dbId && t.epoch >= newEpoch) return abort('future_generation'); }
    if (signal?.aborted) return abort('cancelled');
    // 操作結果の扱い（S-05）: 復元は新しい世代を確立し、操作 ID は DB 固有 ID と世代を含むので、復元前に発行された ID は記録の有無に関わらず拒否される。
    // 以前の方式（現在の記録に retired 印を付けて保持）は、復元が既存の行を書き換えて行を増やし、8MiB ちょうどの結果で出力不能になる（HR-05）。
    // 復元は「バックアップの内容への置換」であり、既存の行を変更して残す処理は持たない（派生行を作らない）。
    // 終了済み下書き（S-06）は、現在の記録を失わない。バックアップ側に同じ ID の下書き本体があるものは、世代拘束（セッション ID の世代）で書き込みを拒否する。
    const curOps = await req(tx.objectStore('opResults').getAll()); // 履歴の保全（承認済み契約）: 復元前の操作結果は、バックアップに同じ操作 ID が無い限り、行を書き換えずにそのまま残す
    const curEnded = await req(tx.objectStore('endedDrafts').getAll());
    // 終了済みセッションの復活禁止（S-06・I-03）: 現在の終了記録は常に保全する（バックアップが同じセッションの下書き本体＝終了前の状態を持っていても捨てない）。
    // 復元後は実行世代が進むので、取り込まれた旧世代の下書きは保存できない（stale_session）。内容は参照でき、endDraft で下書きだけを消せる（終了記録は残る）。
    const curCtr = await req(tx.objectStore('counters').getAll()); // 採番は高水位統合: max(現在値, ファイル値, 最大 docNo+1)（巻き戻して番号を再利用しない）
    for (const s of PORTABLE) { const o = tx.objectStore(s); await req(o.clear()); for (const v of parsed.data[s]) await req(o.put(v)); if (signal?.aborted) return abort('cancelled'); }
    if (!syncHook(hooks.afterPuts, abort)) return undefined; if (signal?.aborted) return abort('cancelled');
    const merged = new Map(parsed.data.counters.map((c) => [c.key, c.value]));
    for (const c of curCtr) merged.set(c.key, Math.max(merged.get(c.key) ?? 0, c.value));
    for (const d of parsed.data.documents) { const k = 'docSeq:' + d.projectId; const nv = Math.max(merged.get(k) ?? 0, d.docNo + 1); if (!isSeq(nv)) return abort('sequence_exhausted'); merged.set(k, nv); }
    { const fileRows = new Map(parsed.data.counters.map((c) => [c.key, c])); for (const [key, value] of merged) { const row = fileRows.get(key); if (!row || row.value !== value) await req(tx.objectStore('counters').put({ ...(row ?? {}), key, value })); } } // 値が変わるものだけ書く（ファイルの行を書き換えて増やさない・余分な項目を落とさない）
    { const inBk = new Set(parsed.data.opResults.map((x) => x.opId)); for (const o of curOps) if (!inBk.has(o.opId)) await req(tx.objectStore('opResults').put(o)); } // 旧世代の記録（再送は stale_operation。照会は可能）。容量超過になる場合は下の総量検査で復元全体を拒否する（履歴の無断切り捨てはしない）
    for (const e of curEnded) await req(tx.objectStore('endedDrafts').put(e)); // 終了記録の保全（復活の禁止）。バックアップに同じ記録があれば同一内容の上書き
    st.changeSeq = plan.changeSeq; st.draftSeq = plan.draftSeq;
    // 新しい実行世代: 現在より、またバックアップ内の記録より後（FR-H02）
    st.epoch = advance(st.epoch); st.managedRevision = advance(st.managedRevision); st.lease = null; st.restore = null;
    await req(m.put(st)); { const base = 'evrestore/' + st.epoch + '/' + st.changeSeq; let eid = base; /* 衝突は番号の付け替えで避ける（ID は有界: 末尾に /<n> だけ。n は上限つき）。ファイルが同じ ID の行を持っていても上書きしない（I-M02） */ for (let n = 1; await req(tx.objectStore('events').get(eid)); n++) { if (n > 64) return abort('event_id_unavailable'); eid = base + '/' + n; } await req(tx.objectStore('events').put({ id: eid, createdSeq: st.changeSeq, kind: 'restore', entityId: null })); } /* 復元ファイル内の同種の行を上書きしないよう、epoch と changeSeq の組で一意にする */
    // 最終保存状態の検査（J-02。IR-H01・IR-H02）: 入力ファイルが有効でも、復元は現在の行との統合（採番の高水位・履歴・終了記録）と新しい世代・復元イベントを加える。
    // 検査済みの入力と、コミットされる状態は別物なので、コミット対象の全行（統合後の値を含む）に、保存・出力・検証と同じ規則を適用する。成立しなければ全体を巻き戻す。
    // 同じトランザクション内で読むので、検査とコミットの間に他の書き込みは入らない。
    // 総量を先に判定する（内部レビュー B）: 統合後の状態が総容量を超えるなら、全行を読み直す検査の前に拒否できる。検査（全行の読み直し）が必要とするメモリを、契約内（総容量以下）の状態に限る。
    // 復元イベントを加えた後の総量も契約内であること。超えるなら全体を巻き戻す（復元は一切反映されない。履歴の自動削除はしない）
    if ((await portableBytes(tx)) > totalLimit()) return abort('capacity_exceeded');
    { const bad = await finalStateProblem(tx, st); if (bad) return abort(bad); }
    await req(tx.objectStore('ghSnapshots').clear()); // 古い GitHub キャッシュは復元後の状態と一致しないため無効化する（成功時のみ。失敗・取消はトランザクションごと破棄）
    // 取消が成立する最後の境界: ここ（最後の書き込み要求の発行後・コミット前）で確認する。これ以後の取消はコミット済みの結果を巻き戻さない。
    if (!syncHook(hooks.beforeCommit, abort)) return undefined; if (signal?.aborted) return abort('cancelled');
    return { epoch: st.epoch, changeSeq: st.changeSeq };
  });
}

/** 破損した DB は残したまま、正常バックアップを「新しい隔離領域（別名 DB）」へ復元する（Q-04）。元 DB は開かない・変更しない。
 *  段階: 入力の受理（検証・予算）→ 領域の作成（creating）→ データ書き込み（verifying）→ 読み戻して入力とのダイジェスト一致を確認 → 公開（ready）。
 *  公開前の領域は一般の保存処理から使えない。失敗・取消は、所有者トークンが一致する未公開の領域だけを回収する（公開後は削除権が失効）。
 *  hooks はテスト用の注入点（既定では何もしない）: afterCreate / afterPuts / failAt / beforePublish / crashAt（'creating'|'verifying'|'pre_publish' で所有者の突然の終了を模擬）。 */
export async function restoreIntoFresh(newName, input, { hooks = {}, signal = null, budgetBytes = DEFAULT_BUDGET_BYTES, [MEASURE]: measure } = {}) {
  const v = await acceptInput(input, { budgetBytes, signal, [MEASURE]: measure }); if (!v.ok) return v;
  if (signal?.aborted) return { ok: false, code: 'cancelled' };
  const plan = planSeqs(v); if (!plan) return { ok: false, code: 'sequence_exhausted' }; // 領域を作る前に拒否
  // 新しい隔離領域の実行世代（FR-H02）: 元の DB の世代をそのまま使わない。バックアップ内の結果が記録された最大の世代より後に確立する（旧世代の操作は再送も再実行も拒否される）。
  // 新しい隔離領域は新しい DB 固有 ID を持つので、バックアップ内のどの操作 ID・セッション ID も別 DB 扱い（foreign）になる。実行世代は初期値の次で十分で、ファイルの世代は採用しない（I-04）。
  const freshEpoch = INITIAL_STATE().epoch + 1; const freshDbId = crypto.randomUUID(); // 公開する DB の固有 ID（公開前の最終検査と公開時の状態で同じ値を使う）
  const iso = await createIsolated(newName); if (!iso.ok) return iso;
  const { db, token } = iso;
  const crash = (at) => { if (hooks.crashAt === at) { db.close(); return { ok: false, code: 'simulated_owner_death', at }; } return null; };
  const fail = async (code, detail) => { db.close(); const rc = await reclaimOwned(newName, token); return { ok: false, code, ...(detail ? { detail } : {}), reclaim: rc.status }; };
  try {
    await hooks.afterCreate?.({ name: newName });
    let c = crash('creating'); if (c) return c;
    // ① データ書き込み。creating → verifying。所有者トークンと lifecycle をトランザクション内で確認する。
    const r1 = await run(db, ['meta', ...PORTABLE], async (tx, abort) => {
      const st = await req(tx.objectStore('meta').get('state')); if (st.createdBy !== token || st.lifecycle !== 'creating') return abort('not_owner');
      for (const s of PORTABLE) { const o = tx.objectStore(s); for (const x of v.data[s]) await req(o.put(x)); }
      if (hooks.failAt === 'after_puts') throw Object.assign(new Error('injected'), { code: 'injected_after_puts' });
      if (!syncHook(hooks.afterPuts, abort)) return undefined;
      if (signal?.aborted) return abort('cancelled');
      st.lifecycle = 'verifying'; await req(tx.objectStore('meta').put(st)); return true;
    });
    if (!r1.ok) return await fail(r1.code);
    c = crash('verifying'); if (c) return c;
    // ② 読み戻し検証: 実際に書かれた内容が、検証した入力と同一であること（INV-03）。
    const rb = await run(db, PORTABLE, async (tx) => { const o = {}; for (const s of PORTABLE) o[s] = await req(tx.objectStore(s).getAll()); return o; }, { mode: 'readonly' });
    if (!rb.ok || (await contentDigest(rb.value)) !== SEALED.get(v).digest) return await fail('readback_mismatch');
    // 最終保存状態の検査（J-02 と同じ不変条件。隔離復元にも適用する）: 受理時の検証は header.epoch を基準にするが、公開後の DB は epoch=freshEpoch・新しい dbId で検証される。
    // 世代がファイルより低いこの DB では、対象を失ったタグなしの旧世代の操作結果などが「履歴」と見なされず、公開後の出力・検証が失敗し得る。成功を返してから検証不能になる状態を作らないため、公開前に拒否する（隔離 DB は回収される。現在のどの DB も変わらない）。
    { const fp = await verifySnapshot(rb.value, { epoch: freshEpoch, dbId: freshDbId }); if (fp.length) return await fail(fp.some((x) => x.code === 'draft_session_ended') ? 'ended_session_conflict' : 'final_state_invalid'); }
    if (signal?.aborted) return await fail('cancelled');
    c = crash('pre_publish'); if (c) return c;
    await hooks.beforePublish?.({ name: newName }); // テスト用: 公開直前に回収側を割り込ませる
    // 公開の直前に、自分の世代が論理名に対応したままか確認する（作成の遅れた所有者の対応が回復処理で外された場合に、到達できない DB を公開しない）
    if ((await catalog.physicalOf(newName)) !== iso.physical) { db.close(); return { ok: false, code: 'claim_released' }; }
    // ③ 公開。verifying → ready を、最終状態の確定と同一トランザクションで行う（回収中に変わっていれば失敗する）。
    const r2 = await run(db, ['meta'], async (tx, abort) => {
      const st0 = await req(tx.objectStore('meta').get('state')); if (st0.createdBy !== token || st0.lifecycle !== 'verifying') return abort('not_owner');
      if (signal?.aborted) return abort('cancelled'); // 公開確定の境界。ここで取消が成立すれば未公開のまま回収される（DR2-M01）。公開完了後の取消は結果を変えない
      const st = INITIAL_STATE(); st.dbId = freshDbId; st.changeSeq = plan.changeSeq; st.draftSeq = plan.draftSeq; st.epoch = freshEpoch; st.createdBy = token; st.createdAt = st0.createdAt; st.lifecycle = 'ready'; st.generation = 1; st.publishedAt = Date.now();
      await req(tx.objectStore('meta').put(st)); return true;
    });
    if (!r2.ok) return await fail(r2.code);
    db.close(); return { ok: true };
  } catch (e) { return await fail('exception', e.message); }
}
/** 作成トークンが一致し、未公開の場合に限り削除する（互換 API。結果の詳細が必要なら reclaimOwned）。公開後は false。 */
export async function deleteOwned(name, token) { return (await reclaimOwned(name, token)).status === 'deleted'; }
export { reclaimOwned, reclaimStale, sweepGarbage, observeGeneration } from './isolated.mjs';
/** 試験専用: 作成直後（creating）の隔離領域を、所有者として開いたまま取得する（状態遷移試験用）。製品の API ではない */
export { createIsolated as createIsolatedForTest } from './isolated.mjs';

/** 規模・メモリ測定用の経路（試験専用）。通常 API の上限（MAX_BUDGET_BYTES）を超える予算を指定できる。製品に含めない。 */
export const measurement = {
  restoreIntoFresh: (n, i, o = {}) => restoreIntoFresh(n, i, { ...o, [MEASURE]: true }),
  applyRestore: (r, i, o = {}) => applyRestore(r, i, { ...o, [MEASURE]: true }),
  exportBackup: (d, o = {}) => exportBackup(d, { ...o, [MEASURE]: true }),
  validateBackupBytes: (b, l, o = {}) => validateBackupBytes(b, l, { ...o, [MEASURE]: true }),
  validateBackup: (t, l, o = {}) => validateBackup(t, l, { ...o, [MEASURE]: true }),
};
