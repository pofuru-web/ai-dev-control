// Q2: file with canonical total in (T-event, T] validates & is exportable but in-place restore always fails capacity_exceeded (restore adds an evrestore event, checked against T, not writeLimit)
import { withPage, HELP } from './lib.mjs';
const out = await withPage(async (p) => { await p.evaluate(HELP); return p.evaluate(async () => {
  const { backup, store } = window.proto; const o = {};
  const repo = await window.__mk(window.__u()); const total0 = await store.run(repo.db, store.PORTABLE_STORES, async (tx) => store.portableBytes(tx), { mode: 'readonly' }); o.total0 = total0.value;
  // set T so that current state is exactly T (export allowed: total<=T)
  o.setLimit = store.testOnly.setTotalLimit(total0.value);
  const ex = await backup.exportBackup(repo.db); o.exportAtT = ex.ok ? 'ok' : ex.code;
  const v = await backup.validateBackup(ex.text); o.validateAtT = v.ok ? 'ok' : v.code;
  // same-DB in-place restore of its own export
  const r = await window.__restore(repo, ex.text); o.inPlaceOwnExport = [r.ok, r.code];
  const empty = await window.__mk(window.__u(), false); const r2 = await window.__restore(empty, ex.text); o.inPlaceIntoEmpty = [r2.ok, r2.code];
  const rf = await backup.restoreIntoFresh(window.__u(), ex.text); o.restoreIntoFresh = [rf.ok, rf.code];
  // T+1000 : headroom
  store.testOnly.setTotalLimit(null);
  return o; }); });
console.log(JSON.stringify(out, null, 1));
