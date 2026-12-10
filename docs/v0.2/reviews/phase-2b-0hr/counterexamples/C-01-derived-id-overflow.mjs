// Q1: restored docId in [509..512] bytes passes validate (<=512) but app-generated derived ids (links, evdel/) exceed 512 -> own export rejected by own validateBackup
import { withPage, HELP } from './lib.mjs';
const out = await withPage(async (p) => {
  await p.evaluate(HELP);
  return p.evaluate(async () => {
    const { store, backup, canon } = window.proto; const o = {};
    // build a source backup with one doc and rename it to a docId of a given byte length
    const mkText = async (idLen, uni = false) => {
      const nm = window.__u(); const repo = await window.__mk(nm); const op = await repo.newOpId();
      const r = await repo.createDoc({ projectId: 'p1', taskId: 't1', docType: 'instruction', title: 'T', body: 'B', opId: op }); const oldId = r.value.docId;
      const text = (await backup.exportBackup(repo.db)).text; repo.db.close();
      const newId = 'doc_' + (uni ? 'あ'.repeat((idLen - 4) / 3 | 0) + 'x'.repeat((idLen - 4) % 3) : 'x'.repeat(idLen - 4));
      const lines = text.split('\n'); lines.pop(); const hdr = JSON.parse(lines[0]); const recs = lines.slice(1, -1).map((l) => JSON.parse(l));
      for (const r of recs) { const v = r.value;
        if (r.store === 'documents' && v.id === oldId) v.id = newId;
        if (r.store === 'revisions' && v.docId === oldId) { v.docId = newId; const { contentHash, hashVersion, createdSeq, opId, ...f } = v; v.contentHash = await canon.hashRevision({ ...f, links: [] }); }
        if (r.store === 'events') v.entityId = v.entityId === oldId ? newId : v.entityId;
        if (r.store === 'opResults' && v.result?.docId === oldId) { v.result.docId = newId; v.result.contentHash = recs.find((x) => x.store === 'revisions').value.contentHash; } }
      const counts = {}; for (const s of hdr.stores) counts[s] = 0; for (const r of recs) counts[r.store]++; hdr.counts = counts;
      const body = JSON.stringify(hdr) + '\n' + recs.map((r) => JSON.stringify(r) + '\n').join(''); return { newId, text: body + JSON.stringify({ type: 'footer', complete: true, counts, sha256: await canon.sha256Hex(body) }) + '\n' };
    };
    for (const len of [511, 512, 513]) { const { newId, text } = await mkText(len); const v = await backup.validateBackup(text); o['validate_' + len] = [new TextEncoder().encode(newId).length, v.ok, v.code, JSON.stringify(v.detail ?? '').slice(0, 80)]; }
    // multibyte 512
    { const { newId, text } = await mkText(512, true); const v = await backup.validateBackup(text); o.validate_512_multibyte = [new TextEncoder().encode(newId).length, v.ok, v.code]; }
    for (const len of [506, 507, 508, 509, 510, 512]) {
      const { newId, text } = await mkText(len); const res = {};
      { const repo = await window.__mk(window.__u(), false); await window.__restore(repo, text); await repo.load(); const op2 = await repo.newOpId(); const d2 = await repo.createDoc({ projectId: 'p1', taskId: 't1', docType: 'instruction', title: 'T2', body: 'B', opId: op2 }); const rv = await repo.reviseDoc({ docId: newId, expectedLatestRevNo: 1, title: 'T', body: 'B2', links: [{ kind: 'related', targetDocId: d2.value.docId, targetRevNo: 1 }], opId: await repo.newOpId() }); const ex = await backup.exportBackup(repo.db); const v = await backup.validateBackup(ex.text); res.reviseWithLink = [rv.ok, 'ownValidate=' + (v.ok ? 'ok' : v.code)]; }
      { const repo = await window.__mk(window.__u(), false); await window.__restore(repo, text); await repo.load(); const del = await repo.deleteDocFull(newId, { confirmed: await window.proto.h.conf(repo) }); const ex = await backup.exportBackup(repo.db); const v = await backup.validateBackup(ex.text); res.delete = [del.ok, 'ownValidate=' + (v.ok ? 'ok' : v.code)]; }
      o['docId' + len] = res; }
    return o;
  });
});
console.log(JSON.stringify(out, null, 1));
