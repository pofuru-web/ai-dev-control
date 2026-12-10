import { withPage, HELP } from './lib.mjs';
const out = await withPage(async (p) => { await p.evaluate(HELP); return p.evaluate(async () => {
  const { backup } = window.proto; const o = {};
  for (const depth of [1600, 1700, 1800, 1900, 1950, 1990]) {
    const repo = await window.__mk(window.__u(), false); let v = 1; for (let i = 0; i < depth; i++) v = [v];
    const res = {}; let r;
    try { r = await repo.putEntity('projects', { id: 'deep', name: 'x', v }); res.put = JSON.stringify([r.ok, r.code, r.error && String(r.error)]); } catch (e) { res.put = 'THROW:' + e.name + ':' + e.message.slice(0, 80); }
    try { const st = await window.proto.store.run(repo.db, ['projects'], async (tx) => window.proto.store.req(tx.objectStore('projects').getAll()), { mode: 'readonly' }); res.rows = st.ok ? st.value.length : st.code; } catch (e) { res.rows = 'THROW'; }
    if (res.rows === 1) { try { const ex = await backup.exportBackup(repo.db); res.export = ex.ok ? 'ok' : ex.code; if (ex.ok) { const val = await backup.validateBackup(ex.text); res.validate = val.ok ? 'ok' : val.code + ':' + String(val.detail).slice(0, 60); } } catch (e) { res.export = 'THROW:' + e.name + ':' + e.message.slice(0, 60); } }
    o[depth] = res;
  }
  return o; }); });
console.log(JSON.stringify(out, null, 1));
