// v0.1 → 新保存基盤への取り込み（試作）と、v0.1 互換ファイルの生成（R-b は「生成と検証」のみ。旧版への実適用は行わない）。
// 設計意図（docs/v0.2/migration-state-machine.md、Q-01/Q-02）:
//  - 取り込み元は「v0.1 の JSON バックアップ」。ファイルが壊れていないこと（整合性）と、元データの最新性は別の問題。
//    古いタブから書き出された JSON は完全なファイルでも古い。よって取り込みは常にスナップショット ID（生バイトの SHA-256）と
//    書き出し時刻を記録し、再取り込み時は前回との差分を示して止まる（黙って上書き・統合しない）。
//  - 取り込みは 1 トランザクション。コミット前の中断は痕跡を残さない。同じ ID（SHA-256）の再取り込みは何もしない（冪等）。
//  - 移行済み DB に別スナップショットが来たら停止して差分を返す（三者比較による再移行は別機能）。
import { req, run, guard, advance } from './store.mjs';
import { parseStrictJson } from './strict-json.mjs';
import { sha256Hex } from './canonical.mjs';

/** 旧版ファイルの取り込み・互換ファイル出力の上限（バックアップ検証の既定予算 128MiB と同じ。超過は安全側で拒否） */
export const MAX_LEGACY_BYTES = 128 * 1024 * 1024;
const utf8Len = (t) => new TextEncoder().encode(t).length;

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
export async function parseV01(text, { legacy = null } = {}) {
  if (typeof text !== 'string') return { ok: false, code: 'bad_input' };
  if (text.length > MAX_LEGACY_BYTES || utf8Len(text) > MAX_LEGACY_BYTES) return { ok: false, code: 'over_budget' };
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
export async function importV01(repo, text, { hooks = {}, legacy = null } = {}) {
  const p = await parseV01(text, { legacy }); if (!p.ok) return p;
  return run(repo.db, ['meta', ...KINDS], async (tx, abort) => {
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
    if (hooks.failAt === 'after_puts') throw Object.assign(new Error('injected'), { code: 'injected_after_puts' }); // 書き込み後・コミット前に中断 → 全体が破棄される
    st.migration = { snapshotId: p.snapshotId, exportedAt: p.exportedAt, importedAt: new Date(repo.clock()).toISOString(), counts: Object.fromEntries(KINDS.map((k) => [k, p.data[k].length])) };
    st.managedRevision = advance(st.managedRevision); st.changeSeq = advance(st.changeSeq); await req(m.put(st));
    return { status: 'imported', snapshotId: p.snapshotId, counts: st.migration.counts };
  });
}

/** R-b 互換ファイルの生成。管理データのみ・旧版の許可項目のみ（文書・版・リンク・承認・下書き・新側の追加項目は出さない）。
 *  生成物は旧版の実パーサ（メモリ上）で検証し、通らなければ出力しない。旧版の保存領域へは適用しない。 */
export async function buildCompatFile(repo, { legacy = null, now = new Date(repo.clock()) } = {}) {
  const r = await run(repo.db, KINDS, async (tx) => { const o = {}; for (const k of KINDS) o[k] = (await req(tx.objectStore(k).getAll())).map((e) => project(k, e)); return o; }, { mode: 'readonly' });
  const text = JSON.stringify({ app: 'ai-dev-control', exportedAt: now.toISOString(), data: { schemaVersion: 2, ...r.value } }, null, 2);
  if (text.length > MAX_LEGACY_BYTES || utf8Len(text) > MAX_LEGACY_BYTES) return { ok: false, code: 'over_budget' };
  if (!legacy?.parseBackup) return { ok: false, code: 'legacy_parser_unavailable' };
  const v = legacy.parseBackup(text); if (!v.ok) return { ok: false, code: 'legacy_invalid', detail: v.error };
  return { ok: true, text };
}
