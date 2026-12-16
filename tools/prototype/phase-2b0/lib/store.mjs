// 保存基盤の試作（IndexedDB。docs/v0.2/transactions.md の提案を実装して成立性を確かめるためのもの。製品コードではない）。
// 設計意図:
//  - すべての書き込みは 1 つの readwrite トランザクションで「検査 → 書き込み → 変更番号の更新」を行う（IndexedDB に外部キーは無いため、
//    参照整合性の検査は書き込みと同じトランザクション内で行う）。
//  - 正しさの根拠は state（epoch / managedRevision / changeSeq / draftSeq / writable / lease / restore）の検査。BroadcastChannel は使わない。
//  - トランザクション内で await してよいのは IndexedDB のリクエストだけ（crypto.subtle などを待つと自動コミットされる）。
//    ハッシュは必ずトランザクションの外で先に計算する。
//  - 「保存した」と言ってよいのは tx.oncomplete の後だけ。結果は opResults に opId で残し、下書きが消えた後でも確認できる（Q-05）。
import { validLogical, claimPlain, abandonPlain, entryOf } from './catalog.mjs';
import { openPhysical } from './physical.mjs';
import { INITIAL_STATE } from './schema.mjs';
import { utf8Bytes } from './utf8.mjs';
import { hashRevision, sha256Hex } from './canonical.mjs';
import { foldApprovals, checkAppend } from './approval.mjs';

export const USER_STORES = ['projects', 'agents', 'tasks', 'workSessions', 'counters', 'documents', 'revisions', 'links', 'approvals', 'templates', 'events', 'legacyArchive', 'opResults'];
export const ALL_STORES = ['meta', ...USER_STORES, 'drafts', 'endedDrafts', 'ghSnapshots'];
export const MANAGED = ['projects', 'agents', 'tasks', 'workSessions'];

export const req = (r) => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
export const uuid = () => crypto.randomUUID();
/** 採番・世代の共通規則（INV-05）。すべての加算は advance() を通す。
 *  安全整数の上限（Number.MAX_SAFE_INTEGER）を超える値はコミットしない。上限に達した番号は「枯渇」とし、暗黙のリセット・巻き戻し・循環はしない。
 *  枯渇後の復旧は本試作の対象外（docs/v0.2/storage-invariants.md の枯渇方針）。BigInt 化など保存形式の変更は別承認。 */
export const MAX_SEQ = Number.MAX_SAFE_INTEGER;
export const isSeq = (n) => Number.isSafeInteger(n) && n >= 0;
export const canAdvance = (n) => isSeq(n) && n < MAX_SEQ;
export const advance = (n) => { if (!canAdvance(n)) throw Object.assign(new Error('sequence_exhausted'), { code: 'sequence_exhausted' }); return n + 1; };
/** 正の安全整数（版番号など）。API 入力の検査用。 */
export const isPosInt = (n) => Number.isSafeInteger(n) && n >= 1;

// ---- 入力の確定（DR-H02）。公開書き込み API は、最初の非同期境界より前に、入力を深く複製して凍結する。
// 型検査・正規化・ハッシュ・操作 ID の入力指紋・参照検査・実際の保存は、すべてこの確定済みの入力だけから行う。呼び出し元の可変オブジェクトは以後再参照しない。
const deepFreeze = (o) => { if (o && typeof o === 'object' && !Object.isFrozen(o)) { Object.freeze(o); for (const k of Reflect.ownKeys(o)) deepFreeze(o[k]); } return o; };
/** 可搬データの値契約（FR-H03・保存値の同値性）: JSON（NDJSON）で意味が変わらずに往復できる値だけを保存する。
 *  Infinity・NaN・-0・undefined・BigInt・関数・Symbol・Date/Map/Set 等の非 plain オブジェクト・疎配列・循環は、黙って別の値（null など）へ変換されて出力されるので拒否する。
 *  拒否は入力の確定時（最初の非同期境界の前）に行い、検査した複製だけを保存する。 */
export const MAX_VALUE_DEPTH = 200; // 入れ子の上限（約 1,900 階層で再帰が RangeError になり {ok:false} 契約が破れるのを防ぐ。I-L09）
export function valueProblem(x, seen = new Set(), depth = 0) {
  if (depth > MAX_VALUE_DEPTH) return 'too_deep';
  if (x === null || typeof x === 'boolean') return null;
  if (typeof x === 'string') return x.isWellFormed() ? null : 'lone_surrogate'; // 孤立サロゲートは UTF-8 で U+FFFD に変わり、往復で別の文字列になる（HR-06）
  if (typeof x === 'number') { if (!Number.isFinite(x) || Object.is(x, -0)) return 'non_finite_or_negative_zero'; return Number.isInteger(x) && !Number.isSafeInteger(x) ? 'unsafe_integer' : null; } // 安全整数を超える整数は、JSON の解析で最近接の値に丸められ得る（9007199254740993 → ...992）ので受け付けない
  if (typeof x !== 'object') return 'unsupported_type:' + typeof x;
  if (seen.has(x)) return 'circular'; seen.add(x);
  if (Array.isArray(x)) { for (let i = 0; i < x.length; i++) { if (!(i in x)) return 'sparse_array'; const p = valueProblem(x[i], seen, depth + 1); if (p) return p; } if (Reflect.ownKeys(x).length !== x.length + 1) return 'array_extra_property'; /* 添字以外の自前プロパティは JSON で失われる（HR-06） */ seen.delete(x); return null; }
  const proto = Object.getPrototypeOf(x); if (proto !== Object.prototype && proto !== null) return 'non_plain_object';
  for (const k of Reflect.ownKeys(x)) { if (typeof k !== 'string') return 'symbol_key'; if (!k.isWellFormed()) return 'lone_surrogate'; const p = valueProblem(x[k], seen, depth + 1); if (p) return p; }
  seen.delete(x); return null;
}
export const freezeInput = (x) => {
  // 先に複製し、検査は複製に対して行う（検査後に getter 等で値が変わる検査時と使用時のずれを作らない）。structuredClone は Infinity 等をそのまま通すので、複製後に検査が必要
  let c; try { c = structuredClone(x); } catch { throw Object.assign(new Error('bad_input: not cloneable'), { code: 'bad_input' }); }
  const p = valueProblem(c); if (p) throw Object.assign(new Error('bad_input: ' + p), { code: 'bad_input' });
  return deepFreeze(c); };

// ---- 容量契約（DR-H05）。レコード 1 件の最大は、出力する NDJSON の 1 行（`{"type":"rec","store":...,"value":...}`）の UTF-8 バイト数で定義する。
// 復元側の最大行と同じ値なので、「保存はできたが自分の出力を復元できない」状態を作らない。保存の前（トランザクションの外）に検査する。
export const MAX_RECORD_LINE_BYTES = 8 * 1024 * 1024;
export const recordLineBytes = (storeName, value) => utf8Bytes(JSON.stringify({ type: 'rec', store: storeName, value })); // 中間バッファを作らない計数（HR-09）
export const recordTooLarge = (storeName, value) => recordLineBytes(storeName, value) > MAX_RECORD_LINE_BYTES;

// ---- 容量契約（Phase 2B-0F・R-01/R-03。詳細は docs/v0.2/storage-capacity-contract.md） ----
/** バックアップ対象（ポータブル）ストア。バックアップの出力・検証・復元・容量計算が同じ一覧を使う（食い違うと契約が崩れる）。 */
export const PORTABLE_STORES = ['projects', 'agents', 'tasks', 'workSessions', 'counters', 'documents', 'revisions', 'links', 'approvals', 'templates', 'drafts', 'endedDrafts', 'events', 'opResults'];
/** 永続データの総量上限（バックアップ対象の全レコード行の UTF-8 バイト合計）。復元の既定予算 128MiB ÷ 復元係数 6 = 約 21.3MiB が理論上限で、
 *  ここから 16MiB を採用する（約 5.3MiB＝約 25% の安全余裕: ヘッダ・フッタ、復元イベント、JSON エスケープの見積り誤差、将来の管理情報の増加分）。 */
export const MAX_TOTAL_BYTES = 16 * 1024 * 1024;
/** 通常の書き込みが使える上限。残りの RESERVE は、復元（in place）が追加する管理イベントのために空けておく。 */
export const RESERVE_BYTES = 256 * 1024;
/** 識別子（操作 ID・セッション ID・管理データの ID）の最大 UTF-8 バイト数。UUID・日本語・絵文字を含む既存用途に十分で、レコード・総量契約を ID 長で迂回できない値。 */
export const MAX_ID_BYTES = 256;
const limitsForTest = { total: null, measure: false };
/** 試験専用: 総量上限を一時的に縮小する（境界試験・プロパティ試験用）。引き上げは不可。製品経路からは呼ばない。 */
export const testOnly = {
  /** 規模測定モード: 総量上限を外す（保存契約を超える状態を作って処理予算・メモリを測るため）。試験ページ専用で、製品経路からは呼ばない。 */
  measurementMode(on) { limitsForTest.measure = on === true; return limitsForTest.measure; },
  setTotalLimit(n) { if (n === null) { limitsForTest.total = null; return true; } if (!Number.isSafeInteger(n) || n <= 0 || n > MAX_TOTAL_BYTES) return false; limitsForTest.total = n; return true; } };
export const totalLimit = () => (limitsForTest.measure ? Number.MAX_SAFE_INTEGER : limitsForTest.total ?? MAX_TOTAL_BYTES);
export const writeLimit = () => (limitsForTest.measure ? Number.MAX_SAFE_INTEGER : limitsForTest.total ?? MAX_TOTAL_BYTES - RESERVE_BYTES);
/** 内部生成 ID（文書・承認・イベント・リンク・下書き・操作結果・終了記録）の復元側の上限。内部生成の最大は操作 ID 256 バイトから派生する約 300 バイトなので、余裕を見て 512 バイト。
 *  旧版由来の互換 ID（projects・agents・tasks・workSessions・templates の主キー）はこの規則の対象外（S-04）。これにより、通常保存で拒否される新規の長い ID を、バックアップ経由で生成できない。 */
export const MAX_DERIVED_ID_BYTES = 512;
const DERIVED_ID_KEYS = [['approvals', 'id'], ['approvals', 'id'], ['events', 'id'], ['links', 'id'], ['drafts', 'id'], ['endedDrafts', 'id'], ['opResults', 'opId']];
/** ID 項目の型・空値検査（I-01。docs/v0.2/storage-id-contract.md）。真偽（truthy/falsy）で ID の有効性を決めない: '' ・0・false を「欠落」として黙って通すと、
 *  不正な値が保存され、自身のバックアップが復元できなくなる（I-H01）。必須 ID は空でない文字列、任意参照は null/undefined（欠落）または空でない文字列だけを許す。 */
