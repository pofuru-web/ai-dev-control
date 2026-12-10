// Q4: saveDraft with falsy non-null docId ('' / 0 / false) saves normally (treated as "new draft") but stores docId as given -> verifySnapshot draft_doc_missing -> own export rejected by own validate
import { withPage, HELP } from './lib.mjs';
const out = await withPage(async (p) => { await p.evaluate(HELP); return p.evaluate(async () => {
  const { backup, RAW, store } = window.proto; const o = {};
  for (const [label, docId] of [['empty', ''], ['zero', 0], ['false', false], ['null', null], ['undef-default', undefined]]) {
    const repo = await window.__mk(window.__u()); const args = { sessionId: await repo.newSessionId(), title: 't', body: 'b' }; if (docId !== undefined) args.docId = docId;
    const r = await RAW.saveDraft.call(repo, args); const res = { save: r.ok ? 'ok' : r.code }; 
    res.verifyAll = JSON.stringify(await repo.verifyAll()); const ex = await backup.exportBackup(repo.db); res.export = ex.ok ? 'ok' : ex.code; if (ex.ok) { const v = await backup.validateBackup(ex.text); res.OWN_VALIDATE = v.ok ? 'ok' : v.code + JSON.stringify(v.detail); const rr = await window.__restore(await window.__mk(window.__u(), false), ex.text); res.OWN_RESTORE = rr.ok ? 'ok' : rr.code; }
    res.rows = JSON.stringify((await store.run(repo.db, ['drafts'], async (tx) => store.req(tx.objectStore('drafts').getAll()), { mode: 'readonly' })).value.map((d) => [d.docId, d.baseRevNo]));
    o[label] = res; }
  return o; }); });
console.log(JSON.stringify(out, null, 1));
