// v0.1 → 新保存基盤への取り込み（試作）と、v0.1 互換ファイルの生成（R-b は「生成と検証」のみ。旧版への実適用は行わない）。
// 設計意図（docs/v0.2/migration-state-machine.md、Q-01/Q-02）:
//  - 取り込み元は「v0.1 の JSON バックアップ」。ファイルが壊れていないこと（整合性）と、元データの最新性は別の問題。
//    古いタブから書き出された JSON は完全なファイルでも古い。よって取り込みは常にスナップショット ID（生バイトの SHA-256）と
//    書き出し時刻を記録し、再取り込み時は前回との差分を示して止まる（黙って上書き・統合しない）。
//  - 取り込みは 1 トランザクション。コミット前の中断は痕跡を残さない。同じ ID（SHA-256）の再取り込みは何もしない（冪等）。
//  - 移行済み DB に別スナップショットが来たら停止して差分を返す（三者比較による再移行は別機能）。
import { req, run, guard, advance, PORTABLE_STORES, portableBytes, writeLimit, recordTooLarge, valueProblem, verifySnapshot } from './store.mjs';
import { parseStrictJson } from './strict-json.mjs';
import { sha256Hex } from './canonical.mjs';
import { utf8Bytes } from './utf8.mjs';

/** 旧版ファイルの取り込み・互換ファイル出力の処理予算（バックアップと同じ 128MiB が既定かつ上限。厳しくはできるが緩められない）。
 *  メモリの見積りはバックアップの復元と同じ係数（入力の約 6 倍）で判定する。係数は backup.mjs の MEMORY_FACTORS.import と同値（循環参照を避けて複製）。 */
export const MAX_LEGACY_BYTES = 128 * 1024 * 1024;
const IMPORT_FACTOR = 6;
const budgetOk = (b) => Number.isSafeInteger(b) && b > 0 && b <= MAX_LEGACY_BYTES;
const utf8Len = utf8Bytes;

const KINDS = ['projects', 'agents', 'tasks', 'workSessions'];
/** v0.1 が受理するエンティティの許可項目（src/types の定義）。R-b の互換ファイルはこの項目だけを出力する（新側の追加項目を漏らさない）。 */
export const LEGACY_FIELDS = {
  projects: ['id', 'name', 'repo', 'description', 'status', 'createdAt', 'updatedAt'],
  agents: ['id', 'name', 'kind', 'roles'],
  tasks: ['id', 'projectId', 'title', 'notes', 'status', 'assigneeAgentId', 'links', 'ownerApproved', 'approvedAt', 'createdAt', 'updatedAt'],
  workSessions: ['id', 'projectId', 'taskId', 'agentId', 'startedAt', 'endedAt', 'durationMinutes', 'workDate', 'source', 'note'],
};
const project = (kind, e) => Object.fromEntries(LEGACY_FIELDS[kind].filter((k) => k in e && e[k] !== undefined).map((k) => [k, e[k]]));

/** 旧版入力の検証。重複キー拒否の厳密 JSON → app・schemaVersion（ちょうど 2。未知・欠落・文字列は拒否）→ 旧版の実パーサ（型・ID・所属・参照）。
 *  旧版の実パーサはメモリ上で呼ぶだけで、旧版の保存領域には何も書かない。パーサが無い環境では安全側（拒否）。 */
