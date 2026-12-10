// Q5/Q4: very long legacy PK (MiB) as project id with task/ws referencing: validate vs actual IDB put (key size limits) in applyRestore / restoreIntoFresh / importV01
import { withPage, HELP } from './lib.mjs';
const out = await withPage(async (p) => { await p.evaluate(HELP); return p.evaluate(async () => {
  const { backup, migrate } = window.proto; const o = {};
  for (const [label, n] of [['1MiB', 1 << 20], ['2.5MiB', 2.5 * (1 << 20)], ['2.7MiB', 2.7 * (1 << 20)]]) {
    const id = 'x'.repeat(n); const data = { projects: [{ id }], tasks: [{ id: 't', projectId: id, title: 't' }], workSessions: [{ id: 'w', projectId: id, taskId: 't', agentId: 'a' }], agents: [{ id: 'a' }], counters: [{ key: 'docSeq:' + id, value: 1 }] };
    const text = await window.__forge(data); const v = await backup.validateBackup(text); const r = { validate: v.ok ? 'ok' : v.code + JSON.stringify(v.detail ?? '').slice(0, 60) };
    if (v.ok) { const e = await window.__mk(window.__u(), false); let rr; try { rr = await window.__restore(e, text); r.inPlace = rr.ok ? 'ok' : rr.code + (rr.error ? ':' + rr.error.name : ''); } catch (er) { r.inPlace = 'THROW ' + er.message; }
      try { const rf = await backup.restoreIntoFresh(window.__u(), text); r.fresh = rf.ok ? 'ok' : rf.code + ':' + rf.detail; } catch (er) { r.fresh = 'THROW ' + er.message; }
      const rep = await window.__mk(window.__u(), false); const leg = { parseBackup: () => ({ ok: true, data: { projects: data.projects, tasks: data.tasks, workSessions: data.workSessions, agents: data.agents } }) }; try { const im = await migrate.importV01(rep, JSON.stringify({ app: 'ai-dev-control', exportedAt: 'x', data: { schemaVersion: 2 } }), { legacy: leg }); r.import = im.ok ? im.value?.status : im.code + (im.error ? ':' + im.error.name : ''); } catch (er) { r.import = 'THROW ' + er.message; } }
    o[label] = r; }
  return o; }); });
console.log(JSON.stringify(out, null, 1));
