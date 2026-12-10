// 論理的な保存領域名と物理 IndexedDB 名の対応表（DR-H01）。
// 目的: 古い deleteDatabase 要求が blocked のまま残り、あとから同じ物理名の後継 DB を消す事故を構造的に防ぐ。
//  - 隔離領域の物理名は作成のたびに一意（`<論理名>~<UUID>`）で、再利用しない。保留中の旧削除要求は旧物理名にしか届かない。
//  - 論理名 → 現在の物理名の対応は、このカタログ DB の単一トランザクションで原子的に取得・解放する（複数 DB にまたがる原子性は仮定しない）。
//  - 回収は「対応を外す（旧世代を論理的に切り離す）→ 物理削除」の順。物理削除が保留でも、論理名は後継が即座に使える。
//  - 物理削除が済んでいない旧物理名は garbage に残し、sweep で再試行する。blocked を削除成功と扱わない。
const CAT = 'adc-catalog';
let conn = null;
/** 論理名として使える名前: 空でない文字列で、カタログ自身の物理名（adc-catalog 1 つだけ。接頭辞全体は禁止しない＝既存の有効な名前を失わせない）を使わない（2B-0H レビュー: カタログ DB を通常 DB として開けてしまう経路の遮断）。 */
export const validLogical = (n) => typeof n === 'string' && n.length > 0 && n !== CAT;
function open() {
  if (conn) return conn;
  conn = new Promise((res, rej) => {
    const r = indexedDB.open(CAT, 1);
    r.onupgradeneeded = () => { r.result.createObjectStore('names', { keyPath: 'logical' }); r.result.createObjectStore('garbage', { keyPath: 'physical' }); };
    r.onsuccess = () => { r.result.onversionchange = () => { r.result.close(); conn = null; }; res(r.result); };
    r.onerror = () => { conn = null; rej(r.error); };
  });
  return conn;
}
const rq = (r) => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
async function tx(stores, mode, fn) {
  const db = await open();
  return new Promise((res, rej) => {
    const t = db.transaction(stores, mode); let out;
    t.oncomplete = () => res(out); t.onerror = () => rej(t.error); t.onabort = () => rej(t.error ?? new Error('catalog_aborted'));
    Promise.resolve(fn(t)).then((v) => { out = v; }, (e) => { try { t.abort(); } catch { /* 既に終了 */ } rej(e); });
  });
}
/** 論理名に対応する現在の物理名（無ければ null: 通常の DB は論理名＝物理名） */
export const physicalOf = (logical) => tx(['names'], 'readonly', async (t) => (await rq(t.objectStore('names').get(logical)))?.physical ?? null);
export const entryOf = (logical) => tx(['names'], 'readonly', (t) => rq(t.objectStore('names').get(logical)));
export const newPhysical = (logical) => `${logical}~${crypto.randomUUID()}`;
/** 論理名を原子的に確保する。既に対応があれば target_exists（同名並行作成の成功は高々 1 件） */
export function claim(logical, physical, token) {
  return tx(['names'], 'readwrite', async (t) => {
    if (!validLogical(logical)) return { ok: false, code: 'invalid_name' }; // 低水準でも予約名（adc-catalog）・空・非文字列の論理名は確保しない（I-L03）
    const s = t.objectStore('names'); const cur = await rq(s.get(logical)); if (cur?.physical) return { ok: false, code: 'target_exists' }; // 退役の印（physical=null）だけなら、正規の後継作成として確保できる
    await rq(s.put({ logical, physical, token, claimedAt: Date.now() })); return { ok: true };
  });
}
/** 対応を外し、物理削除が未完了の旧世代として garbage に記録する（同一トランザクション）。対応が別世代（後継）なら何もしない */
export function release(logical, physical) {
  return tx(['names', 'garbage'], 'readwrite', async (t) => {
    const s = t.objectStore('names'); const cur = await rq(s.get(logical));
    // 対応を外す代わりに「退役済み」の印を残す（R-02）: 一般の open が同名の通常 DB を作り直して、後継の作成を妨げないようにする
    if (cur?.physical === physical) await rq(s.put({ logical, physical: null, retiredAt: Date.now() }));
    // 対応が別の物理名（他の論理名・後継）を指しているなら、その物理名を garbage に入れない（生きている DB を削除可能にしない）
    if (cur?.physical === physical || (physical !== logical && physical.startsWith(logical + '~'))) await rq(t.objectStore('garbage').put({ physical, logical, since: Date.now() }));
    return { released: cur?.physical === physical };
  });
}
/** 通常 DB（論理名＝物理名）の名前確保（HR-01）。通常の open も隔離作成と同じカタログの原子的な確保を通す。
 *  確保済みならその対応を返す。退役済みなら拒否。隔離作成が先に確保していれば、その物理名を返す（呼び出し側は隔離領域として扱う）。 */
