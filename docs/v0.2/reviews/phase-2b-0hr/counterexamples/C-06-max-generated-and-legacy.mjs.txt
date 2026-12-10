// Q1/Q5: max app-generated ids (256-byte opIds, multibyte) and legacy long project/task/agent ids (300/600/5000 bytes) through the full lifecycle; export -> validate -> restore
import { withPage, HELP } from './lib.mjs';
const out = await withPage(async (p) => { await p.evaluate(HELP); return p.evaluate(async () => {
  const { backup, store } = window.proto; const o = {}; const be = (s) => new TextEncoder().encode(s).length;
  const mkOp = async (repo, bytes, uni) => { const pre = (await repo.newOpId('')); const room = bytes - be(pre); const s = uni ? 'あ'.repeat(Math.floor(room / 3)) + 'x'.repeat(room % 3) : 'x'.repeat(room); return pre + s; };
  const mkSess = async (repo, bytes, uni) => { const pre = (await repo.newSessionId('')); const room = bytes - be(pre); return pre + (uni ? 'あ'.repeat(Math.floor(room / 3)) + 'x'.repeat(room % 3) : 'x'.repeat(room)); };
  for (const [label, idLen] of [['legacy300', 300], ['legacy600', 600], ['legacy5000', 5000], ['legacy200k', 200000]]) {
    const repo = await window.__mk(window.__u(), false); const L = 'P' + 'ж'.repeat(Math.floor((idLen - 1) / 2)) + 'x'.repeat((idLen - 1) % 2); const T = 'T' + L.slice(1); const A = 'A' + L.slice(1);
    const res = {}; const w = [];
    const data = { projects: [{ id: L, name: 'p' }], agents: [{ id: A, name: 'a' }], tasks: [{ id: T, projectId: L, title: 't', assigneeAgentId: A }], workSessions: [{ id: 'W' + L.slice(1), projectId: L, taskId: T, agentId: A }] };
    const imp = await window.proto.migrate.importV01(repo, JSON.stringify({ app: 'ai-dev-control', exportedAt: 'x', data: { schemaVersion: 2, ...data } }), { legacy: { parseBackup: () => ({ ok: true, data }) } }); w.push(['import', imp.ok ? imp.value?.status : imp.code]); await repo.load();
    const op = await mkOp(repo, 256, true); const d = await repo.createDoc({ projectId: L, taskId: T, docType: 'instruction', title: 't', body: 'b', authorAgentId: A, opId: op }); w.push(['doc', d.ok ? 'ok' : d.code]);
    if (d.ok) { const links = []; const op2 = await mkOp(repo, 256, false); const op2b = op2.slice(0, -1) + 'y'; const d2 = await repo.createDoc({ projectId: L, taskId: T, docType: 'report', title: 't', body: 'b', opId: op2b, links: [{ kind: 'related', targetDocId: d.value.docId, targetRevNo: 1 }] }); w.push(['doc2links', d2.ok ? 'ok' : d2.code]);
      const ap = await repo.approve({ docId: d.value.docId, revNo: 1, opId: (await mkOp(repo, 256, true)).slice(0, -3) + 'zzz' }); w.push(['approve', ap.ok ? 'ok' : ap.code]);
      const rv = await repo.reviseDoc({ docId: d.value.docId, expectedLatestRevNo: 1, title: 't2', body: 'b2', links: [{ kind: 'related', targetDocId: d.value.docId, targetRevNo: 1 }], opId: (await mkOp(repo, 256, false)).slice(0, -2) + 'qq' }); w.push(['revise', rv.ok ? 'ok' : rv.code]);
      const sid = await mkSess(repo, 256, true); w.push(['draft', (await repo.saveDraft({ sessionId: sid, docId: d.value.docId, baseRevNo: 1, title: 'x', body: 'y' })).code ?? 'ok']);
      w.push(['draftEnd', (await repo.endDraft(sid)).code ?? 'ok']); }
    let ex = await backup.exportBackup(repo.db); res.export1 = ex.ok ? 'ok' : ex.code;
    if (ex.ok) { const v = await backup.validateBackup(ex.text); res.validate1 = v.ok ? 'ok' : v.code + JSON.stringify(v.detail).slice(0, 100); const fresh = await window.__mk(window.__u(), false); const rr = await window.__restore(fresh, ex.text); res.restoreInPlace = rr.ok ? 'ok' : rr.code; const ex2 = await backup.exportBackup(fresh.db); res.reexport = ex2.ok ? 'ok' : ex2.code; if (ex2.ok) { const v2 = await backup.validateBackup(ex2.text); res.revalidate = v2.ok ? 'ok' : v2.code; }
      const nm = window.__u(); const rf = await backup.restoreIntoFresh(nm, ex.text); res.restoreFresh = rf.ok ? 'ok' : rf.code;
      // edit / reference / delete legacy
      const e1 = await repo.putEntity('projects', { id: L, name: 'p2' }); res.editLegacy = e1.ok ? 'ok' : e1.code; res.newLong = (await repo.putEntity('projects', { id: L + 'z', name: 'n' })).code;
      // delete doc then entities
      if (w.find((x) => x[0] === 'doc')[1] === 'ok') { const docs = await new Promise((r) => { const q = repo.db.transaction('documents').objectStore('documents').getAll(); q.onsuccess = () => r(q.result); }); for (const dd of docs) { const c = await window.proto.h.conf(repo); await repo.load(); const del = await repo.deleteDocFull(dd.id, { confirmed: await window.proto.h.conf(repo), force: true }); res['del_' + dd.type] = del.ok ? 'ok' : del.code; } }
      const dl = []; for (const [k, id] of [['workSessions', 'W' + L.slice(1)], ['tasks', T], ['agents', A], ['projects', L]]) { await repo.load(); const r = await repo.deleteEntity(k, id); dl.push(k + ':' + (r.ok ? 'ok' : r.code)); } res.deletes = dl;
      const ex3 = await backup.exportBackup(repo.db); res.export3 = ex3.ok ? 'ok' : ex3.code; if (ex3.ok) { const v3 = await backup.validateBackup(ex3.text); res.validate3 = v3.ok ? 'ok' : v3.code + JSON.stringify(v3.detail).slice(0, 100); } }
    res.writes = w.map((x) => x.join('=')).join(' '); o[label] = res;
  }
  return o; }); });
console.log(JSON.stringify(out, null, 1));
