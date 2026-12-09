// 論理的な保存領域名と物理 IndexedDB 名の対応表（DR-H01）。
// 目的: 古い deleteDatabase 要求が blocked のまま残り、あとから同じ物理名の後継 DB を消す事故を構造的に防ぐ。
//  - 隔離領域の物理名は作成のたびに一意（`<論理名>~<UUID>`）で、再利用しない。保留中の旧削除要求は旧物理名にしか届かない。
//  - 論理名 → 現在の物理名の対応は、このカタログ DB の単一トランザクションで原子的に取得・解放する（複数 DB にまたがる原子性は仮定しない）。
//  - 回収は「対応を外す（旧世代を論理的に切り離す）→ 物理削除」の順。物理削除が保留でも、論理名は後継が即座に使える。
//  - 物理削除が済んでいない旧物理名は garbage に残し、sweep で再試行する。blocked を削除成功と扱わない。
const CAT = 'adc-catalog';
let conn = null;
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
    await rq(t.objectStore('garbage').put({ physical, logical, since: Date.now() }));
    return { released: cur?.physical === physical };
  });
}
export const settle = (physical) => tx(['garbage'], 'readwrite', (t) => rq(t.objectStore('garbage').delete(physical)));
export const garbage = () => tx(['garbage'], 'readonly', (t) => rq(t.objectStore('garbage').getAll()));
/** 論理名が退役済み（かつて隔離領域があり、回収で対応が外れた）か。 */
export const isRetired = async (logical) => { const e = await entryOf(logical); return !!e && e.physical === null; };
