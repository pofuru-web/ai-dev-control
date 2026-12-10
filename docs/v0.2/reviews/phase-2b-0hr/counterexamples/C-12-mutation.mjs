// Q3: input mutation immediately after calling each public API (before first await resolves): stored data must equal the input at call time
import { withPage, HELP } from './lib.mjs';
const out = await withPage(async (p) => { await p.evaluate(HELP); return p.evaluate(async () => {
  const { backup, store, RAW, migrate } = window.proto; const o = {}; const rd = async (repo, s) => (await store.run(repo.db, [s], async (tx) => store.req(tx.objectStore(s).getAll()), { mode: 'readonly' })).value;
  const repo = await window.__mk(window.__u()); const sf = async (kind) => (await repo.newOpId());
  // putEntity
  { const e = { id: 'pm', name: 'orig', nested: { a: [1] } }; const pr = repo.putEntity('projects', e); e.name = 'MUT'; e.nested.a.push(2); e.id = 'zzz'; const r = await pr; const rows = await rd(repo, 'projects'); o.putEntity = [r.ok, JSON.stringify(rows.find((x) => x.id === 'pm') ?? null), rows.some((x) => x.id === 'zzz')]; }
  await repo.load();
  // createDoc (RAW; the page wraps others with a snap)
  { const a = { projectId: 'p1', taskId: 't1', docType: 'instruction', title: 'orig', body: 'orig', links: [], opId: await sf() }; const pr = RAW.createDoc.call(repo, a); a.title = 'MUT'; a.body = 'MUT'; a.opId = 'x'; a.links.push({ kind: 'related', targetDocId: 'q', targetRevNo: 1 }); const r = await pr.catch((e) => ({ ok: false, code: 'THROW:' + e.code })); const revs = await rd(repo, 'revisions'); o.createDoc = [r.ok, r.code, JSON.stringify(revs.map((x) => [x.title, x.body]))]; var docId = r.value?.docId; }
  // reviseDoc
  { const a = { docId, expectedLatestRevNo: 1, title: 'orig2', body: 'orig2', links: [], opId: await sf() }; const pr = RAW.reviseDoc.call(repo, a); a.title = 'MUT'; a.body = 'MUT'; a.expectedLatestRevNo = 99; const r = await pr; const revs = (await rd(repo, 'revisions')).sort((a, b) => a.revNo - b.revNo); o.reviseDoc = [r.ok, r.code, JSON.stringify(revs.map((x) => [x.revNo, x.title]))]; }
  // approve
  { const a = { docId, revNo: 2, opId: await sf() }; const pr = RAW.approve.call(repo, a); a.revNo = 1; a.docId = 'zz'; const r = await pr; const aps = await rd(repo, 'approvals'); o.approve = [r.ok, r.code, JSON.stringify(aps.map((x) => [x.docId, x.revNo]))]; }
  // saveDraft
  { const a = { sessionId: await repo.newSessionId(), docId, baseRevNo: 2, title: 'orig', body: 'orig' }; const pr = RAW.saveDraft.call(repo, a); a.title = 'MUT'; a.baseRevNo = 1; a.docId = null; const r = await pr; const ds = await rd(repo, 'drafts'); o.saveDraft = [r.ok, r.code, JSON.stringify(ds.map((x) => [x.docId, x.baseRevNo, x.title]))]; }
  // deleteDocFull confirmed object
  { const d2 = await RAW.createDoc.call(repo, { projectId: 'p1', taskId: 't1', docType: 'instruction', title: 'del', body: 'x', opId: await sf() }); await repo.load(); const c = await window.proto.h.conf(repo); const pr = repo.deleteDocFull(d2.value.docId, { confirmed: c }); c.changeSeq = -5; c.epoch = 99; const r = await pr; o.deleteDocFull = [r.ok, r.code]; }
  // applyRestore with confirmed + Uint8Array mutated after call
  { await repo.load(); const ex = await backup.exportBackup(repo.db); const bytes = new TextEncoder().encode(ex.text); const L = await backup.acquireRestoreLease(repo, 'x', { ttlMs: 60000 }); const conf = await window.proto.h.conf(repo); const pr = backup.applyRestore(repo, bytes, { token: L.value.token, confirmed: conf }); bytes.fill(0x41); conf.epoch = 999; const r = await pr; if (!r.ok) await backup.releaseRestoreLease(repo, L.value.token); o.applyRestoreBytes = [r.ok, r.code]; }
  { const ex = await backup.exportBackup(repo.db); const bytes = new TextEncoder().encode(ex.text); const pr = backup.restoreIntoFresh(window.__u(), bytes); bytes.fill(0x41); const r = await pr; o.restoreIntoFreshBytes = [r.ok, r.code]; }
  { const ex = await backup.exportBackup(repo.db); const bytes = new TextEncoder().encode(ex.text); const pr = backup.validateBackupBytes(bytes); bytes.fill(0x41); const r = await pr; o.validateBackupBytes = [r.ok, r.code]; }
  // sealed result mutation after validate
  { const ex = await backup.exportBackup(repo.db); const v = await backup.validateBackup(ex.text); o.sealedFrozen = [Object.isFrozen(v), Object.isFrozen(v.data.projects[0]), (() => { try { 'use strict'; v.data.projects[0].id = 'm'; return 'mutated'; } catch { return 'throws'; } })()]; const forged = { ...v, data: { ...v.data } }; const repo2 = await window.__mk(window.__u(), false); const rr = await window.__restore(repo2, forged); o.forgedSealRejected = [rr.ok, rr.code]; }
  return o; }); });
console.log(JSON.stringify(out, null, 1));
