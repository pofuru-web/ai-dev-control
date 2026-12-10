// 隔離領域（復元先の別名 DB）のライフサイクル管理（INV-01・INV-02、docs/v0.2/storage-invariants.md）。
// 状態: creating（作成直後）→ verifying（データ書き込み済み・読み戻し検証中）→ ready（公開）。
//       失敗・取消は reclaiming（回収中・回収保留）へ移る（failed は予約値で、現在の実装は書かない）。ready 以外は一般の保存処理から使えない（store.mjs の guard）。
// 設計意図:
//  - 公開（ready）は meta.lifecycle の永続的な変更で表し、その変更と最終状態の確定を同一トランザクションで行う。
//  - 削除権は「作成者トークン一致 かつ lifecycle が ready でない」場合のみ。公開後は作成者でも削除できない（INV-02）。
//  - 物理削除（deleteDatabase）は別 DB の状態更新と原子的ではない。そのため先に lifecycle='reclaiming' を書き込む（論理的な隔離）。
//    以後は、物理削除が blocked でも、公開処理（verifying→ready）は失敗し、一般書き込みも拒否される。順序を入れ替えてはならない。
//  - 所有者が途中で終了した領域は reclaimStale が、期限（createdAt からの経過）を過ぎたものだけ回収する。公開済みは回収しない。
import { req, run, isInternalName } from './store.mjs';
import { openPhysical, deleteDb } from './physical.mjs';
import * as catalog from './catalog.mjs';

/** 隔離領域を新規作成する。この呼び出しが作成者（upgradeneeded を受けた 1 者）のときだけ token を返す。既存名は触れずに拒否する。 */
export async function createIsolated(name) {
  // 論理名と同名の通常 DB が既にあれば触れず拒否する（名前の横取りを防ぐ）。物理名は世代ごとに一意で、再利用しない（DR-H01）。
  if (!catalog.validLogical(name)) return { ok: false, code: 'invalid_name' }; // 文字列でない・空・カタログ自身／予約接頭辞（adc-）の名前は使えない
  if (isInternalName(name)) return { ok: false, code: 'internal_name' }; // 論理名として内部名前空間は使えない（FR-H01）
  // 名前確保が先（HR-01）: 通常 open も同じ原子的な確保を通すので、どちらかの確保が必ず先に成立する。確保の後に、確保前から存在した通常 DB（確保の無い既存 DB）を確認する。
  const token = crypto.randomUUID(); const physical = catalog.newPhysical(name); let created = false; let db;
  const c = await catalog.claim(name, physical, token); if (!c.ok) return { ok: false, code: c.code };
  let exists; try { exists = (await indexedDB.databases()).some((d) => d.name === name); } catch (e) { await catalog.unclaim(name, physical); return { ok: false, code: 'open_failed', detail: e.message }; }
  if (exists) { await catalog.unclaim(name, physical); return { ok: false, code: 'target_exists' }; } // 確保しただけで何も作っていない: 取り下げる（退役の印・garbage は残さない）
  try { db = await openPhysical(physical, { creatorToken: token, onCreated: () => { created = true; } }); } catch (e) { if (created) await catalog.release(name, physical); else await catalog.unclaim(name, physical); /* 何も作っていなければ取り下げ（退役の印を残さない） */ return { ok: false, code: created ? 'open_failed_after_create' : 'open_failed', detail: e.message, token: created ? token : null }; }
  // 作成の遅れた所有者の対応が、回復処理（released_orphan）で既に外されていないか確認する。外されていたら自分が作った DB は使わない（論理名は退役済みで、到達できない）。
  if ((await catalog.physicalOf(name)) !== physical) { db.close(); await deleteDb(physical); return { ok: false, code: 'claim_released' }; }
  return { ok: true, db, token, physical };
}

// 隔離領域として作られ（createdBy と lifecycle がある）、かつ ready でないものだけが回収対象。lifecycle の無い通常の DB は決して対象にしない。
const UNPUBLISHED = (st) => typeof st?.createdBy === 'string' && !!st.createdBy && ['creating', 'verifying', 'failed', 'reclaiming'].includes(st.lifecycle);

/** 論理的な隔離（lifecycle='reclaiming'）を永続化してから物理削除を試みる。所有者トークンが一致し、かつ未公開の場合のみ。
 *  戻り値の status: deleted / blocked（保留。論理的には回収対象のまま）/ error / refused。blocked を削除成功として扱わない。 */
export async function reclaimOwned(name, token) {
  if (typeof token !== 'string' || !token) return { ok: false, status: 'refused', code: 'not_owner' };
  return reclaim(name, (st) => (st.createdBy !== token ? 'not_owner' : null), undefined, (ent) => (ent.token === token ? null : 'not_owner'));
}

/** 回収の対象として「観測した世代」を取り出す（R-05）。reclaimStale にはこの物理名を渡す。所有者トークンは返さない。 */
export async function observeGeneration(name) { const e = await catalog.entryOf(name); return e?.physical ? { physical: e.physical, claimedAt: e.claimedAt } : null; }

