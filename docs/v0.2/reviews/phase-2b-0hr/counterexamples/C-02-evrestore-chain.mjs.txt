// Q1/Q2: applyRestore's collision loop appends '+' to evrestore/<epoch>/<changeSeq> while the id exists in the backup file.
// A file whose events (each <=512 B, valid) occupy the chain makes the new restore event id 513 B -> own export fails own validate.
import { withPage, HELP } from './lib.mjs';
const out = await withPage(async (p) => { await p.evaluate(HELP); return p.evaluate(async () => {
  const { backup } = window.proto; const o = {};
  const nm = window.__u(); const repo = await window.__mk(nm, false); const st0 = await repo.state();
  const base = 'evrestore/' + (st0.epoch + 1) + '/' + 101; const events = []; let id = base; while (new TextEncoder().encode(id).length <= 512) { events.push({ id, createdSeq: 5, kind: 'restore', entityId: null }); id += '+'; }
  o.chainLen = events.length; o.lastFileId = events.at(-1).id.length;
  const text = await window.__forge({ events }, { changeSeq: 100, draftSeq: 1 });
  const v = await backup.validateBackup(text); o.fileValid = [v.ok, v.code];
  const r = await window.__restore(repo, text); o.restore = [r.ok, r.code, r.value];
  const ex = await backup.exportBackup(repo.db); o.export = ex.ok;
  if (ex.ok) { const v2 = await backup.validateBackup(ex.text); o.OWN_VALIDATE = [v2.ok, v2.code, JSON.stringify(v2.detail).slice(0, 120)]; const rr = await window.__restore(repo, ex.text); o.OWN_RESTORE = [rr.ok, rr.code]; }
  return o; }); });
console.log(JSON.stringify(out, null, 1));
