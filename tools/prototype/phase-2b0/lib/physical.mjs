// 物理 IndexedDB の低水準操作（HR-08）。保存基盤の内部専用。公開 API（store.mjs・backup.mjs・isolated.mjs）はこれらを再公開しない。
// 設計意図:
//  - 低水準の open / delete は、通常 API の安全条件（名前確保・所有権・公開状態・世代）を迂回し得る。ES モジュールは import の到達性を隠せないため、
//    この 2 つの関数自身がカタログ（catalog.mjs）の記録を検査して、確保されていない物理名の作成・生きている DB の削除を拒否する。
//  - open: 物理名がカタログに「現在の対応」として確保されていること（通常 DB は claimPlain、隔離領域は claim の後）。確保の無い名前の DB は作れない・開けない。
//  - delete: 物理名が garbage（対応を外して回収待ちにした旧世代）に記録されていること。現在の対応・通常 DB は削除できない。
//  - 同一オリジンの任意の JavaScript が indexedDB を直接呼ぶことは防げない（保証範囲外。docs/v0.2/storage-safety-boundary.md）。
import { isReserved, isGarbage } from './catalog.mjs';
import { INITIAL_STATE, KEYPATHS } from './schema.mjs';

export async function openPhysical(name, { create = true, creatorToken = null, onCreated = null } = {}) {
  if (!(await isReserved(name))) throw Object.assign(new Error('physical_not_reserved'), { name: 'PhysicalNotReserved' });
  return new Promise((res, rej) => {
    const r = indexedDB.open(name, 1);
    r.onupgradeneeded = () => {
      if (!create) { r.transaction.abort(); return; }
      onCreated?.();
      const db = r.result;
      for (const [s, kp] of Object.entries(KEYPATHS)) db.createObjectStore(s, { keyPath: kp });
      r.transaction.objectStore('tasks').createIndex('byProject', 'projectId');
      r.transaction.objectStore('workSessions').createIndex('byProject', 'projectId');
      const d = r.transaction.objectStore('documents'); d.createIndex('byProjectNo', ['projectId', 'docNo'], { unique: true }); d.createIndex('byProject', 'projectId');
      r.transaction.objectStore('revisions').createIndex('byCreatedSeq', 'createdSeq', { unique: true });
      r.transaction.objectStore('approvals').createIndex('byDocRev', ['docId', 'revNo']);
      r.transaction.objectStore('links').createIndex('byTarget', ['targetDocId', 'targetRevNo']);
      r.transaction.objectStore('drafts').createIndex('byDoc', 'docId');
      // 隔離領域（creatorToken あり）は 'creating' で生まれ、公開（ready）されるまで一般の保存処理から使えない（INV-01）。
      r.transaction.objectStore('meta').put({ ...INITIAL_STATE(), ...(creatorToken ? { createdBy: creatorToken, lifecycle: 'creating', createdAt: Date.now() } : {}) });
    };
    r.onsuccess = () => { r.result.onversionchange = () => r.result.close(); res(r.result); }; // 他タブの削除・更新を妨げない
    r.onerror = () => rej(r.error); r.onblocked = () => rej(new Error('blocked'));
  });
}

/** 物理 DB の削除。結果: deleted / blocked（他の接続が閉じるまで保留。削除は未完了）/ error / refused（回収待ちでない＝削除権が無い）。blocked を成功として扱わない。 */
export async function deleteDb(name, { waitMs = 1500 } = {}) {
  if (!(await isGarbage(name))) return { status: 'refused', error: 'not_garbage' };
  return new Promise((res) => {
    // 先行する削除が保留中だと、後続の削除要求では onblocked が来ないことがある。無期限に待たず、期限で blocked を返す（削除要求自体は保留のまま残る）。
    let done = false; const fin = (v) => { if (!done) { done = true; clearTimeout(timer); res(v); } }; const timer = setTimeout(() => fin({ status: 'blocked' }), waitMs);
    const r = indexedDB.deleteDatabase(name); r.onsuccess = () => fin({ status: 'deleted' }); r.onerror = () => fin({ status: 'error', error: r.error?.name ?? 'error' }); r.onblocked = () => fin({ status: 'blocked' });
  });
}