export const isId = (v) => typeof v === 'string' && v.length > 0;
const linksShapeOk = (links) => Array.isArray(links) && links.every((l) => l && typeof l === 'object' && !Array.isArray(l) && typeof l.kind === 'string' && isId(l.targetDocId) && isPosInt(l.targetRevNo));
export const isOptId = (v) => v === null || v === undefined || isId(v);
/** 文書の主キーの上限。文書 ID は `doc_` + 操作 ID の識別部分（操作 ID は 256 バイト以内）なので、生成物は常に 256 バイト以内。
 *  文書 ID から作る派生 ID（evdel/<docId>・<docId>:<revNo>:<連番>）の最大長は、この上限から決まる（約 262・約 290 バイトで、いずれも 512 以内）。I-02 */
export const MAX_DOC_ID_BYTES = MAX_ID_BYTES; // 新規作成（createDoc）が生成する文書 ID の上限
// 既存の文書 ID の受理（Phase 2B-0K・家主承認 §12〜§15）: 478 バイトの暫定上限は廃止した。正当な既存の文書 ID は、長さだけを理由に拒否しない。
// 2B-0F より前の試作は 'doc_' + 操作 ID（長さ無制限）を文書 ID にしており、実在する正規データの長さの上限は確定できない（旧正規 API で 479〜513 バイトを生成できる。Codex JR-02）。
// 受理の根拠は長さではなく、型・形式・参照整合性・行長（8MiB）・総容量・処理予算といった既存の契約。新規生成の文書 ID は 256 バイト（MAX_DOC_ID_BYTES）のまま。
// ID は切り詰め・正規化・ハッシュ化・再採番をしない（元の文字列のまま保存する）。
/** 既存の文書 ID から派生する ID の長さ上限（家主承認の限定個別契約）。通常の内部生成 ID の 512 バイト条件（MAX_DERIVED_ID_BYTES）は変えない。
 *  例外は次の 2 種類の「構造が一致する派生 ID」だけで、他の ID への自動拡大はしない（docSeq: は counters のキーで、別契約）:
 *   - リンク ID  `<docId>:<revNo>:<連番>`（revNo・連番は各 16 桁以内の数字）→ 元の文書 ID + 最大 34 バイト
 *   - 完全削除イベント ID `evdel/<docId>`（kind が doc.delete で entityId が元の文書 ID）→ 元の文書 ID + 6 バイト
 *  構造が一致しない行には例外を与えない（512 を超えれば id_too_long）。長さは元の ID から決定的に決まり、反復・復元で伸びない（有界）。
 *  1 行 8MiB・総容量の検査は別に有効（巨大な元 ID の派生行は osz／最終保存状態の検査で原子的に拒否される）。 */
export function derivedIdLimit(storeName, r, legacy = null, aps = null) {
  // 旧セッション ID（下書き・終了記録の主キー。Phase 2B-0K 最終残件・家主承認 案 A）: 旧試作 2B-0b〜0E のセッション ID は呼び出し側が指定した任意の長さの文字列だった。
  // 世代つきセッション ID の形式（SESSION_RE）に一致しない文字列は、512 バイトを超えても既存の型・形式・参照整合・行容量（8MiB）・総容量・処理予算の契約の範囲で保全する（書き込み資格は与えない:
  // saveDraft は 256 バイト超と形式外を拒否する）。形式に一致する世代つき ID（新規生成の形式）は 512 のまま。他の種類の ID には広げない。
  if ((storeName === 'drafts' || storeName === 'endedDrafts') && r && typeof r.id === 'string' && !SESSION_RE.test(r.id)) return Math.max(MAX_DERIVED_ID_BYTES, utf8Bytes(r.id));
  if (legacy && r && typeof r === 'object') { // 旧操作 ID 由来の ID（legacyOpIndex）: 元の操作 ID を基準にした限定契約
    if (storeName === 'opResults' && typeof r.opId === 'string' && legacy.get(r.opId) === r) return Math.max(MAX_DERIVED_ID_BYTES, utf8Bytes(r.opId));
    if (storeName === 'events' && typeof r.id === 'string' && r.id.startsWith('ev_')) { const o = legacy.get(r.id.slice(3)); if (o && legacyEventOk(r, o, aps)) return Math.max(MAX_DERIVED_ID_BYTES, utf8Bytes(o.opId) + 3); }
    if (storeName === 'approvals' && typeof r.id === 'string' && r.id.startsWith('ap_')) { const o = legacy.get(r.id.slice(3)); if (o && o.result.approvalId === r.id && (o.kind === 'doc.approve' || o.kind === 'doc.revoke') && r.createdSeq === o.result.createdSeq && o.kind === 'doc.' + r.kind) return Math.max(MAX_DERIVED_ID_BYTES, utf8Bytes(o.opId) + 3); }
  }
  if (storeName === 'links' && r && typeof r.id === 'string' && typeof r.docId === 'string' && isPosInt(r.revNo)) {
    const pre = `${r.docId}:${r.revNo}:`; if (r.id.startsWith(pre) && /^\d{1,16}$/.test(r.id.slice(pre.length))) return Math.max(MAX_DERIVED_ID_BYTES, utf8Bytes(r.docId) + 34);
  }
  if (storeName === 'events' && r && typeof r.id === 'string' && typeof r.entityId === 'string' && r.kind === 'doc.delete' && r.id === 'evdel/' + r.entityId) return Math.max(MAX_DERIVED_ID_BYTES, utf8Bytes(r.entityId) + 6);
  return MAX_DERIVED_ID_BYTES;
}
/** 旧試作（操作 ID を長さ無制限で受けていた世代）が作った、操作結果・操作イベント・承認の ID の限定互換契約（Phase 2B-0K 追加・家主承認）。
 *  旧生成規則（git 履歴で確認: 599aedf〜30fdf45 の createDoc・reviseDoc・approve・revoke）: 操作 ID X に対し、操作結果の主キー＝X、イベント ID＝'ev_'+X
 *  （kind は操作結果の kind、createdSeq は結果の createdSeq、entityId は対象の文書 ID）、承認 ID＝'ap_'+X（結果の approvalId。承認行の docId・createdSeq・kind が一致）、作成の文書 ID＝'doc_'+X。
 *  - 操作結果（履歴。実行資格なし）: 世代つき操作 ID（新規生成の形式 `g<epoch>.<dbId>.…`）には例外を与えない。世代つきでない旧 ID は、形状検査（形状・型・fingerprint・結果）を通過し、
 *    作成なら結果の文書 ID が 'doc_'+X、承認・承認取消なら結果の承認 ID が 'ap_'+X のときだけ対象にする（旧生成規則との一致）。改訂は X と他の項目の対応が無いため形状検査だけ。現地復元は履歴の行を（対応するイベントが無くても）保持するため、行単独で判定する。
 *  - イベント・承認: 'ev_'+X／'ap_'+X で、上の操作結果 X が存在し、kind・createdSeq・対象（entityId／承認の docId）が相互に一致するものだけ。長さは X＋3 バイトまで。
 *  接頭辞や長さの一致だけでは判定しない。それ以外の ID は 512 バイトのまま。 */
export function legacyOpIndex(all) {
  const out = new Map();
  for (const o of all.opResults ?? []) {
    if (opResultShapeProblem(o) || OPID_RE.test(o.opId)) continue;
    if (o.kind === 'doc.create' && o.result.docId !== 'doc_' + o.opId) continue;
    if ((o.kind === 'doc.approve' || o.kind === 'doc.revoke') && o.result.approvalId !== 'ap_' + o.opId) continue;
    out.set(o.opId, o);
  }
  return out;
}
const legacyEventOk = (e, o, aps) => { // 旧イベント 'ev_'+X と操作結果 X の相互一致
  if (e.kind !== o.kind || e.createdSeq !== o.result.createdSeq) return false;
  if (o.kind === 'doc.approve' || o.kind === 'doc.revoke') { const ap = aps?.get(o.result.approvalId); return !!ap && e.entityId === ap.docId; }
  return e.entityId === o.result.docId;
};
export const idTooLong = (v) => typeof v === 'string' && (v.length > MAX_ID_BYTES || utf8Bytes(v) > MAX_ID_BYTES);
/** トランザクション内でバックアップ対象の総量（レコード行の UTF-8 バイト + 改行）を数える。ストアごとに getAll するので、ピークは最大ストア 1 つ分。 */
export async function portableBytes(tx) {
  let n = 0;
  for (const sname of PORTABLE_STORES) for (const v of await req(tx.objectStore(sname).getAll())) n += recordLineBytes(sname, v) + 1;
  return n;
}
export { INITIAL_STATE };

/** create=true のとき、この呼び出しが DB を「作成した」場合だけ createdBy に creatorToken を刻む（作成権＝所有権）。
 *  同名の並行 open では upgradeneeded が走るのは 1 回だけなので、作成者は常に高々 1 人になる。 */
