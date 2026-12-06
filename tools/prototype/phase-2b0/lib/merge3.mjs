// 管理データ（プロジェクト・担当者・タスク・作業時間）の ID 単位の三者比較（再移行。docs/v0.2/migration-state-machine.md 4 章）。
// Q-07 の区別: 比較には 2 種類ある。
//   (1) 共通祖先を使う比較: 双方が同じ基準 base から分岐した場合（mergeCommonAncestor）
//   (2) 双方で異なる復帰基準を使う比較: 旧側・新側がそれぞれ別の時点の基準を持つ場合（mergeDivergentBases）。C（別オリジン）の再移行はこちら
// 不変条件: 一方だけの変更のみ自動適用。双方が変更・削除対編集・参照される削除は conflict にして自動適用しない。文書側は変更しない。
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const ST = (m) => new Map(m.map((x) => [x.id, x]));

function decide(id, base, a, b, refs, labels) {
  // base / a / b: 各側での値（undefined = 存在しない）。a=旧側の現在値、b=新側の現在値。
  const baseA = base.a, baseB = base.b;
  const chA = !eq(baseA, a), chB = !eq(baseB, b);
  if (!chA && !chB) return { id, outcome: 'unchanged' };
  if (eq(a, b)) return { id, outcome: 'same_change' };
  if (chA && !chB) {
    if (a === undefined) return refs.has(id) ? { id, outcome: 'conflict', reason: 'old_deleted_but_referenced' } : { id, outcome: 'apply_old_delete' };
    return { id, outcome: 'apply_old', value: a };
  }
  if (!chA && chB) return { id, outcome: 'keep_new' };
  return { id, outcome: 'conflict', reason: a === undefined || b === undefined ? 'delete_vs_edit' : 'both_changed', labels };
}

function run(kinds, baseOld, baseNew, oldNow, newNow, refsByKind) {
  const result = { applied: {}, conflicts: [], unchanged: 0 };
  for (const k of kinds) {
    const bo = ST(baseOld[k] ?? []), bn = ST(baseNew[k] ?? []), on = ST(oldNow[k] ?? []), nn = ST(newNow[k] ?? []);
    const ids = new Set([...bo.keys(), ...bn.keys(), ...on.keys(), ...nn.keys()]);
    const out = [];
    for (const id of [...ids].sort()) {
      const r = decide(id, { a: bo.get(id), b: bn.get(id) }, on.get(id), nn.get(id), refsByKind[k] ?? new Set(), k);
      if (r.outcome === 'unchanged') result.unchanged++;
      else out.push({ kind: k, ...r });
    }
    result.applied[k] = out.filter((x) => x.outcome === 'apply_old' || x.outcome === 'apply_old_delete');
    result.conflicts.push(...out.filter((x) => x.outcome === 'conflict'));
  }
  return result;
}
export const mergeCommonAncestor = (base, oldNow, newNow, refs, kinds = ['projects', 'agents', 'tasks', 'workSessions']) => run(kinds, base, base, oldNow, newNow, refs);
export const mergeDivergentBases = (baseOld, baseNew, oldNow, newNow, refs, kinds = ['projects', 'agents', 'tasks', 'workSessions']) => run(kinds, baseOld, baseNew, oldNow, newNow, refs);