/** 所有者が終了した領域の回収（回収実行者）。未公開で、createdAt から ttlMs を過ぎたものだけ。公開済み・期限内は拒否する。 */
export async function reclaimStale(name, { ttlMs, now = Date.now(), physical } = {}) {
  // 論理名だけで回収すると、観測後に世代が交代した未公開の後継まで巻き込む（R-05）。観測した物理名の指定を必須とし、回収の直前に現在の世代と一致を確認する。
  if (typeof physical !== 'string' || !physical) return { ok: false, status: 'refused', code: 'physical_required' };
  // 期限・時刻が有限の数でないと比較が常に偽になり、生存中の所有者の領域を回収してしまう（NaN 迂回。DR2-M02 と同型）
  if (!Number.isFinite(ttlMs) || ttlMs < 0 || !Number.isFinite(now)) return { ok: false, status: 'refused', code: 'invalid_ttl' };
  return reclaim(name, (st) => (!Number.isFinite(st.createdAt) || now - st.createdAt <= ttlMs ? 'not_expired' : null), physical,
    (ent) => (!Number.isFinite(ent.claimedAt) || now - ent.claimedAt <= ttlMs ? 'not_expired' : null));
}

const OPEN_WAIT_MS = 1500;
async function reclaim(name, authorize, expectPhysical, authorizeEntry) {
  if (isInternalName(name)) return { ok: false, status: 'refused', code: 'internal_name' }; // 回収の対象は論理名。内部名では世代の照合が成り立たない（FR-H01）
  // 先行する削除が保留（他の接続が開いたまま）だと、後続の open も同じ待ち行列で完了しない。無期限に待たず、期限を過ぎたら blocked を返す（DR2-M05）。
  // 遅れて開いた接続は必ず閉じる。blocked は論理的には回収対象のままで、削除成功とは扱わない。
  const ent = await catalog.entryOf(name);
  if (ent && ent.physical === null) return { ok: false, status: 'refused', code: 'retired' }; // 退役済みの論理名には対象となる世代がない
  if (expectPhysical !== undefined && (ent?.physical ?? name) !== expectPhysical) return { ok: false, status: 'refused', code: 'generation_changed' }; // 観測後に世代が交代した: 後継には触れない
  const physical = ent?.physical ?? name; // 論理名に対応する現在の世代だけを対象にする
  let db; const opening = openPhysical(physical, { create: false }); let late = false;
  try { db = await Promise.race([opening, new Promise((_, rej) => setTimeout(() => { late = true; rej(new Error('open_pending')); }, OPEN_WAIT_MS))]); }
  catch (e) { if (late) { opening.then((d) => d.close(), () => {}); return { ok: false, status: 'blocked', code: 'deletion_blocked' }; }
    if (e?.name !== 'AbortError' && e?.name !== 'PhysicalNotReserved') return { ok: false, status: 'error', code: 'open_failed' }; // 確保の無い物理名（作成されなかった名前）は存在しないのと同じ扱い
    // 対応表だけが残り物理 DB が無い（claim の後・作成の前に所有者が終了した、または DB が外から消えた）。R-06:
    // 所有者（またはリース期限切れ）と確認できれば、対応だけを外して後継作成を可能にする。物理 DB が無いので、データは何も失われない。
    if (ent?.physical === physical && authorizeEntry && !authorizeEntry(ent)) { await catalog.release(name, physical); const d = await deleteDb(physical); if (d.status === 'deleted') await catalog.settle(physical); return { ok: true, status: 'released_orphan', code: null, physical }; }
    return { ok: false, status: 'refused', code: ent?.physical === physical && authorizeEntry ? authorizeEntry(ent) : 'missing' }; }
  const r = await run(db, ['meta'], async (tx, abort) => {
    const m = tx.objectStore('meta'); const st = await req(m.get('state'));
    if (!st) return abort('no_state');
    if (!UNPUBLISHED(st)) return abort(st.lifecycle === 'ready' ? 'published' : 'not_isolated'); // 公開後は作成者の削除権が失効（INV-02）。隔離領域でない DB は対象外
    const why = authorize(st); if (why) return abort(why);
    st.lifecycle = 'reclaiming'; st.reclaimingAt = Date.now(); await req(m.put(st)); return true;
  });
  db.close();
  if (!r.ok) return { ok: false, status: 'refused', code: r.code };
  // 論理的な隔離（lifecycle）は永続化済み。次に論理名の対応を外す（以後、後継は同名を即座に使える）→ 旧物理名だけを削除する。
  // 旧物理名は再利用されないので、保留中・遅延した削除要求は後継世代に到達しない。
  await catalog.release(name, physical);
  const d = await deleteDb(physical); if (d.status === 'deleted') await catalog.settle(physical);
  return { ok: d.status === 'deleted', status: d.status, code: d.status === 'deleted' ? null : 'deletion_' + d.status, physical };
}

/** 削除が済んでいない旧世代の物理 DB を、再度削除する（blocked の後始末）。後継世代の物理名は garbage に入らない */
export async function sweepGarbage() {
  const out = []; for (const g of await catalog.garbage()) { const d = await deleteDb(g.physical); if (d.status === 'deleted') await catalog.settle(g.physical); out.push({ physical: g.physical, status: d.status }); }
  return out;
}