export async function parseV01(text, { legacy = null, budgetBytes = MAX_LEGACY_BYTES } = {}) {
  if (typeof text !== 'string') return { ok: false, code: 'bad_input' };
  if (!budgetOk(budgetBytes)) return { ok: false, code: 'invalid_budget' }; // 未指定は既定値。明示した不正値は拒否（無制限にしない）
  // 展開（解析・複製）の前に判定する。長さ×6 が予算を超えれば UTF-8 の計算も不要（バイト数 ≥ 文字数）
  if (text.length * IMPORT_FACTOR > budgetBytes || utf8Len(text) * IMPORT_FACTOR > budgetBytes) return { ok: false, code: 'over_budget' };
  let j; try { j = parseStrictJson(text); } catch { return { ok: false, code: 'bad_json' }; }
  if (j?.app !== 'ai-dev-control' || typeof j.data !== 'object' || j.data === null || Array.isArray(j.data)) return { ok: false, code: 'not_v01_backup' };
  if (j.data.schemaVersion !== 2) return { ok: false, code: 'unsupported_schema_version' };
  if (!legacy?.parseBackup) return { ok: false, code: 'legacy_parser_unavailable' };
  const r = legacy.parseBackup(text); if (!r.ok) return { ok: false, code: 'legacy_invalid', detail: r.error };
  const data = Object.fromEntries(KINDS.map((k) => [k, r.data[k]]));
  return { ok: true, data, exportedAt: j.exportedAt ?? null, snapshotId: await sha256Hex(text) };
}

const diff = (cur, inc) => {
  const d = {}; for (const k of KINDS) {
    const a = new Map(cur[k].map((e) => [e.id, JSON.stringify(e)])); const b = new Map(inc[k].map((e) => [e.id, JSON.stringify(e)]));
    d[k] = { added: [...b.keys()].filter((i) => !a.has(i)), removed: [...a.keys()].filter((i) => !b.has(i)), changed: [...b.keys()].filter((i) => a.has(i) && a.get(i) !== b.get(i)) };
  } return d;
};
const isEmptyDiff = (d) => Object.values(d).every((x) => !x.added.length && !x.removed.length && !x.changed.length);

/** hooks.failAt: 'before_put' | 'after_puts'（テスト用の障害注入。例外で abort する） */
export async function importV01(repo, text, { hooks = {}, legacy = null, budgetBytes = MAX_LEGACY_BYTES } = {}) {
  const p0 = await parseV01(text, { legacy, budgetBytes }); if (!p0.ok) return p0;
  // 旧版パーサの出力は信頼しない（注入できる・getter や Proxy で検査後に変わり得る）: 検査の前に複製して固定し、以後は複製だけを検査・書き込みする
  let p; try { p = { ...p0, data: structuredClone(p0.data) }; } catch { return { ok: false, code: 'unsupported_value' }; }
  if (!p.data || typeof p.data !== 'object' || KINDS.some((k) => !Array.isArray(p.data[k]))) return { ok: false, code: 'integrity', detail: ['legacy_data_shape'] };
  // 同一種別内の主キー重複は拒否する（後の行が前の行を黙って上書きして件数と食い違うのを防ぐ。I-L07。旧版の実パーサも重複を拒否する）
  for (const k of KINDS) { const seen = new Set(); for (const e of p.data[k]) { if (e && typeof e === 'object' && typeof e.id === 'string') { if (seen.has(e.id)) return { ok: false, code: 'integrity', detail: ['duplicate_primary_key'] }; seen.add(e.id); } } }
  // 取り込み後のデータが新しい容量契約（レコード上限・総量上限）を満たさなければ、書き込み前に拒否する（R-08）。部分取り込みは残さない。
  for (const k of KINDS) for (const e of p.data[k]) { if (e === null || typeof e !== 'object') return { ok: false, code: 'unsupported_value' }; if (valueProblem(e)) return { ok: false, code: 'unsupported_value' }; if (recordTooLarge(k, e)) return { ok: false, code: 'record_too_large' }; }
  // 参照・主キーの独立検査（HR-04）: 旧版パーサの検証結果を信頼しない（パーサは注入でき、差し替えや不具合で不正な参照が通り得る）。
  // 新保存基盤自身の検査（verifySnapshot。復元・通常保存と同じ規則）を、取り込み後に成立する状態へ適用する。旧版由来の長い ID は互換のため許可する（S-04）。
  { const snap = Object.fromEntries([...PORTABLE_STORES, 'ghSnapshots'].map((s) => [s, []])); for (const k of KINDS) snap[k] = p.data[k];
    const problems = await verifySnapshot(snap); if (problems.length) return { ok: false, code: 'integrity', detail: problems }; }
  return run(repo.db, [...new Set(['meta', ...KINDS, ...PORTABLE_STORES])], async (tx, abort) => {
    const m = tx.objectStore('meta'); const st = await req(m.get('state'));
    if (st.epoch !== repo.ctx.epoch) return abort('stale_epoch');
    const g = guard(st, repo.ctx, { now: repo.clock, seqs: ['changeSeq', 'managedRevision'] }); if (g) return abort(g); // 他の書き込み経路と同じ共通検査（時刻はトランザクション内で評価・失効フラグの回収を含む）
    const cur = {}; for (const k of KINDS) cur[k] = await req(tx.objectStore(k).getAll());
    if (st.migration) {
      if (st.migration.snapshotId === p.snapshotId) return { status: 'already_imported', snapshotId: p.snapshotId };
      const d = diff(cur, p.data); return { status: 'needs_remigration', previous: { snapshotId: st.migration.snapshotId, exportedAt: st.migration.exportedAt }, incoming: { snapshotId: p.snapshotId, exportedAt: p.exportedAt }, diff: d, identicalContent: isEmptyDiff(d) };
    }
    if (KINDS.some((k) => cur[k].length) || st.managedRevision > 0) return abort('target_not_empty'); // 移行元なしのデータがある領域へは取り込まない
    if (hooks.failAt === 'before_put') throw Object.assign(new Error('injected'), { code: 'injected_before_put' });
    for (const k of KINDS) for (const e of p.data[k]) await req(tx.objectStore(k).put(e));
    if ((await portableBytes(tx)) > writeLimit()) return abort('capacity_exceeded'); // 取り込み後の総量が契約内か（同一トランザクション。超過なら全体を破棄）
    if (hooks.failAt === 'after_puts') throw Object.assign(new Error('injected'), { code: 'injected_after_puts' }); // 書き込み後・コミット前に中断 → 全体が破棄される
    st.migration = { snapshotId: p.snapshotId, exportedAt: p.exportedAt, importedAt: new Date(repo.clock()).toISOString(), counts: Object.fromEntries(KINDS.map((k) => [k, p.data[k].length])) };
    st.managedRevision = advance(st.managedRevision); st.changeSeq = advance(st.changeSeq); await req(m.put(st));
    return { status: 'imported', snapshotId: p.snapshotId, counts: st.migration.counts };
  });
}