export function claimPlain(logical) {
  return tx(['names'], 'readwrite', async (t) => {
    if (!validLogical(logical)) return { ok: false, code: 'invalid_name' }; // 予約名・空・非文字列は確保しない（I-L03）
    const s = t.objectStore('names'); const cur = await rq(s.get(logical));
    if (cur && cur.physical === null) return { ok: false, code: 'name_retired' };
    if (cur?.physical) { if (cur.kind === 'plain' && cur.physical === logical) await rq(s.put({ ...cur, opens: (cur.opens ?? 1) + 1 })); return { ok: true, physical: cur.physical, existing: true }; } // 通常 DB の open 数を数える（途中の失敗が他の open の確保を取り下げないため）
    await rq(s.put({ logical, physical: logical, token: null, kind: 'plain', opens: 1, claimedAt: Date.now() })); return { ok: true, physical: logical, existing: false };
  });
}
/** 確保しただけで DB を作らなかった対応を、退役の印も garbage も残さず取り下げる（確保した本人が、自分の確保だけを取り下げる）。 */
export const unclaim = (logical, physical) => tx(['names'], 'readwrite', async (t) => { const s = t.objectStore('names'); const cur = await rq(s.get(logical)); if (cur?.physical === physical) { await rq(s.delete(logical)); return true; } return false; });
/** 物理名がカタログに確保されている（現在の対応）か。低水準の open はこの確保を必須とする（HR-08）。 */
export const isReserved = (physical) => tx(['names'], 'readonly', async (t) => (await rq(t.objectStore('names').getAll())).some((e) => e.physical === physical));
/** 物理名が回収待ち（garbage）か。低水準の削除はこの記録を必須とする（HR-08: 生きている DB を消せない）。 */
export const isGarbage = (physical) => tx(['garbage'], 'readonly', async (t) => !!(await rq(t.objectStore('garbage').get(physical))));
export const settle = (physical) => tx(['garbage'], 'readwrite', (t) => rq(t.objectStore('garbage').delete(physical)));
export const garbage = () => tx(['garbage'], 'readonly', (t) => rq(t.objectStore('garbage').getAll()));
/** 論理名が退役済み（かつて隔離領域があり、回収で対応が外れた）か。 */
export const isRetired = async (logical) => { const e = await entryOf(logical); return !!e && e.physical === null; };
/** 通常 DB の open が「DB を作らずに」失敗したとき、自分が数えた open 数だけを取り下げる。他の open が同じ確保を使っている間（opens が残る間）は確保を外さない。
 *  成功した open は取り下げない（その確保は DB の存在と対応する）。全員が失敗して 0 になったときだけ、退役の印も garbage も残さず確保を削除する。 */
export const abandonPlain = (logical) => tx(['names'], 'readwrite', async (t) => {
  const s = t.objectStore('names'); const cur = await rq(s.get(logical)); if (!cur || cur.kind !== 'plain' || cur.physical !== logical) return false;
  const opens = (cur.opens ?? 1) - 1; if (opens > 0) { await rq(s.put({ ...cur, opens })); return false; } await rq(s.delete(logical)); return true;
});
