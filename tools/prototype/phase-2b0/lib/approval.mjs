// 承認状態の正本（Q-03）。順序は永続化された createdSeq と revokesApprovalId の参照関係だけで決め、
// 壁時計（createdAt）は一切使わない。現在の承認状態・履歴表示・復元検査・書き込み前検査が同じ関数を使う。
// 不変条件: ① 同じ改訂版に有効な承認は最大 1 件 ② revoke は「同じ改訂版の、より小さい createdSeq の、未取り消しの approve」だけを指す
//   ③ createdSeq は一意。違反は problems に列挙し、状態は「違反した行を無視した最初の整合した解釈」で返す。
export function foldApprovals(events) {
  const problems = [];
  const sorted = [...events].sort((a, b) => a.createdSeq - b.createdSeq);
  const seen = new Set();
  const approvals = new Map(); // id -> { ev, revokedBy }
  let active = null;
  for (const ev of sorted) {
    if (!Number.isInteger(ev.createdSeq)) { problems.push({ code: 'bad_seq', id: ev.id }); continue; }
    if (seen.has(ev.createdSeq)) { problems.push({ code: 'duplicate_seq', id: ev.id }); continue; }
    seen.add(ev.createdSeq);
    if (ev.kind === 'approve') {
      if (ev.revokesApprovalId) problems.push({ code: 'approve_with_revokes', id: ev.id });
      if (active) { problems.push({ code: 'double_approve', id: ev.id }); continue; }
      approvals.set(ev.id, { ev, revokedBy: null });
      active = ev.id;
    } else if (ev.kind === 'revoke') {
      const t = approvals.get(ev.revokesApprovalId);
      if (!t) { problems.push({ code: 'revoke_unknown_ref', id: ev.id }); continue; }
      if (t.ev.docId !== ev.docId || t.ev.revNo !== ev.revNo) { problems.push({ code: 'revoke_other_revision', id: ev.id }); continue; }
      if (t.revokedBy) { problems.push({ code: 'double_revoke', id: ev.id }); continue; }
      t.revokedBy = ev.id;
      if (active === t.ev.id) active = null;
    } else problems.push({ code: 'bad_kind', id: ev.id });
  }
  return { status: active ? 'approved' : 'none', activeApprovalId: active, problems };
}

/** 書き込み前の検査: 追加しようとするイベントを既存の履歴に足したとき、問題が増えないこと。 */
export function checkAppend(existing, ev) {
  const before = foldApprovals(existing);
  const after = foldApprovals([...existing, ev]);
  if (after.problems.length > before.problems.length) return { ok: false, code: after.problems.at(-1).code };
  if (ev.kind === 'approve' && after.activeApprovalId !== ev.id) return { ok: false, code: 'not_applied' };
  if (ev.kind === 'revoke' && before.activeApprovalId !== ev.revokesApprovalId) return { ok: false, code: 'revoke_target_not_active' };
  return { ok: true };
}