/** R-b 互換ファイルの生成。管理データのみ・旧版の許可項目のみ（文書・版・リンク・承認・下書き・新側の追加項目は出さない）。
 *  生成物は旧版の実パーサ（メモリ上）で検証し、通らなければ出力しない。旧版の保存領域へは適用しない。 */
export async function buildCompatFile(repo, { legacy = null, now = new Date(repo.clock()), budgetBytes = MAX_LEGACY_BYTES } = {}) {
  if (!budgetOk(budgetBytes)) return { ok: false, code: 'invalid_budget' };
  // ストアごとに読み、読んだ分の UTF-8 バイトが予算（整形・複製の係数を見込んだ値）を超えた時点で中止する。整形後の文字列を作る前に拒否する。
  const r = await run(repo.db, KINDS, async (tx) => { const o = {}; let n = 0; for (const k of KINDS) { const rows = await req(tx.objectStore(k).getAll()); n += utf8Len(JSON.stringify(rows)); if (n * 3 > budgetBytes) return { over: true }; o[k] = rows.map((e) => project(k, e)); } return o; }, { mode: 'readonly' });
  if (!r.ok) return { ok: false, code: r.code };
  if (r.value.over) return { ok: false, code: 'over_budget' };
  const text = JSON.stringify({ app: 'ai-dev-control', exportedAt: now.toISOString(), data: { schemaVersion: 2, ...r.value } }, null, 2);
  if (utf8Len(text) > budgetBytes) return { ok: false, code: 'over_budget' };
  if (!legacy?.parseBackup) return { ok: false, code: 'legacy_parser_unavailable' };
  const v = legacy.parseBackup(text); if (!v.ok) return { ok: false, code: 'legacy_invalid', detail: v.error };
  return { ok: true, text };
}
