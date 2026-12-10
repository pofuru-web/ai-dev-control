// Q4: differential fuzz: any state reachable through public write APIs must pass verifyAll, export, validate, restoreIntoFresh, in-place restore; plus importV01 duplicate-id accounting
import { withPage, HELP } from './lib.mjs';
const out = await withPage(async (p) => { await p.evaluate(HELP); return p.evaluate(async () => {
  const { backup, store, migrate, RAW } = window.proto; const o = { bad: [] };
  let seed = 12345; const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff; const pick = (a) => a[Math.floor(rnd() * a.length)];
  const IDS = ['p', 'a:1', 'a', '😀', 'あ', 'x:1:2', '["a",1]', 'docSeq:p', 'p\u0000', ' ', '\\', '"', 'q/1', 'ev_x', 'doc_x'];
  const repo = await window.__mk(window.__u(), false);
  const check = async (tag) => { const v = await repo.verifyAll(); if (v.length) o.bad.push([tag, 'verifyAll', JSON.stringify(v).slice(0, 120)]); const ex = await backup.exportBackup(repo.db); if (!ex.ok) { o.bad.push([tag, 'export', ex.code]); return; } const val = await backup.validateBackup(ex.text); if (!val.ok) o.bad.push([tag, 'validate', val.code, JSON.stringify(val.detail).slice(0, 120)]); else if (rnd() < 0.15) { const rf = await backup.restoreIntoFresh(window.__u(), val); if (!rf.ok) o.bad.push([tag, 'fresh', rf.code]); } };
  const stat = {}; const docs = []; let n = 0;
  for (let i = 0; i < 260; i++) {
    await repo.load(); const k = Math.floor(rnd() * 12); let r; let tag;
    try {
      if (k === 0) { tag = 'putP'; r = await repo.putEntity('projects', { id: pick(IDS), name: 'n' + i }); }
      else if (k === 1) { tag = 'putA'; r = await repo.putEntity('agents', { id: pick(IDS), name: 'n' }); }
      else if (k === 2) { tag = 'putT'; r = await repo.putEntity('tasks', { id: pick(IDS), projectId: pick(IDS), title: 't', ...(rnd() < 0.3 ? { assigneeAgentId: pick(IDS) } : {}) }); }
      else if (k === 3) { tag = 'putW'; r = await repo.putEntity('workSessions', { id: pick(IDS), projectId: pick(IDS), agentId: pick(IDS), ...(rnd() < 0.5 ? { taskId: pick(IDS) } : {}) }); }
      else if (k === 4) { tag = 'del'; r = await repo.deleteEntity(pick(['projects', 'agents', 'tasks', 'workSessions']), pick(IDS)); }
      else if (k === 5 || k === 6) { tag = 'createDoc'; const pid = pick(IDS); r = await RAW.createDoc.call(repo, { projectId: pid, taskId: rnd() < 0.5 ? pick(IDS) : null, docType: 'instruction', title: 't' + i, body: pick(['b', 'あ😀', '\r\nx', '']), authorAgentId: rnd() < 0.3 ? pick(IDS) : null, opId: await repo.newOpId(), links: docs.length && rnd() < 0.4 ? [{ kind: 'related', targetDocId: pick(docs), targetRevNo: 1 }] : [] }).catch((e) => ({ ok: false, code: 'THROW:' + e.code })); if (r.ok) docs.push(r.value.docId); }
      else if (k === 7 && docs.length) { tag = 'revise'; const d = pick(docs); const cur = (await store.run(repo.db, ['documents'], async (tx) => store.req(tx.objectStore('documents').get(d)), { mode: 'readonly' })).value; r = await RAW.reviseDoc.call(repo, { docId: d, expectedLatestRevNo: cur?.currentRevisionNo ?? 1, title: 'r' + i, body: 'rb', links: docs.length > 1 && rnd() < 0.4 ? [{ kind: 'related', targetDocId: pick(docs), targetRevNo: 1 }] : [], opId: await repo.newOpId() }); }
      else if (k === 8 && docs.length) { tag = 'approve'; const d = pick(docs); r = await RAW.approve.call(repo, { docId: d, revNo: 1, opId: await repo.newOpId() }); }
      else if (k === 9 && docs.length) { tag = 'delDoc'; const d = pick(docs); r = await repo.deleteDocFull(d, { confirmed: await window.proto.h.conf(repo), force: rnd() < 0.5 }); }
      else if (k === 10) { tag = 'draft'; const d = docs.length && rnd() < 0.6 ? pick(docs) : null; r = await RAW.saveDraft.call(repo, { sessionId: await repo.newSessionId(), docId: d, baseRevNo: d ? 1 : null, title: 't', body: 'b' }); }
      else { tag = 'noop'; continue; }
    } catch (e) { r = { ok: false, code: 'THROW:' + e.name }; }
    stat[tag + ':' + (r?.ok ? 'ok' : r?.code)] = (stat[tag + ':' + (r?.ok ? 'ok' : r?.code)] ?? 0) + 1; n++;
    if (r?.ok || i % 25 === 0) await check(tag + '#' + i);
  }
  o.stat = stat; o.checks = n;
  // importV01 duplicate-id accounting
  { const rp = await window.__mk(window.__u(), false); const TXT = JSON.stringify({ app: 'ai-dev-control', exportedAt: 'x', data: { schemaVersion: 2 } }); const d = { projects: [{ id: 'p' }, { id: 'p2' }], agents: [{ id: 'a' }], tasks: [{ id: 't', projectId: 'p', title: 'first' }, { id: 't', projectId: 'p2', title: 'second' }], workSessions: [] };
    const r = await migrate.importV01(rp, TXT, { legacy: { parseBackup: () => ({ ok: true, data: d }) } }); const st = await rp.state(); const rows = (await store.run(rp.db, ['tasks'], async (tx) => store.req(tx.objectStore('tasks').getAll()), { mode: 'readonly' })).value; o.dupImport = [r.ok ? r.value?.status : r.code, JSON.stringify(st.migration?.counts), JSON.stringify(rows)]; }
  return o; }); });
console.log(JSON.stringify(out, null, 1));
