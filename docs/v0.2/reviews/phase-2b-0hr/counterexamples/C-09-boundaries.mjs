// Q2: exact 8MiB row / exact N (15.75MiB) / exact T (16MiB) boundaries; escape-heavy + multibyte rows; export->validate->restore round trip
import { withPage, HELP } from './lib.mjs';
const out = await withPage(async (p) => { await p.evaluate(HELP); return p.evaluate(async () => {
  const { backup, store } = window.proto; const o = {}; const M = 1024 * 1024; const lb = (id, name) => store.recordLineBytes('projects', { id, name });
  const fit = (id, target, ch) => { const base = lb(id, ''); const need = target - base; const unit = new TextEncoder().encode(JSON.stringify(ch)).length - 2; if (need % unit) return null; return ch.repeat(need / unit); };
  const tot = async (repo) => (await store.run(repo.db, store.PORTABLE_STORES, async (tx) => store.portableBytes(tx), { mode: 'readonly' })).value;
  const roundtrip = async (repo, tag) => { const ex = await backup.exportBackup(repo.db); const r = { export: ex.ok ? 'ok' : ex.code }; if (ex.ok) { const v = await backup.validateBackup(ex.text); r.validate = v.ok ? 'ok' : v.code; const e = await window.__mk(window.__u(), false); const rr = await window.__restore(e, ex.text); r.restoreInPlace = rr.ok ? 'ok' : rr.code; const rf = await backup.restoreIntoFresh(window.__u(), ex.text); r.restoreFresh = rf.ok ? 'ok' : rf.code; } o[tag] = r; };
  // 8MiB rows
  for (const [label, ch] of [['ascii', 'x'], ['jp', 'あ'], ['escape6', '\u0000'], ['emoji', '😀']]) {
    for (const d of [-1, 0, 1]) { const repo = await window.__mk(window.__u(), false); const nm = fit('r', 8 * M + d, ch); if (nm === null) { o['row8M_' + label + d] = 'unalignable'; continue; }
      const r = await repo.putEntity('projects', { id: 'r', name: nm }); o['row8M_' + label + '_' + d] = r.ok ? 'saved(line=' + lb('r', nm) + ')' : r.code; if (r.ok && d <= 0) await roundtrip(repo, 'rt8M_' + label + d); } }
  // total boundaries N (writeLimit) : two ~7.8MiB rows then adjust
  const N = store.writeLimit(), T = store.totalLimit(); o.N = N; o.T = T;
  for (const d of [-1, 0, 1]) { const repo = await window.__mk(window.__u(), false); const a = await repo.putEntity('projects', { id: 'a', name: fit('a', 8 * M, 'x') }); await repo.load(); const rest = N + d - (await tot(repo)); const id = 'b'; const nm = fit(id, rest - 1, 'x'); const r = nm === null ? 'unalign' : (await repo.putEntity('projects', { id, name: nm })); o['N' + d] = [typeof r === 'string' ? r : r.ok ? 'saved' : r.code, await tot(repo)]; if (d === 0) { await repo.load(); const t = await repo.putEntity('agents', { id: 'z', name: '' }); o.N0_next_write = t.ok ? 'saved' : t.code; await roundtrip(repo, 'rtN'); } }
  return o; }); });
console.log(JSON.stringify(out, null, 1));
