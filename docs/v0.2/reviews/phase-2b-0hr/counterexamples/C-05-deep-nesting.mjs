// Q2/Q3: deeply nested value: save OK but export/validate/restore break?
import { withPage, HELP } from './lib.mjs';
const out = await withPage(async (p) => { await p.evaluate(HELP); return p.evaluate(async () => {
  const { backup } = window.proto; const o = {};
  for (const depth of [500, 2000, 4000, 6000, 8000, 12000, 20000]) {
    const repo = await window.__mk(window.__u(), false); let v = 1; for (let i = 0; i < depth; i++) v = [v];
    let put; try { const r = await repo.putEntity('projects', { id: 'deep', name: 'x', v }); put = r.ok ? 'ok' : r.code; } catch (e) { put = 'THROW:' + e.name; }
    const res = { put }; if (put === 'ok') {
      try { const ex = await backup.exportBackup(repo.db); res.export = ex.ok ? 'ok' : ex.code; if (ex.ok) { const val = await backup.validateBackup(ex.text); res.validate = val.ok ? 'ok' : val.code + ':' + String(val.detail).slice(0, 60); } } catch (e) { res.export = 'THROW:' + e.name + ':' + e.message.slice(0, 60); }
      try { const s = await repo.state(); const r = await window.proto.store.run(repo.db, ['projects'], async (tx) => window.proto.store.req(tx.objectStore('projects').getAll()), { mode: 'readonly' }); res.readback = r.ok ? 'ok' : r.code; } catch (e) { res.readback = 'THROW:' + e.name; }
    }
    o[depth] = res;
  }
  return o; }); });
console.log(JSON.stringify(out));