export async function openDb(name, opts = {}) {
  // 論理名 → 現在の物理名（DR-H01）。隔離領域の作成（creatorToken あり）は、呼び出し側が確保した物理名をそのまま開く
  // 内部物理名（`<論理名>~<UUID>`）は内部専用の名前空間。公開の openDb からは、現在・退役済み・回収中・過去に発行された内部名のどれも通常 DB として開く／作ることができない（FR-H01）。
  // 名前の「退役」を個別に追跡するだけでは、回収の blocked 後に旧物理名を通常 DB として作り直し、sweepGarbage に消される経路が残る。内部名は接頭辞ではなく UUID 形の末尾で判定する。
  if (!validLogical(name)) throw Object.assign(new Error('invalid_name'), { name: 'InvalidName' }); // 文字列でない・空・カタログ自身／予約接頭辞（adc-）の名前は論理名にできない
  if (isInternalName(name)) throw Object.assign(new Error('internal_name'), { name: 'InternalName' });
  opts = { ...opts, creatorToken: undefined }; // 公開の openDb から隔離領域の作成権（createdBy）を持つ DB は作れない（作成は createIsolated 経由のみ）
  // 名前確保（HR-01）: 通常 DB の作成も、隔離作成と同じカタログの原子的な確保（claimPlain）を先に通す。確保の前に物理 DB を作らない。
  // これにより「通常 open が DB を作った後に隔離作成が同名を確保し、先に保存したデータが論理名から見えなくなる」競合が成立しない（どちらかの確保が必ず先）。
  // 既存の DB を開くだけ（create:false）で、まだ存在しない名前を確保しない（確保だけが残って隔離作成を妨げない）。
  if (opts.create === false) { const e = await entryOf(name); if (!e?.physical && !(e === undefined && (await indexedDB.databases()).some((d) => d.name === name))) { if (e && e.physical === null) throw Object.assign(new Error('name_retired'), { name: 'NameRetired' }); throw Object.assign(new Error('not_found'), { name: 'AbortError' }); } }
  const c = await claimPlain(name);
  if (!c.ok) throw Object.assign(new Error(c.code), { name: 'NameRetired' }); // 退役済みの論理名は一般の open で作り直さない（R-02）
  // 確保された物理名が論理名と異なる＝隔離領域（作成中・公開済み）。作成は呼び出し側の責務なので create:false で開く。
  if (c.physical !== name) return openPhysical(c.physical, { ...opts, create: false });
  // 確保した本人が、DB を作らずに開くことに失敗したとき（容量・blocked・中止）は、確保だけを取り下げる（幻の確保を残さない）
  let created = false;
  try { return await openPhysical(name, { ...opts, onCreated: () => { created = true; opts.onCreated?.(); } }); } catch (e) { if (!created) { try { await abandonPlain(name); } catch { /* 取り下げに失敗しても元の失敗を返す */ } } throw e; }
}
/** 内部物理名の形（論理名 + '~' + UUID）。内部経路（newPhysical）だけがこの形の名前を作る。 */
export const isInternalName = (n) => typeof n === 'string' && /~[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(n);
/** トランザクションの実行。fn は (tx, st) を受け取る非同期関数（中で待ってよいのは IDB のリクエストのみ）。結果は oncomplete の後に解決する。 */
export function run(db, stores, fn, { mode = 'readwrite' } = {}) {
  return new Promise((resolve) => {
    let tx; try { tx = db.transaction(stores, mode); } catch (e) { resolve({ ok: false, code: e.name, error: e }); return; }
    let value, reason = null, finished = false;
    let fnDone = false;
    // fn が終わる前にトランザクションが完了した＝外部の非同期待ちなどで自動コミットされ、途中までの書き込みが確定した。
    // これを成功として返さない（部分コミットを ok:true にしない。DR2-H01）。呼び出し側はデータの状態を確認する必要がある。
    tx.oncomplete = () => { finished = true; resolve(!fnDone ? { ok: false, code: 'committed_before_completion', partial: true } : reason ? { ok: false, code: reason } : { ok: true, value }); };
    tx.onabort = () => { finished = true; resolve({ ok: false, code: reason ?? tx.error?.name ?? 'AbortError', error: tx.error }); };
    const abort = (code) => { reason = code; try { tx.abort(); } catch { /* すでに終了 */ } };
    (async () => {
      try { value = await fn(tx, abort); fnDone = true; } catch (e) {
        if (!finished) { reason = (typeof e?.code === 'string' ? e.code : null) ?? (e instanceof Error && e.name !== 'Error' ? e.name : 'exception'); try { tx.abort(); } catch { /* 無視 */ } }
      }
    })();
  });
}
const os = (tx, n) => tx.objectStore(n);
const W = (list) => [...new Set([...list, ...PORTABLE_STORES])]; // 容量検査は全ポータブルストアを読む（書き込みは meta で直列化済みなので並行性は変わらない）
/** 容量検査: 変更後の総量が書き込み上限を超えるなら true。同じトランザクション内で数えるので、複数タブの同時書き込みでも合計が上限を超えない。 */
const RECHECK = Symbol('adc.capacity_recheck');
/** 容量の判定規則（Phase 2B-0G・F1/F4）。変更前の総量 B と変更後の総量 A の「実測値」で決める（同じトランザクション内）。
 *  A が通常上限 N 以下なら可。A が N を超える場合は、B が与えられていて A が B より小さい（＝正当な減量）ときだけ可（予約領域の状態からの段階的な運用復帰）。
 *  それ以外（増加・同値）は拒否。B を持たない最初の試行では RECHECK を投げ、runCap が B を先に測って再実行する（通常の書き込みは走査 1 回のまま）。
 *  既存データの無断削除はしない。上限超過状態（B>T）からも減量だけは通す（救済経路）。 */
const overCapacity = async (tx, cap) => {
  const a = await portableBytes(tx); if (a <= writeLimit()) return false;
  if (cap?.before == null) throw RECHECK;
  return !(a < cap.before);
};
/** 書き込みトランザクションの実行。容量が通常上限を超える場合だけ、変更前の総量を測って 1 回再実行する（拒否時は元のトランザクションが abort 済みで何も残らない）。 */
async function runCap(db, stores, fn) {
  let need = false;
  for (let i = 0; i < 2; i++) {
    const r = await run(db, stores, async (tx, abort) => {
      const cap = { before: need ? await portableBytes(tx) : null };
      try { return await fn(tx, abort, cap); } catch (e) { if (e === RECHECK) { abort('capacity_recheck'); return undefined; } throw e; }
    });
    if (!r.ok && r.code === 'capacity_recheck') { need = true; continue; }
    return r;
  }
}
const getState = (tx) => req(os(tx, 'meta').get('state'));
/** 派生行（links・events・opResults・approvals）の書き込み前に、保存後の行長が 1 行の上限内か確認する（超えるなら例外 → トランザクション全体を破棄）。長い互換 ID が派生行で倍増しても、出力できない行を作らない。 */
const osz = (tx, n) => { const o = os(tx, n); const chk = (v) => { if (recordTooLarge(n, v)) throw Object.assign(new Error('record_too_large'), { code: 'record_too_large' }); return v; }; return { add: (v) => o.add(chk(v)), put: (v) => o.put(chk(v)) }; };
const putState = (tx, st) => req(os(tx, 'meta').put(st));
const leaseLive = (st, now) => !!st.lease && now <= st.lease.expiresAt;

/** 書き込み前の共通検査。null なら通過、文字列なら拒否の理由コード。
 *  不変条件: 時刻はトランザクションの中（状態を読んだ後）で評価する。トランザクションの待機中に期限が切れた場合に古い時刻で通さないため。
 *  now は関数（時計）を渡す。失効した復元リース・フラグは、書き込みトランザクション内でここが回収する（コミットされた場合のみ永続化）。 */
export function guard(st, ctx, { draft = false, noEpoch = false, now = Date.now, seqs = null } = {}) {
  const t = typeof now === 'function' ? now() : now; now = t;
  if (st.restore && !leaseLive(st, now)) { st.restore = null; st.lease = null; }
  // 公開前・回収対象の隔離領域は、下書きを含むすべての一般書き込みから拒否する（INV-01。この検査を移動・省略しないこと）。
  if (st.lifecycle && st.lifecycle !== 'ready') return 'not_published';
  if (!noEpoch && (!ctx || st.epoch !== ctx.epoch)) return 'stale_epoch'; // ctx 未読込（load 前）も拒否
  if (!draft && !st.writable) return 'not_writable';
  if (!draft && st.restore && leaseLive(st, now)) return 'restore_in_progress';
  // 加算する番号が上限に達していれば、書き込み前に拒否する（INV-05）。
  if ((seqs ?? [draft ? 'draftSeq' : 'changeSeq']).some((k) => !canAdvance(st[k]))) return 'sequence_exhausted';
  return null;
}
const bump = (st, { data = true, draft = false } = {}) => { if (data) st.changeSeq = advance(st.changeSeq); if (draft) st.draftSeq = advance(st.draftSeq); return st; };

export class Repo {
  constructor(db, { clock = () => Date.now() } = {}) { this.db = db; this.clock = clock; this.ctx = null; }
  /** 操作 ID を発行する（S-05。`g<世代>.<DB 固有 ID>.<UUID>`）。通常の書き込みはこの形式の ID だけを受け付ける。復元後（世代が進んだ後）に旧世代の ID を再送しても、結果の有無に関わらず拒否される。 */
  async newOpId(suffix = uuid()) { const st = await this.state(); return `g${st.epoch}.${st.dbId}.${suffix}`; } // suffix は呼び出し側が決める識別部分（既定は UUID）。文書 ID などの派生 ID はこの部分から決定的に作る
  /** 下書きセッション ID を発行する（S-06）。DB 固有 ID と実行世代を含み、別 DB・復元前の世代のセッションでは書き込めない。 */
  async newSessionId(suffix = uuid()) { const st = await this.state(); return `s${st.epoch}.${st.dbId}.${suffix}`; }
  async load() {
    // dbId を持たない既存の DB には、読み込み時に一度だけ発行する（試作中に作られた DB の移行。発行後は不変）
    const r = await run(this.db, ['meta'], async (tx) => { const st = await getState(tx); if (!st.dbId) { st.dbId = uuid(); await putState(tx, st); } return st; });
    this.ctx = { epoch: r.value.epoch, managedRevision: r.value.managedRevision, dbId: r.value.dbId }; return r.value;
  }
  state() { return run(this.db, ['meta'], async (tx) => getState(tx), { mode: 'readonly' }).then((r) => r.value); }

  // ---- 管理データ（v0.1 の 4 エンティティ）。managedRevision（全体の楽観的排他）と epoch を検査する
  async putEntity(kind, obj0) {
    let obj; try { obj = freezeInput(obj0); } catch { return { ok: false, code: 'bad_input' }; }
    if (!MANAGED.includes(kind) || !obj || typeof obj.id !== 'string' || !obj.id) return { ok: false, code: 'bad_input' };
    // 参照項目の型検査（I-01）: 必須の参照は空でない文字列、任意の参照は null/省略/空でない文字列。0・''・false を「参照なし」として通さない
    if ((kind === 'tasks' && (!isId(obj.projectId) || !isOptId(obj.assigneeAgentId))) || (kind === 'workSessions' && (!isId(obj.projectId) || !isId(obj.agentId) || !isOptId(obj.taskId)))) return { ok: false, code: 'bad_input' };
    // 新規 ID の 256 バイト制限は維持する。ただし、旧版から取り込まれた既存の長い ID（S-04）の更新は、記録が既に存在する場合に限り許す（トランザクション内で判定。新規 ID の迂回に使えない）
    if (recordTooLarge(kind, obj)) return { ok: false, code: 'record_too_large' }; // 容量契約: 保存後に復元できないレコードを作らない
    return this.#managedGrow([kind, 'documents', 'tasks', 'projects', 'agents', 'workSessions'], async (tx, _st, abort) => {
      // 参照整合性は書き込みと同じトランザクションで検査する（IndexedDB に外部キーは無い。事後検査には頼らない。INV-04）。
      const get = (s, id) => (typeof id === 'string' ? req(os(tx, s).get(id)) : Promise.resolve(undefined));
      if (idTooLong(obj.id) && !(await get(kind, obj.id))) return abort('id_too_long');
      if (kind === 'tasks') {
        if (!(await get('projects', obj.projectId))) return abort('project_missing');
        if (obj.assigneeAgentId != null && !(await get('agents', obj.assigneeAgentId))) return abort('reference_missing'); // FR-H03: 担当者は実在すること（履歴の復元でも verifySnapshot が同じ規則を検査する）
        const prev = await get('tasks', obj.id);
        if (prev && prev.projectId !== obj.projectId) {
          // 所属変更は、そのタスクを参照する文書・WorkSession が無い場合に限る（参照先の自動移動・履歴の書き換えはしない）
          if ((await req(os(tx, 'documents').getAll())).some((d) => d.taskId === obj.id && !d.deletedAt)) return abort('task_move_referenced_by_documents');
          if ((await req(os(tx, 'workSessions').getAll())).some((w) => w.taskId === obj.id)) return abort('task_move_referenced_by_worksessions');
        }
      }
      if (kind === 'workSessions') {
        if (!(await get('projects', obj.projectId)) || !(await get('agents', obj.agentId))) return abort('reference_missing');
        if (obj.taskId != null) {
          const t = await get('tasks', obj.taskId); if (!t) return abort('reference_missing');
          if (t.projectId !== obj.projectId) return abort('task_project_mismatch'); // 所属の食い違う WorkSession を作らない
        }
      }
      await req(os(tx, kind).put(obj)); return obj.id;
    });
  }
  async deleteEntity(kind, id) {
    if (!MANAGED.includes(kind) || typeof id !== 'string' || !id) return { ok: false, code: 'bad_input' }; // 管理データ 4 種以外（文書など）はこの経路で削除させない
    return this.#managed(['projects', 'agents', 'tasks', 'workSessions', 'documents'], async (tx, st, abort) => {
      if (kind === 'projects') {
        const docs = await req(os(tx, 'documents').index('byProject').getAll(id));
        if (docs.some((d) => !d.deletedAt)) return abort('referenced_by_documents');
        if ((await req(os(tx, 'tasks').index('byProject').getAll(id))).length || (await req(os(tx, 'workSessions').index('byProject').getAll(id))).length) return abort('referenced');
      } else if (kind === 'tasks') {
        if ((await req(os(tx, 'workSessions').getAll())).some((w) => w.taskId === id)) return abort('referenced');
        if ((await req(os(tx, 'documents').getAll())).some((d) => d.taskId === id && !d.deletedAt)) return abort('referenced_by_documents');
      } else if (kind === 'agents') {
        if ((await req(os(tx, 'tasks').getAll())).some((t) => t.assigneeAgentId === id)) return abort('referenced_by_tasks'); // FR-H03: タスクの担当者は参照中は削除できない（自動の参照解除・連鎖削除はしない）
        if ((await req(os(tx, 'workSessions').getAll())).some((w) => w.agentId === id) || (await req(os(tx, 'documents').getAll())).some((d) => d.authorAgentId === id && !d.deletedAt)) return abort('referenced');
      }
      await req(os(tx, kind).delete(id)); return id;
    });
  }
  async #managedGrow(stores, fn) { return this.#managed(stores, fn, true); }
  async #managed(stores, fn, grow = false) {
    const r = await runCap(this.db, W([...stores, 'meta', 'events']), async (tx, abort, cap) => {
      const st = await getState(tx); const g = guard(st, this.ctx, { now: this.clock, seqs: ['changeSeq', 'managedRevision'] }); if (g) return abort(g);
      if (st.managedRevision !== this.ctx.managedRevision) return abort('stale_managed_revision');
      const v = await fn(tx, st, abort); if (v === undefined) return undefined;
      if (grow && (await overCapacity(tx, cap))) return abort('capacity_exceeded');
      st.managedRevision = advance(st.managedRevision); bump(st); await putState(tx, st);
      return { value: v, managedRevision: st.managedRevision };
    });
    if (r.ok && r.value) this.ctx.managedRevision = r.value.managedRevision;
    return r;
  }

  // ---- 文書・改訂版・リンク
  async #prepare(rev) { return { ...rev, contentHash: await hashRevision(rev) }; } // トランザクションの外で計算する
  async #checkLinks(tx, links, newSeq, abort) {
    for (const l of links ?? []) {
      const t = await req(os(tx, 'revisions').get([l.targetDocId, l.targetRevNo]));
      if (!t) return abort('link_target_missing');
      if (!(t.createdSeq < newSeq)) return abort('link_target_not_older'); // R6: 時計ではなく作成連番
    }
    return true;
  }
  async createDoc(args0) {
    const args = freezeInput(args0); // 最初の非同期境界より前に入力を確定する（DR-H02）
    strictKeys(args, ['projectId', 'taskId', 'docType', 'title', 'body', 'git', 'links', 'authorAgentId', 'opId', 'reviewOutcome', 'acceptanceResult']); // 未知キーは黙って捨てず拒否
    const { projectId, taskId = null, docType, title, body, git = null, links = [], authorAgentId = null, opId, reviewOutcome, acceptanceResult } = args;
    if (!isOptId(reviewOutcome) || !isOptId(acceptanceResult)) return { ok: false, code: 'bad_input' }; // falsy（'' ・0・false）を黙って null にしない
    if (!isId(projectId) || !isOptId(taskId) || !isOptId(authorAgentId) || !linksShapeOk(links)) return { ok: false, code: 'bad_input' }; // I-01: 参照 ID の型・空値（falsy の取り違えで参照検査を飛ばさない）
    if (typeof opId !== 'string' || !opId) throw Object.assign(new Error('opId required'), { code: 'bad_input' });
    if (idTooLong(opId)) return { ok: false, code: 'id_too_long' }; // 識別子の長さ契約（R-03）: opId はレコード・イベント・結果に複製されるので、検査なしでは容量契約を迂回できる
    // docId は opId から決定的に作る（再試行・二重実行で別の文書を作らない）
    if (!OPID_RE.test(opId)) return { ok: false, code: 'invalid_op_id' };
    // 派生 ID（文書・イベント・承認）は操作 ID の識別部分（DB 固有 ID・世代の後ろ）から作る。操作 ID 全体は世代ごとに異なるが、識別部分が同じなら主キー衝突で拒否される（同じ識別部分の再利用による二重作成の防止）。
    const docId = 'doc_' + sfxOf(opId);
    if (utf8Bytes(docId) > MAX_DOC_ID_BYTES) return { ok: false, code: 'id_too_long' }; // 文書 ID の上限（派生 ID の有界化の根拠。MAX_DOC_ID_BYTES）
    const payload = { docId, docType, revNo: 1, projectId, taskId, authorAgentId, title, body, git, links, ...(reviewOutcome ? { reviewOutcome } : {}), ...(acceptanceResult ? { acceptanceResult } : {}) };
    const prepared = await this.#prepare(payload); // 不正入力はここで例外（書き込みの前に拒否）
    if (recordTooLarge('revisions', { docId, revNo: 1, ...rest(payload), contentHash: prepared.contentHash, hashVersion: 1, createdSeq: Number.MAX_SAFE_INTEGER, opId })) return { ok: false, code: 'record_too_large' };
    const fp = await fpOf('doc.create', prepared.contentHash);
    return runCap(this.db, W(['meta', 'projects', 'tasks', 'agents', 'counters', 'documents', 'revisions', 'links', 'events', 'opResults']), async (tx, abort, cap) => {
      const st = await getState(tx); const g = guard(st, this.ctx, { now: this.clock, seqs: [] }); if (g) return abort(g); // 世代・公開状態の検査（採番の検査は照合の後）
      const lk = await opLookup(tx, st, opId, 'doc.create', fp); if (lk?.bad) return abort(lk.bad); if (lk?.stale) return abort('stale_operation'); if (lk?.conflict) return abort('op_conflict'); if (lk?.gone) return abort('replay_target_missing'); if (lk) return lk.replay;
      if (!canAdvance(st.changeSeq)) return abort('sequence_exhausted'); // 再送の照合は採番に影響しないので、枯渇後も照合できる
      if (!(await req(os(tx, 'projects').get(projectId)))) return abort('project_missing');
      if (taskId !== null) { const t = await req(os(tx, 'tasks').get(taskId)); if (!t || t.projectId !== projectId) return abort('task_mismatch'); }
      if (authorAgentId !== null && !(await req(os(tx, 'agents').get(authorAgentId)))) return abort('agent_missing');
      const seq = st.changeSeq + 1;
      if (!(await this.#checkLinks(tx, links, seq, abort))) return undefined;
      const c = (await req(os(tx, 'counters').get('docSeq:' + projectId))) ?? { key: 'docSeq:' + projectId, value: 1 };
      if (!isPosInt(c.value)) return abort('counter_invalid'); // 文書番号は 1 以上の安全整数。0 などの不正値から番号を発行しない（DR-H04）
      if (!canAdvance(c.value)) return abort('sequence_exhausted'); // 文書番号も上限を超えて加算しない
      const docNo = c.value; await req(osz(tx, 'counters').put({ key: c.key, value: docNo + 1 })); // 採番行も行長を検査する: 長い既存プロジェクト ID 由来のキー（'docSeq:' + ID）は ID より 7 バイト長いので、検査なしでは出力できない行を作り得る（J-03）
      const header = { id: docId, projectId, taskId, docNo, type: docType, title, currentRevisionNo: 1, authorAgentId, sensitive: false, status: 'active' };
      await req(osz(tx, 'documents').add(header));
      await req(os(tx, 'revisions').add({ docId, revNo: 1, ...rest(payload), contentHash: prepared.contentHash, hashVersion: 1, createdSeq: seq, opId }));
      for (const [i, l] of links.entries()) await req(osz(tx, 'links').add({ id: `${docId}:1:${i}`, docId, revNo: 1, ...l, createdSeq: seq }));
      await req(osz(tx, 'events').add({ id: 'ev_' + sfxOf(opId), createdSeq: seq, kind: 'doc.create', entityId: docId }));
      const result = { docId, docNo, revNo: 1, createdSeq: seq, contentHash: prepared.contentHash };
      await req(osz(tx, 'opResults').put({ opId, kind: 'doc.create', fingerprint: fp, epoch: st.epoch, result, createdSeq: seq }));
      if (await overCapacity(tx, cap)) return abort('capacity_exceeded'); bump(st); await putState(tx, st); return result;
    });
  }
  async reviseDoc(args0) {
    let args; try { args = freezeInput(args0); } catch { return { ok: false, code: 'bad_input' }; }
    const { docId, expectedLatestRevNo, title, body, git = null, links = [], opId } = args ?? {};
    if (!isId(docId) || !linksShapeOk(links)) return { ok: false, code: 'bad_input' };
    if (!canAdvance(expectedLatestRevNo) || expectedLatestRevNo < 1 || typeof opId !== 'string' || !opId) return { ok: false, code: 'bad_input' }; if (idTooLong(opId)) return { ok: false, code: 'id_too_long' }; if (!OPID_RE.test(opId)) return { ok: false, code: 'invalid_op_id' }; // NaN・小数・負数・上限は書き込み前に拒否
    const cur = (await run(this.db, ['documents', 'revisions'], async (tx) => ({ d: await req(os(tx, 'documents').get(docId)), r: await req(os(tx, 'revisions').get([docId, expectedLatestRevNo])) }), { mode: 'readonly' })).value;
    if (!cur?.d || !cur.r) return { ok: false, code: 'doc_or_base_missing' };
    const revNo = expectedLatestRevNo + 1;
    const payload = { docId, docType: cur.d.type, revNo, projectId: cur.d.projectId, taskId: cur.d.taskId, authorAgentId: cur.d.authorAgentId, title, body, git, links };
    const prepared = await this.#prepare(payload);
    if (recordTooLarge('revisions', { docId, revNo, ...rest(payload), contentHash: prepared.contentHash, hashVersion: 1, createdSeq: Number.MAX_SAFE_INTEGER, opId })) return { ok: false, code: 'record_too_large' };
    const fp = await fpOf('doc.revise', docId, expectedLatestRevNo, prepared.contentHash);
    return runCap(this.db, W(['meta', 'documents', 'revisions', 'links', 'events', 'opResults']), async (tx, abort, cap) => {
      const st = await getState(tx); const g = guard(st, this.ctx, { now: this.clock, seqs: [] }); if (g) return abort(g); // 世代・公開状態の検査（採番の検査は照合の後）
      const lk = await opLookup(tx, st, opId, 'doc.revise', fp); if (lk?.bad) return abort(lk.bad); if (lk?.stale) return abort('stale_operation'); if (lk?.conflict) return abort('op_conflict'); if (lk?.gone) return abort('replay_target_missing'); if (lk) return lk.replay;
      if (!canAdvance(st.changeSeq)) return abort('sequence_exhausted'); // 再送の照合は採番に影響しないので、枯渇後も照合できる
      const d = await req(os(tx, 'documents').get(docId));
      if (!d || d.deletedAt) return abort('doc_deleted');
      if (d.currentRevisionNo !== expectedLatestRevNo) return abort('conflict_newer_revision');
      const seq = st.changeSeq + 1;
      if (!(await this.#checkLinks(tx, links, seq, abort))) return undefined;
      await req(os(tx, 'revisions').add({ docId, revNo, ...rest(payload), contentHash: prepared.contentHash, hashVersion: 1, createdSeq: seq, opId }));
      for (const [i, l] of links.entries()) await req(osz(tx, 'links').add({ id: `${docId}:${revNo}:${i}`, docId, revNo, ...l, createdSeq: seq }));
      await req(osz(tx, 'documents').put({ ...d, title, currentRevisionNo: revNo }));
      await req(osz(tx, 'events').add({ id: 'ev_' + sfxOf(opId), createdSeq: seq, kind: 'doc.revise', entityId: docId }));
      const result = { docId, revNo, createdSeq: seq, contentHash: prepared.contentHash };
      await req(osz(tx, 'opResults').put({ opId, kind: 'doc.revise', fingerprint: fp, epoch: st.epoch, result, createdSeq: seq }));
      if (await overCapacity(tx, cap)) return abort('capacity_exceeded'); bump(st); await putState(tx, st); return result;
    });
  }
  /** 承認・取り消し。ハッシュは先に別トランザクションで読んで再計算し、書き込みトランザクションで「版が存在し contentHash が同じ」を再確認する。 */
  async #approvalOp(kind, a0) {
    const a = this.#freeze(a0); if (!a) return { ok: false, code: 'bad_input' };
    const { docId, revNo, approvalId, opId } = a;
    if (!isId(docId) || !isPosInt(revNo) || typeof opId !== 'string' || !opId || !isOptId(approvalId) || (kind === 'revoke' && !isId(approvalId))) return { ok: false, code: 'bad_input' };
    if (idTooLong(opId)) return { ok: false, code: 'id_too_long' };
    if (!OPID_RE.test(opId)) return { ok: false, code: 'invalid_op_id' };
    const pre = (await run(this.db, ['revisions'], async (tx) => req(os(tx, 'revisions').get([docId, revNo])), { mode: 'readonly' })).value;
    if (!pre) return { ok: false, code: 'revision_missing' };
    const { contentHash, hashVersion, createdSeq, opId: _o, ...fields } = pre; void _o; void createdSeq;
    const recomputed = await hashRevision({ ...fields, docId, revNo, links: (await this.#linksOf(docId, revNo)) });
    if (recomputed !== contentHash) return { ok: false, code: 'hash_mismatch' };
    const fp = await fpOf('doc.' + kind, docId, revNo, approvalId ?? '', contentHash);
    return runCap(this.db, W(['meta', 'revisions', 'approvals', 'documents', 'events', 'opResults']), async (tx, abort, cap) => {
      const st = await getState(tx); const g = guard(st, this.ctx, { now: this.clock, seqs: [] }); if (g) return abort(g); // 世代・公開状態の検査（採番の検査は照合の後）
      const lk = await opLookup(tx, st, opId, 'doc.' + kind, fp); if (lk?.bad) return abort(lk.bad); if (lk?.stale) return abort('stale_operation'); if (lk?.conflict) return abort('op_conflict'); if (lk?.gone) return abort('replay_target_missing'); if (lk) return lk.replay;
      if (!canAdvance(st.changeSeq)) return abort('sequence_exhausted'); // 再送の照合は採番に影響しないので、枯渇後も照合できる
      const d = await req(os(tx, 'documents').get(docId)); if (!d || d.deletedAt) return abort('doc_deleted');
      const r = await req(os(tx, 'revisions').get([docId, revNo]));
      if (!r || r.contentHash !== contentHash) return abort('revision_changed');
      const existing = (await req(os(tx, 'approvals').index('byDocRev').getAll([docId, revNo])));
      const seq = st.changeSeq + 1;
      const ev = { id: 'ap_' + sfxOf(opId), docId, revNo, kind, contentHash, hashVersion, createdSeq: seq, createdAt: new Date(this.clock()).toISOString(), ...(approvalId ? { revokesApprovalId: approvalId } : {}) };
      const c = checkAppend(existing, ev); if (!c.ok) return abort('approval_' + c.code);
      await req(osz(tx, 'approvals').add(ev));
      await req(osz(tx, 'events').add({ id: 'ev_' + sfxOf(opId), createdSeq: seq, kind: 'doc.' + kind, entityId: docId }));
      const result = { approvalId: ev.id, createdSeq: seq };
      await req(osz(tx, 'opResults').put({ opId, kind: 'doc.' + kind, fingerprint: fp, epoch: st.epoch, result, createdSeq: seq }));
      if (await overCapacity(tx, cap)) return abort('capacity_exceeded'); bump(st); await putState(tx, st); return result;
    });
  }
  async #linksOf(docId, revNo) {
    const all = (await run(this.db, ['links'], async (tx) => req(os(tx, 'links').getAll()), { mode: 'readonly' })).value;
    return all.filter((l) => l.docId === docId && l.revNo === revNo).map(({ kind, targetDocId, targetRevNo }) => ({ kind, targetDocId, targetRevNo }));
  }
  approve(a) { return this.#approvalOp('approve', a); }
  revoke(a) { return this.#approvalOp('revoke', a); }
  #freeze(a) { try { return freezeInput(a) ?? {}; } catch { return null; } }

  // ---- 下書き（編集セッション単位。Q-05）
  async saveDraft(args0) {
    const a = this.#freeze(args0); if (!a) return { ok: false, code: 'bad_input' };
    const { sessionId, docId = null, baseRevNo = null, title = '', body = '' } = a;
    if (typeof sessionId !== 'string' || !sessionId || !isOptId(docId) || typeof title !== 'string' || typeof body !== 'string') return { ok: false, code: 'bad_input' }; // docId は null/省略（新規の下書き）か空でない文字列。'' ・0・false は新規扱いにも文書参照にもしない（I-H01）。主キーは空でない文字列（数値 ID は復元側が拒否するので、保存側でも受理しない。HR-04）
    if (idTooLong(sessionId)) return { ok: false, code: 'id_too_long' };
    if (recordTooLarge('drafts', { id: sessionId, docId, baseRevNo, title, body, updatedSeq: Number.MAX_SAFE_INTEGER })) return { ok: false, code: 'record_too_large' };
    return runCap(this.db, W(['meta', 'drafts', 'documents', 'revisions', 'endedDrafts']), async (tx, abort, cap) => {
      const st = await getState(tx); const g = guard(st, this.ctx, { draft: true, now: this.clock }); if (g) return abort(g);
      // セッションの拘束（S-06）: この DB で、現在の世代に発行されたセッションだけが書き込める。復元前のセッション・別 DB のセッションは再有効化されない。
      { const bad = idTagProblem(SESSION_RE, sessionId, st, 'session'); if (bad) return abort(bad); }
      if (await req(os(tx, 'endedDrafts').get(sessionId))) return abort('session_ended'); // 終了済みの編集セッションは遅延自動保存で復活させない
      if (docId !== null) {
        const d = await req(os(tx, 'documents').get(docId)); if (!d || d.deletedAt) return abort('doc_deleted');
        // 基底版は既存の改訂版でなければならない（存在しない版を基底にした下書きは保存しない）
        if (!isPosInt(baseRevNo) || !(await req(os(tx, 'revisions').get([docId, baseRevNo])))) return abort('draft_base_invalid');
      } else if (baseRevNo != null) return abort('draft_base_invalid'); // 新規の下書き（文書なし）は基底版を持たない
      await req(os(tx, 'drafts').put({ id: sessionId, docId, baseRevNo, title, body, updatedSeq: st.draftSeq + 1 }));
      if (await overCapacity(tx, cap)) return abort('capacity_exceeded'); bump(st, { data: false, draft: true }); await putState(tx, st); return true;
    });
  }
  async endDraft(sessionId) {
    if (typeof sessionId !== 'string' || !sessionId) return { ok: false, code: 'bad_input' };
    if (utf8Bytes(sessionId) > MAX_DERIVED_ID_BYTES && SESSION_RE.test(sessionId)) return { ok: false, code: 'id_too_long' }; // 世代つき形式の 513 バイト以上は正当な ID ではない。形式外の長い旧セッション ID は、下で「既存の下書きがあるときだけ」終了できる（新規の終了記録は作れない）
    return runCap(this.db, W(['meta', 'drafts', 'endedDrafts']), async (tx, abort, cap) => {
      const st = await getState(tx); const g = guard(st, this.ctx, { draft: true, now: this.clock }); if (g) return abort(g);
      if (idTooLong(sessionId) && !(await req(os(tx, 'drafts').get(sessionId)))) return abort('id_too_long'); // 257〜512 バイトは、復元で取り込まれた既存の下書き（I-L12）だけ終了できる。新規の長い ID は従来どおり拒否
      // 終了だけは、この DB で発行された旧世代のセッションにも許す（復元で取り込まれた旧世代の下書きを「保存も終了もできない行」にしない。I-M03）。
      // 終了は終了記録を足して下書きを消すだけで、保存（復活）は旧世代のままでは拒否される。別 DB・未来の世代・不正な形式は引き続き拒否する。
      { const bad = idTagProblem(SESSION_RE, sessionId, st, 'session'); const t = parseTag(sessionId);
        // 既に下書き本体がある ID（復元で取り込まれた別 DB・旧世代・形式外のもの）は、終了（下書きの削除＋終了記録）だけ許す。復活はしない（保存は拒否のまま）。内部レビュー A の指摘（取り込んだ下書きを消せない）
        if (bad && !(bad === 'stale_session' && t.epoch < st.epoch) && !(await req(os(tx, 'drafts').get(sessionId)))) return abort(bad); }
      await req(os(tx, 'drafts').delete(sessionId)); await req(os(tx, 'endedDrafts').put({ id: sessionId }));
      if (await overCapacity(tx, cap)) return abort('capacity_exceeded'); bump(st, { data: false, draft: true }); await putState(tx, st); return true;
    });
  }
  /** 照会（読み取りのみ）。新規操作とは別 API。結果が無ければ null。 */
  opResult(opId) { return run(this.db, ['opResults'], async (tx) => req(os(tx, 'opResults').get(opId)), { mode: 'readonly' }).then((r) => r.value ?? null); }

  /** 文書の完全削除（例外操作）。既定で拒否するもの: ①承認がある文書（force で解除）②他の文書の版からリンクで参照されている文書（allowReferenced で解除）。
   *  墓標には、削除した各版の {revNo, hashVersion, contentHash, createdSeq} と参照元を残す（本文は消す。再ハッシュはできないので墓標との照合になる）。
   *  承認イベント・採番は残し、対象の下書きセッションを同じトランザクションで終了する。 */
  async deleteDocFull(docId, { force = false, confirmed: confirmed0 = null, allowReferenced = false } = {}) {
    if (!isId(docId)) return { ok: false, code: 'bad_input' };
    const confirmed = confirmed0 === null ? null : this.#freeze(confirmed0); // 確認番号も最初の非同期境界の前に確定する
    // 破壊操作は確認番号（epoch・changeSeq・draftSeq の 3 つ）を省略できない。確認後に別タブが保存・下書き更新していれば拒否する（M04）。
    if (typeof force !== 'boolean' || typeof allowReferenced !== 'boolean') return { ok: false, code: 'bad_input' }; // 破壊操作のフラグは真偽値だけ（'no' のような真値で承認付き文書を削除させない）
    if (!confirmed || !isSeq(confirmed.epoch) || !isSeq(confirmed.changeSeq) || !isSeq(confirmed.draftSeq)) return { ok: false, code: 'confirmation_required' };
    // 被参照版の完全削除（墓標による参照保全）は仕様が未確定のため、試作では常に拒否する（M03）。allowReferenced は受け付けない。
    if (allowReferenced) return { ok: false, code: 'allow_referenced_unsupported' };
    return runCap(this.db, W(['meta', 'documents', 'revisions', 'links', 'approvals', 'drafts', 'endedDrafts', 'events']), async (tx, abort, cap) => {
      const st = await getState(tx); const g = guard(st, this.ctx, { now: this.clock, seqs: ['changeSeq', 'draftSeq'] }); if (g) return abort(g);
      if (st.epoch !== confirmed.epoch || st.changeSeq !== confirmed.changeSeq || st.draftSeq !== confirmed.draftSeq) return abort('changed_since_confirmation');
      const d = await req(os(tx, 'documents').get(docId)); if (!d || d.deletedAt) return abort('doc_missing');
      const aps = await req(os(tx, 'approvals').index('byDocRev').getAll(IDBKeyRange.bound([docId, 0], [docId, 1e9])));
      if (aps.length && !force) return abort('has_approvals');
      const allLinks = await req(os(tx, 'links').getAll());
      const docs = new Map((await req(os(tx, 'documents').getAll())).map((x) => [x.id, x]));
      const referencedBy = allLinks.filter((l) => l.targetDocId === docId && l.docId !== docId && docs.get(l.docId) && !docs.get(l.docId).deletedAt).map((l) => ({ docId: l.docId, revNo: l.revNo, targetRevNo: l.targetRevNo }));
      if (referencedBy.length) return abort('referenced_by_links');
      const revs = (await req(os(tx, 'revisions').getAll())).filter((r) => r.docId === docId).sort((a, b) => a.revNo - b.revNo);
      const tombstone = { revisions: revs.map((r) => ({ revNo: r.revNo, hashVersion: r.hashVersion, contentHash: r.contentHash, createdSeq: r.createdSeq })), referencedBy };
      const tombDoc = { id: docId, projectId: d.projectId, docNo: d.docNo, type: d.type, deletedAt: new Date(this.clock()).toISOString(), tombstone };
      // 墓標は 1 レコードに全版の要約を持つので、版数が極端に多い文書ではレコード上限を超え得る。書き込み前に拒否し、完全削除を安全に断る（R-03）
      if (recordTooLarge('documents', tombDoc)) return abort('record_too_large');
      for (const r of revs) await req(os(tx, 'revisions').delete([r.docId, r.revNo]));
      for (const l of allLinks.filter((x) => x.docId === docId)) await req(os(tx, 'links').delete(l.id));
      for (const dr of await req(os(tx, 'drafts').index('byDoc').getAll(docId))) { await req(os(tx, 'drafts').delete(dr.id)); await req(os(tx, 'endedDrafts').put({ id: dr.id })); }
      await req(os(tx, 'documents').put(tombDoc));
      const seq = advance(st.changeSeq);
      await req(osz(tx, 'events').add({ id: 'evdel/' + docId, createdSeq: seq, kind: 'doc.delete', entityId: docId }));
      // 完全削除も容量契約の対象（F1）: 墓標・削除イベントで正味増加し得るので、削除が必ず縮小すると仮定しない。変更後の実測値で判定する
      if (await overCapacity(tx, cap)) return abort('capacity_exceeded');
      bump(st, { draft: true }); await putState(tx, st); return { revisionsDeleted: revs.length };
    });
  }

  // ---- 整合性検査（読み取り専用。自動修正はしない）
  async verifyAll() {
    const r = await run(this.db, USER_STORES.concat(['drafts', 'endedDrafts', 'meta']), async (tx) => {
      const all = {}; for (const s of USER_STORES.concat(['drafts', 'endedDrafts'])) all[s] = await req(os(tx, s).getAll()); const st = await req(os(tx, 'meta').get('state')); all.__epoch = st?.epoch ?? null; all.__dbId = st?.dbId ?? null; return all;
    }, { mode: 'readonly' });
    const { __epoch, __dbId, ...snap } = r.value; return verifySnapshot(snap, { epoch: __epoch, dbId: __dbId }); // 現在の世代より前の操作結果は履歴（対象の存在を要求しない）
  }
}
/** 操作 ID の結び付け: opId に「種別」と「正準入力の指紋」を固定する。
 *  同じ opId・種別・指紋 → 保存済みの結果を返す（再試行。書き込まない）。同じ opId でも種別か入力が違えば op_conflict（別操作の結果を返さない）。 */
const sfxOf = (opId) => OPID_RE.exec(opId)?.[3];
// DB 固有 ID の正規形は小文字の UUID だけ（I-05）。大文字・混在表記を受け付けると、同じ ID の別表記で終了済みセッションの検査（完全一致）を迂回できる。
const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const OPID_RE = new RegExp(`^g([1-9]\\d*)\\.(${UUID})\\.(.+)$`);
const SESSION_RE = new RegExp(`^s([1-9]\\d*)\\.(${UUID})\\.(.+)$`);
/** 操作 ID・セッション ID の受付検査。st は書き込みと同じトランザクションで読んだ状態（DB 固有 ID と現在の世代）。 */
/** 操作 ID・セッション ID の ID 部の解析（形式が正規でなければ null）。復元の入口が「この DB の未来の世代を名乗る行」を拒否するために使う。 */
export const parseTag = (id) => { const m = typeof id === 'string' ? (OPID_RE.exec(id) ?? SESSION_RE.exec(id)) : null; return m ? { kind: id[0] === 'g' ? 'operation' : 'session', epoch: Number(m[1]), dbId: m[2] } : null; };
const idTagProblem = (re, id, st, what) => {
  const m = typeof id === 'string' ? re.exec(id) : null; if (!m) return 'invalid_' + (what === 'operation' ? 'op_id' : 'session_id');
  if (!st.dbId || m[2] !== st.dbId) return 'foreign_' + what; // 別 DB（別の隔離領域・同じバックアップから作った別 DB を含む）で発行された ID
  if (Number(m[1]) !== st.epoch) return what === 'operation' ? 'stale_operation' : 'stale_session'; // 現在より古い世代も、未来の世代も受け付けない
  return null;
};
const opLookup = async (tx, st, opId, kind, fp) => {
  // 世代の拘束（FR-H02。S-01）: 復元は新しい実行世代（epoch）を確立する。旧世代で記録された結果は「履歴」として残すが、現在の操作としては再送も再実行も拒否する。
  // 結果の有無に依らない: ①世代つき操作 ID（Repo.newOpId）が現在より古い、②結果が旧世代で記録されている、のいずれでも stale。過去結果の照会は読み取り専用の opResult を使う。
  const bad = idTagProblem(OPID_RE, opId, st, 'operation'); if (bad) return { bad }; // 形式・DB 固有 ID・世代のいずれかが現在と違えば、記録の有無に関わらず拒否（S-05。任意文字列 ID は受け付けない）
  const prev = await req(os(tx, 'opResults').get(opId)); if (!prev) return null;
  if (prev.epoch !== st.epoch) return { stale: true };
  if (prev.kind !== kind || prev.fingerprint !== fp) return { conflict: true };
  // 再送は、世代・公開状態の検査（guard。呼び出し側が先に実施）を通った後だけ照合し、記録した結果の対象が今も存在する場合だけ返す。
  // 対象が無い（完全削除など）なら、古い成功を返さず拒否する。過去の結果の照会は読み取り専用の Repo.opResult を使う。
  const r = prev.result ?? {};
  const alive = kind === 'doc.create' ? await (async () => { const d = await req(os(tx, 'documents').get(r.docId)); return !!d && !d.deletedAt; })()
    : kind === 'doc.revise' ? !!(await req(os(tx, 'revisions').get([r.docId, r.revNo])))
    : !!(await req(os(tx, 'approvals').get(r.approvalId)));
  if (!alive) return { gone: true };
  return { replay: { ...r, replayed: true } };
};
const fpOf = (kind, ...parts) => sha256Hex([kind, ...parts].join('\u0000'));
const strictKeys = (o, allowed) => { for (const k of Object.keys(o)) if (!allowed.includes(k)) throw Object.assign(new Error('unknown key: ' + k), { name: 'RejectedInput' }); };
const rest = ({ docType, projectId, taskId, authorAgentId, title, body, git, reviewOutcome, acceptanceResult }) => ({ docType, projectId, taskId, authorAgentId, title, body, git, reviewOutcome: reviewOutcome ?? null, acceptanceResult: acceptanceResult ?? null });

/** 墓標の形と内容の検査（意味上の整合性。ハッシュ一致は「本文が壊れていない」ことしか示さない）。 */
function tombstoneProblems(d, liveRevs) {
  const out = []; const t = d.tombstone; const hex64 = /^[0-9a-f]{64}$/;
  if (!t || typeof t !== 'object' || Array.isArray(t)) return ['tombstone_invalid'];
  if (typeof d.deletedAt !== 'string' || Number.isNaN(Date.parse(d.deletedAt))) out.push('tombstone_invalid_deletedAt');
  if (!Array.isArray(t.revisions) || !t.revisions.length) return [...out, 'tombstone_invalid'];
  let prev = 0;
  t.revisions.forEach((r, i) => {
    if (!r || r.revNo !== i + 1 || r.hashVersion !== 1 || !hex64.test(r.contentHash ?? '') || !Number.isSafeInteger(r.createdSeq) || r.createdSeq <= prev) out.push('tombstone_invalid_revision'); else prev = r.createdSeq;
  });
  if (!Array.isArray(t.referencedBy) || t.referencedBy.some((x) => typeof x?.docId !== 'string' || !Number.isSafeInteger(x.revNo) || !Number.isSafeInteger(x.targetRevNo))) out.push('tombstone_invalid_references');
  if (liveRevs?.length) out.push('tombstone_with_live_revisions'); // 墓標の文書に版が残っている
  return [...new Set(out)];
}

/** 全ストアのスナップショットの整合性（参照・版の連続・ハッシュ・承認の畳み込み・採番）。完全バックアップの検査と共通。 */
/** (docId, revNo) の複合キー。区切り文字を含む ID でも衝突・誤分解しないよう JSON 配列で表す（DR2-H02）。 */
const rk = (docId, revNo) => JSON.stringify([docId, revNo]);
export async function verifySnapshot(all, opts) {
  const { epoch = null, dbId = null } = opts ?? {};
  // 検査自体が例外で落ちる入力（想定外の形）を、検証の外へ投げ出さず明示的な不整合として扱う（I-06）。通常の入力では到達しない安全網で、検査の漏れを隠すためのものではない。
  try { return await verifySnapshotInner(all, { epoch, dbId }); } catch (e) { return [{ code: 'verify_exception', id: String(e?.message ?? e).slice(0, 60) }]; }
}
const OP_KINDS = ['doc.create', 'doc.revise', 'doc.approve', 'doc.revoke'];
const hex64 = /^[0-9a-f]{64}$/;
/** 操作結果（履歴）の形状。旧世代の記録でも形状・型・主キー・値は検査する（免除するのは「現在の操作としての資格」と「対象の現存」だけ。I-06）。 */
function opResultShapeProblem(o) {
  if (!o || typeof o !== 'object' || Array.isArray(o)) return 'not_object';
  if (!isId(o.opId)) return 'opId';
  if (!OP_KINDS.includes(o.kind)) return 'kind';
  if (typeof o.fingerprint !== 'string' || !hex64.test(o.fingerprint)) return 'fingerprint';
  if (!isSeq(o.createdSeq)) return 'createdSeq';
  if (o.retired !== undefined && o.retired !== true) return 'retired';
  if ((o.retired !== true || o.epoch !== undefined) && !isPosInt(o.epoch)) return 'epoch';
  for (const k of Object.keys(o)) if (!['opId', 'kind', 'fingerprint', 'epoch', 'result', 'createdSeq', 'retired'].includes(k)) return 'unknown_key:' + k;
  const r = o.result; if (!r || typeof r !== 'object' || Array.isArray(r)) return 'result';
  if (o.kind === 'doc.approve' || o.kind === 'doc.revoke') return isId(r.approvalId) && isSeq(r.createdSeq) ? null : 'result_fields';
  if (!isId(r.docId) || !isPosInt(r.revNo) || !isSeq(r.createdSeq) || typeof r.contentHash !== 'string' || !hex64.test(r.contentHash)) return 'result_fields';
  if (o.kind === 'doc.create' && !isPosInt(r.docNo)) return 'result_fields';
  return null;
}
/** 履歴（現在の操作・セッションとして通用しない ID）か。別 DB（dbId が異なる）で発行された ID は、世代の数値に関わらず通用しない。この DB 自身の ID は、現在の世代より前のものだけが履歴。
 *  dbId が未定（出力元を記録しない旧形式のファイル）のときは世代の比較だけで判定する。この DB を名乗る未来世代の行は、復元の入口（future_generation）が別に拒否する。 */
const isHistoryId = (id, kind, epoch, dbId) => { const t = parseTag(id); return !!t && t.kind === kind && (t.dbId !== (dbId ?? t.dbId) || (isPosInt(epoch) && t.epoch < epoch)); };
async function verifySnapshotInner(all, { epoch = null, dbId = null } = {}) {
  const problems = []; const P = (code, id) => problems.push({ code, id });
  // 参照項目の型（I-01）: 必須の参照は空でない文字列、任意の参照は null/省略/空でない文字列。falsy を「参照なし」として黙って通さない。
  for (const t of all.tasks ?? []) if (!isId(t.projectId) || !isOptId(t.assigneeAgentId)) P('ref_type_invalid', 'tasks:' + t.id);
  for (const w of all.workSessions ?? []) if (!isId(w.projectId) || !isId(w.agentId) || !isOptId(w.taskId)) P('ref_type_invalid', 'workSessions:' + w.id);
  for (const d of all.documents ?? []) if (!d.deletedAt && (!isId(d.projectId) || !isOptId(d.taskId) || !isOptId(d.authorAgentId))) P('ref_type_invalid', 'documents:' + d.id);
  for (const d of all.drafts ?? []) if (!isOptId(d.docId)) P('ref_type_invalid', 'drafts:' + d.id);
  for (const o of all.opResults ?? []) { const sp = opResultShapeProblem(o); if (sp) P('opresult_shape', (o && typeof o === 'object' && typeof o.opId === 'string' ? o.opId.slice(0, 40) : '?') + ':' + sp); }
  const ids = (s) => new Set((all[s] ?? []).map((x) => x.id));
  const proj = ids('projects'), task = new Map((all.tasks ?? []).map((t) => [t.id, t])), agent = ids('agents');
  const docs = new Map((all.documents ?? []).map((d) => [d.id, d]));
  for (const t of all.tasks ?? []) { if (!proj.has(t.projectId)) P('task_project_missing', t.id); if (t.assigneeAgentId != null && !agent.has(t.assigneeAgentId)) P('task_assignee_missing', t.id); }
  for (const w of all.workSessions ?? []) {
    if (!proj.has(w.projectId) || !agent.has(w.agentId) || (w.taskId && !task.has(w.taskId))) P('worksession_ref', w.id);
    else if (w.taskId && task.get(w.taskId).projectId !== w.projectId) P('worksession_task_mismatch', w.id); // H03: 所属の食い違う WorkSession
  }
  // 番号類は安全整数の範囲内（INV-05）。範囲外の値は、復元で次の加算が不正確になるため意味上の不正として拒否する。
  for (const [st, f] of [['revisions', 'createdSeq'], ['approvals', 'createdSeq'], ['links', 'createdSeq'], ['events', 'createdSeq'], ['opResults', 'createdSeq'], ['drafts', 'updatedSeq'], ['counters', 'value']]) for (const r of all[st] ?? []) if (!isSeq(r[f])) P('seq_invalid', st + ':' + (r.id ?? r.key ?? r.opId ?? r.docId));
  for (const d of all.documents ?? []) if (!isPosInt(d.docNo)) P('seq_invalid', 'documents:' + d.id);
  for (const c of all.counters ?? []) if (typeof c.key === 'string' && c.key.startsWith('docSeq:') && !isPosInt(c.value)) P('counter_invalid', c.key); // 文書番号の次番号は 1 以上（0 から番号 0 が発行されるのを防ぐ。DR-H04）
  const revByDoc = new Map();
  for (const r of all.revisions ?? []) { if (!revByDoc.has(r.docId)) revByDoc.set(r.docId, []); revByDoc.get(r.docId).push(r); }
  for (const d of docs.values()) {
    if (d.deletedAt) { for (const c of tombstoneProblems(d, revByDoc.get(d.id))) P(c, d.id); continue; }
    if (!proj.has(d.projectId)) P('doc_project_missing', d.id);
    if (d.taskId && (!task.has(d.taskId) || task.get(d.taskId).projectId !== d.projectId)) P('doc_task_mismatch', d.id);
    if (d.authorAgentId && !agent.has(d.authorAgentId)) P('doc_agent_missing', d.id);
    const revs = (revByDoc.get(d.id) ?? []).sort((a, b) => a.revNo - b.revNo);
    if (!revs.length || revs.some((r, i) => r.revNo !== i + 1) || revs.at(-1).revNo !== d.currentRevisionNo) P('revision_gap', d.id); // R3（墓標は除外済み）
  }
  const seqByRev = new Map((all.revisions ?? []).map((r) => [rk(r.docId, r.revNo), r.createdSeq]));
  const linksBySrc = new Map();
  for (const l of all.links ?? []) {
    if (!docs.has(l.docId) || docs.get(l.docId).deletedAt) { P('link_orphan_source', l.id); continue; }
    const t = docs.get(l.targetDocId);
    if (!t) { P('link_target_doc_missing', l.id); continue; }
    // 削除済みの対象は墓標の版情報で検査する（本文は無いが、版番号と作成連番は残っている）
    const ts = t.deletedAt ? t.tombstone?.revisions?.find((x) => x.revNo === l.targetRevNo)?.createdSeq : seqByRev.get(rk(l.targetDocId, l.targetRevNo));
    if (ts === undefined) P('link_target_rev_missing', l.id); else if (!(ts < l.createdSeq)) P('link_not_older', l.id);
    { const own = seqByRev.get(rk(l.docId, l.revNo)); if (own === undefined || own !== l.createdSeq) P('link_seq_mismatch', l.id); } // リンクは版の一部。版と同じ作成連番でなければならない
    if (t.deletedAt && !(t.tombstone?.referencedBy ?? []).some((x) => x.docId === l.docId && x.revNo === l.revNo)) P('tombstone_missing_reference', l.id);
    const k = rk(l.docId, l.revNo); if (!linksBySrc.has(k)) linksBySrc.set(k, []); linksBySrc.get(k).push({ kind: l.kind, targetDocId: l.targetDocId, targetRevNo: l.targetRevNo });
  }
  for (const r of all.revisions ?? []) {
    if (!docs.has(r.docId)) { P('revision_orphan', rk(r.docId, r.revNo)); continue; }
    { const d = docs.get(r.docId); if (!d.deletedAt && ((r.authorAgentId ?? null) !== (d.authorAgentId ?? null) || (r.authorAgentId && !agent.has(r.authorAgentId)))) P('revision_author_mismatch', rk(r.docId, r.revNo)); }
    { const d = docs.get(r.docId); if (!d.deletedAt && (r.projectId !== d.projectId || (r.taskId ?? null) !== (d.taskId ?? null) || r.revNo > d.currentRevisionNo)) P('revision_doc_mismatch', rk(r.docId, r.revNo)); }
    const { contentHash, hashVersion, createdSeq, opId, ...f } = r; void hashVersion; void createdSeq; void opId;
    try { if ((await hashRevision({ ...f, links: linksBySrc.get(rk(r.docId, r.revNo)) ?? [] })) !== contentHash) P('hash_mismatch', rk(r.docId, r.revNo)); } catch { P('hash_uncomputable', rk(r.docId, r.revNo)); }
  }
  const byRev = new Map();
  for (const a of all.approvals ?? []) { const k = rk(a.docId, a.revNo); if (!byRev.has(k)) byRev.set(k, []); byRev.get(k).push(a); }
  const revHash = new Map((all.revisions ?? []).map((r) => [rk(r.docId, r.revNo), r.contentHash]));
  for (const [k, evs] of byRev) {
    for (const p of foldApprovals(evs).problems) P('approval_' + p.code, p.id);
    const [docId, evRevNo] = JSON.parse(k); const d = docs.get(docId);
    if (!d) { for (const a of evs) P('approval_orphan', a.id); continue; }
    if (!d.deletedAt) { for (const a of evs) { if (revHash.get(k) !== a.contentHash) P('approval_hash_mismatch', a.id); if (!(a.createdSeq > (seqByRev.get(k) ?? Infinity))) P('approval_before_revision', a.id); } }
    else { const tr = d.tombstone?.revisions?.find((x) => x.revNo === evRevNo); for (const a of evs) { if (!tr || tr.contentHash !== a.contentHash) P('approval_tombstone_mismatch', a.id); else if (!(a.createdSeq > tr.createdSeq)) P('approval_before_revision', a.id); } }
  }
  // 下書きの参照: 基底版は「新規（docId なし・baseRevNo なし）」か「実在する文書の実在する版」のどちらか（DR2-M04）。
  for (const d of all.drafts ?? []) {
    if (d.docId == null) { if (d.baseRevNo != null) P('draft_base_invalid', d.id); continue; }
    const doc = docs.get(d.docId);
    if (!doc || doc.deletedAt) P('draft_doc_missing', d.id); else if (!Number.isSafeInteger(d.baseRevNo) || d.baseRevNo < 1 || !seqByRev.has(rk(d.docId, d.baseRevNo))) P('draft_base_invalid', d.id);
  }
  // 履歴として残る参照（endedDrafts は ID のみ。events・opResults は削除済み文書の墓標を含む文書ヘッダの存在が必須、承認結果は承認イベントの存在が必須）
  const apIds = new Set((all.approvals ?? []).map((a) => a.id));
  for (const e of all.events ?? []) if (typeof e.kind === 'string' && e.kind.startsWith('doc.') && !docs.has(e.entityId)) P('event_entity_missing', e.id);
  for (const o of all.opResults ?? []) {
    // 履歴として保持した旧世代の記録（復元で対象が無くなり得る。再送・再実行はされない。FR-H02）: 旧形式の retired 印、または現在の世代（epoch）より前の世代の記録は、対象の存在を要求しない（行を書き換えずに履歴を保持するため）。
    if (opResultShapeProblem(o)) continue; // 形状の不正は上で報告済み（以降の参照検査を不正な形に対して行わない）
    // 履歴の保存資格と現在の操作の実行資格は別（Phase 2B-0K・JR-01・家主承認 §8〜§9）。履歴の行は、形状・型・主キー・fingerprint・結果を上で検査したうえで保存する。参照先（対象）の現存を要求するのは、
    // 実行資格を持ち得る行（世代つき操作 ID `g<epoch>.<dbId>.…` の形式）だけ。世代つきでない操作 ID（旧試作の ID）は opLookup が invalid_op_id で必ず拒否するため、どの DB・どの世代でも再送も再実行もされず、
    // 対象が復元などで無くなっても履歴として保持できる（世代の大小に依存しない。外部ファイルの世代を実行世代に採用せず、行も書き換えない）。
    if (o.retired === true || isHistoryId(o.opId, 'operation', epoch, dbId) || (isPosInt(epoch) && isPosInt(o.epoch) && o.epoch < epoch) || !OPID_RE.test(o.opId) || (!dbId && !!parseTag(o.opId))) continue;
    if (o.kind?.startsWith('doc.') && o.kind !== 'doc.approve' && o.kind !== 'doc.revoke' && !docs.has(o.result?.docId)) P('opresult_target_missing', o.opId);
    if ((o.kind === 'doc.approve' || o.kind === 'doc.revoke') && !apIds.has(o.result?.approvalId)) P('opresult_target_missing', o.opId);
  }
  const maxNo = new Map(); for (const d of docs.values()) maxNo.set(d.projectId, Math.max(maxNo.get(d.projectId) ?? 0, d.docNo));
  const ctr = new Map((all.counters ?? []).map((c) => [c.key, c.value]));
  for (const [pid, n] of maxNo) if ((ctr.get('docSeq:' + pid) ?? 0) < n + 1) P('counter_behind', pid); // 採番は最大 docNo + 1 以上（高水位）
  { const seen = new Set(); for (const r of all.revisions ?? []) { if (seen.has(r.createdSeq)) P('seq_duplicate', rk(r.docId, r.revNo)); seen.add(r.createdSeq); } } // 版の作成連番は一意（一意索引に合わせる）
  for (const s of ['projects', 'agents', 'tasks', 'workSessions', 'documents', 'links', 'approvals', 'events', 'drafts']) for (const r of all[s] ?? []) if (typeof r.id !== 'string' || !r.id) P('key_invalid', s);
  const legacyOps = legacyOpIndex(all); const apById = new Map((all.approvals ?? []).map((a) => [a.id, a])); for (const [s, f] of DERIVED_ID_KEYS) for (const r of all[s] ?? []) if (typeof r[f] === 'string' && utf8Bytes(r[f]) > derivedIdLimit(s, r, legacyOps, apById)) P('id_too_long', s + ':' + r[f].slice(0, 40)); // 内部生成 ID は復元でも長さを制限する（互換の長い ID は旧版由来の主キーだけ）
  for (const [s, f] of [['counters', 'key'], ['opResults', 'opId'], ['endedDrafts', 'id'], ['templates', 'id']]) for (const r of all[s] ?? []) if (typeof r[f] !== 'string' || !r[f]) P('key_invalid', s); // 復元時に IDB の DataError で失敗しないよう、全可搬ストアの主キーを検証で確認する
  // 終了記録と下書き本体が同じセッション ID で共存してよいのは、その下書きが現在の実行世代より前（書き込めない旧世代）のとき（終了前のバックアップの現地復元で起きる。I-03）。
  // 現在の世代（書き込める）の下書きに終了記録があるのは「終了済みの復活」なので不整合。
  { const ended = new Set((all.endedDrafts ?? []).map((e) => e.id)); for (const d of all.drafts ?? []) if (ended.has(d.id)) { if (!isHistoryId(d.id, 'session', epoch, dbId)) P('draft_session_ended', d.id); } }
  const keySeen = new Set(); for (const d of all.documents ?? []) { const k = d.projectId + ':' + d.docNo; if (keySeen.has(k)) P('docNo_duplicate', d.id); keySeen.add(k); }
  return problems;
}
