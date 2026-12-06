// v0.1 → 新保存基盤への取り込み（試作）と、v0.1 互換ファイルの生成（R-b は「生成と検証」のみ。旧版への実適用は行わない）。
// 設計意図（docs/v0.2/migration-state-machine.md、Q-01/Q-02）:
//  - 取り込み元は「v0.1 の JSON バックアップ」。ファイルが壊れていないこと（整合性）と、元データの最新性は別の問題。
//    古いタブから書き出された JSON は完全なファイルでも古い。よって取り込みは常にスナップショット ID（生バイトの SHA-256）と
//    書き出し時刻を記録し、再取り込み時は前回との差分を示して止まる（黙って上書き・統合しない）。
//  - 取り込みは 1 トランザクション。コミット前の中断は痕跡を残さない。同じ ID（SHA-256）の再取り込みは何もしない（冪等）。
//  - 移行済み DB に別スナップショットが来たら停止して差分を返す（三者比較による再移行は別機能）。
import { req, run } from './store.mjs';
import { parseStrictJson } from './strict-json.mjs';
import { sha256Hex } from './canonical.mjs';

const KINDS = ['projects', 'agents', 'tasks', 'workSessions'];
export async function parseV01(text) {
  const j = parseStrictJson(text);
  if (j?.app !== 'ai-dev-control' || typeof j.data !== 'object' || j.data === null) return { ok: false, code: 'not_v01_backup' };
  for (const k of KINDS) if (!Array.isArray(j.data[k])) return { ok: false, code: 'missing_' + k };
  for (const k of KINDS) { const ids = new Set(); for (const e of j.data[k]) { if (typeof e?.id !== 'string' || !e.id) return { ok: false, code: 'bad_id_' + k }; if (ids.has(e.id)) return { ok: false, code: 'duplicate_id_' + k }; ids.add(e.id); } }
  const pid = new Set(j.data.projects.map((e) => e.id)), aid = new Set(j.data.agents.map((e) => e.id)), tid = new Set(j.data.tasks.map((e) => e.id));
  for (const t of j.data.tasks) if (!pid.has(t.projectId)) return { ok: false, code: 'dangling_task_project' };
  for (const w of j.data.workSessions) if (!pid.has(w.projectId) || !aid.has(w.agentId) || (w.taskId && !tid.has(w.taskId))) return { ok: false, code: 'dangling_worksession_ref' };
  return { ok: true, data: j.data, exportedAt: j.exportedAt ?? null, snapshotId: await sha256Hex(text) };
}

const diff = (cur, inc) => {
  const d = {}; for (const k of KINDS) {
    const a = new Map(cur[k].map((e) => [e.id, JSON.stringify(e)])); const b = new Map(inc[k].map((e) => [e.id, JSON.stringify(e)]));
    d[k] = { added: [...b.keys()].filter((i) => !a.has(i)), removed: [...a.keys()].filter((i) => !b.has(i)), changed: [...b.keys()].filter((i) => a.has(i) && a.get(i) !== b.get(i)) };
  } return d;
};
const isEmptyDiff = (d) => Object.values(d).every((x) => !x.added.length && !x.removed.length && !x.changed.length);

/** hooks.failAt: 'before_put' | 'after_puts'（テスト用の障害注入。例外で abort する） */
export async function importV01(repo, text, { hooks = {} } = {}) {
  const p = await parseV01(text); if (!p.ok) return p;
  return run(repo.db, ['meta', ...KINDS], async (tx, abort) => {
    const m = tx.objectStore('meta'); const st = await req(m.get('state'));
    if (st.epoch !== repo.ctx.epoch) return abort('stale_epoch');
    if (!st.writable) return abort('not_writable');
    if (st.restore) return abort('restore_in_progress');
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
    st.managedRevision += 1; st.changeSeq += 1; await req(m.put(st));
    return { status: 'imported', snapshotId: p.snapshotId, counts: st.migration.counts };
  });
}

/** R-b 互換ファイルの生成（管理データのみ。文書・版・リンク・承認・下書きは含めない＝v0.1 に表現がない）。旧版へは適用しない。 */
export async function buildCompatFile(repo, { now = new Date(repo.clock()) } = {}) {
  const r = await run(repo.db, KINDS, async (tx) => { const o = {}; for (const k of KINDS) o[k] = await req(tx.objectStore(k).getAll()); return o; }, { mode: 'readonly' });
  const data = { schemaVersion: 2, ...r.value };
  return JSON.stringify({ app: 'ai-dev-control', exportedAt: now.toISOString(), data }, null, 2);
}
