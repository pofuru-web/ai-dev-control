// M2（adc:local:v1:prev への書き込み防止の印）の設置・解除（docs/v0.2/migration-state-machine.md 2 章）。
// 同一オリジンの補助であり、単独では旧版の書き込みを完全には止められない（検査通過後の保存は印や本体を書き換え得る）。
// 不変条件: ① 設置前に元の :prev の生値（無ければ「無し」）を退避し、読み戻して一致を確認してから置く
//   ② 自分の印を「元の値」として退避しない（再実行の冪等性） ③ 他者の印・未知の schemaVersion>2 は拒否
//   ④ 解除は自分の印がある場合だけ、記録した元の値へ戻す（無ければキーを削除）。元の値と食い違う場合は停止
export const PREV = 'adc:local:v1:prev';
const ORIG = (id) => `adc:v2:prev-original:${id}`;
const parse = (s) => { try { return JSON.parse(s); } catch { return undefined; } };
export const isMark = (raw) => { const p = typeof raw === 'string' ? parse(raw) : undefined; return !!p && p.schemaVersion === 3 && p.adcGate?.kind === 'v2-migration' ? p : null; };

export function placeMark(ls, migrationId) {
  const cur = ls.getItem(PREV);
  const mark = isMark(cur);
  if (mark) return mark.adcGate.migrationId === migrationId ? { ok: true, status: 'already_placed' } : { ok: false, code: 'foreign_mark' };
  const p = cur === null ? undefined : parse(cur);
  if (p && typeof p.schemaVersion === 'number' && p.schemaVersion > 2) return { ok: false, code: 'unknown_newer_prev' };
  const saved = JSON.stringify({ present: cur !== null, raw: cur });
  ls.setItem(ORIG(migrationId), saved);
  if (ls.getItem(ORIG(migrationId)) !== saved) return { ok: false, code: 'original_not_kept' };
  const m = JSON.stringify({ schemaVersion: 3, adcGate: { kind: 'v2-migration', migrationId, placedAt: new Date().toISOString(), originalPrevKey: ORIG(migrationId) }, note: 'write-protection marker by AI Dev Control v0.2 prototype' });
  ls.setItem(PREV, m);
  return ls.getItem(PREV) === m ? { ok: true, status: 'placed' } : { ok: false, code: 'mark_not_readback' };
}
export function removeMark(ls, migrationId) {
  const mark = isMark(ls.getItem(PREV));
  if (!mark) return { ok: true, status: 'no_mark' }; // 印が無ければ外す作業は不要
  if (mark.adcGate.migrationId !== migrationId) return { ok: false, code: 'foreign_mark' };
  const o = parse(ls.getItem(ORIG(migrationId)) ?? 'null');
  if (!o) return { ok: false, code: 'original_missing' };
  if (o.present) ls.setItem(PREV, o.raw); else ls.removeItem(PREV);
  const now = ls.getItem(PREV);
  return (o.present ? now === o.raw : now === null) ? { ok: true, status: 'removed' } : { ok: false, code: 'restore_mismatch' };
}
