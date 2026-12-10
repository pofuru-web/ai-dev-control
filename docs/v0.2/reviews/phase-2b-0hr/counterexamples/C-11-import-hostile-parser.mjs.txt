// Q3/Q4: importV01 with injected hostile legacy-parser outputs + earlier-review counterexamples + input mutation during async
import { withPage, HELP } from './lib.mjs';
const out = await withPage(async (p) => { await p.evaluate(HELP); return p.evaluate(async () => {
  const { migrate, backup, store } = window.proto; const o = {}; const TXT = JSON.stringify({ app: 'ai-dev-control', exportedAt: 'x', data: { schemaVersion: 2 } });
  const base = () => ({ projects: [{ id: 'p' }], agents: [{ id: 'a' }], tasks: [{ id: 't', projectId: 'p', title: 't' }], workSessions: [] });
  const cases = {
    ok: (d) => d,
    taskNoProject: (d) => { d.tasks[0].projectId = 'nope'; return d; },
    assigneeMissing: (d) => { d.tasks[0].assigneeAgentId = 'ghost'; return d; },
    wsBadRefs: (d) => { d.workSessions = [{ id: 'w', projectId: 'p', agentId: 'ghost' }]; return d; },
    wsTaskMismatch: (d) => { d.projects.push({ id: 'p2' }); d.workSessions = [{ id: 'w', projectId: 'p2', agentId: 'a', taskId: 't' }]; return d; },
    numericId: (d) => { d.projects = [{ id: 5 }]; d.tasks = []; return d; },
    numericWsId: (d) => { d.workSessions = [{ id: 7, projectId: 'p', agentId: 'a' }]; return d; },
    emptyId: (d) => { d.agents = [{ id: '' }]; return d; },
    dupIds: (d) => { d.projects.push({ id: 'p', name: 'second' }); return d; },
    dupTask: (d) => { d.projects.push({ id: 'p2' }); d.tasks = [{ id: 't', projectId: 'p', title: 'a' }, { id: 't', projectId: 'p2', title: 'b' }]; d.workSessions = [{ id: 'w', projectId: 'p', agentId: 'a', taskId: 't' }]; return d; },
    nullEntity: (d) => { d.agents = [null]; return d; },
    arrEntity: (d) => { d.agents = [[]]; return d; },
    holes: (d) => { d.agents = [{ id: 'a' }, , { id: 'b' }]; return d; },
    extraKind: (d) => { d.templates = [{ id: 'T' }]; d.documents = [{ id: 'd' }]; return d; },
    nan: (d) => { d.projects[0].n = NaN; return d; },
    negz: (d) => { d.projects[0].n = -0; return d; },
    undef: (d) => { d.projects[0].n = undefined; return d; },
    loneSur: (d) => { d.projects[0].n = '\ud800'; return d; },
    date: (d) => { d.projects[0].n = new Date(); return d; },
    inheritedProps: (d) => { d.projects[0] = Object.create({ id: 'inherited' }); return d; },
    accessor: (d) => { Object.defineProperty(d.projects[0], 'g', { enumerable: true, get() { return 1; } }); return d; },
    hugeRow: (d) => { d.projects[0].big = 'x'.repeat(8 * 1024 * 1024); return d; },
    longLegacy: (d) => { d.projects[0].id = 'L'.repeat(3000); d.tasks[0].projectId = d.projects[0].id; return d; },
    notArrays: (d) => { d.agents = {}; return d; },
    proxy: (d) => { d.agents = new Proxy([{ id: 'a' }], {}); return d; },
  };
  for (const [k, f] of Object.entries(cases)) { const repo = await window.__mk(window.__u(), false); let d = base(); try { d = f(d); } catch {} const leg = { parseBackup: () => ({ ok: true, data: d }) };
    try { const r = await migrate.importV01(repo, TXT, { legacy: leg }); const st = r.ok ? r.value?.status : r.code + (r.detail ? ':' + JSON.stringify(r.detail).slice(0, 70) : ''); const rows = {}; for (const s of ['projects', 'agents', 'tasks', 'workSessions', 'templates', 'documents']) rows[s] = (await store.run(repo.db, [s], async (tx) => store.req(tx.objectStore(s).getAll()), { mode: 'readonly' })).value.length; let own = null; if (r.ok && r.value?.status === 'imported') { const ex = await backup.exportBackup(repo.db); const v = ex.ok ? await backup.validateBackup(ex.text) : { ok: false, code: 'export:' + ex.code }; own = v.ok ? 'own-ok' : 'OWN-REJECTED:' + v.code; } o[k] = [st, JSON.stringify(rows), own]; } catch (e) { o[k] = 'THROW ' + e.name + ':' + e.message.slice(0, 60); } }
  // mutation: parser keeps reference and mutates on a microtask after returning
  { const repo = await window.__mk(window.__u(), false); const d = base(); const leg = { parseBackup: () => { queueMicrotask(() => { d.tasks[0].projectId = 'nope'; d.projects[0].id = 'changed'; }); Promise.resolve().then(() => Promise.resolve()).then(() => { d.tasks.push({ id: 'late', projectId: 'zzz' }); }); return { ok: true, data: d }; } };
    const r = await migrate.importV01(repo, TXT, { legacy: leg }); const tasks = (await store.run(repo.db, ['tasks', 'projects'], async (tx) => ({ t: await store.req(tx.objectStore('tasks').getAll()), p: await store.req(tx.objectStore('projects').getAll()) }), { mode: 'readonly' })).value; o.mutationDuringAwait = [r.ok ? r.value?.status : r.code, JSON.stringify(tasks)]; }
  return o; }); });
console.log(JSON.stringify(out, null, 1));
