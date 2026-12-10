// Q5: new-id 256/257 byte boundary for putEntity (4 kinds), opId, sessionId; ascii and multibyte
import { withPage, HELP } from './lib.mjs';
const out = await withPage(async (p) => { await p.evaluate(HELP); return p.evaluate(async () => {
  const { RAW, backup } = window.proto; const o = {}; const be = (s) => new TextEncoder().encode(s).length;
  const mk = (bytes, uni, pre = '') => { const room = bytes - be(pre); return pre + (uni ? 'あ'.repeat(Math.floor(room / 3)) + 'x'.repeat(room % 3) : 'x'.repeat(room)); };
  const repo = await window.__mk(window.__u());
  for (const uni of [false, true]) for (const n of [255, 256, 257]) {
    const id = mk(n, uni); const r = {};
    r.project = (await repo.putEntity('projects', { id, name: 'x' })).code ?? 'ok'; await repo.load();
    r.agent = (await repo.putEntity('agents', { id: 'A' + id.slice(1), name: 'x' })).code ?? 'ok'; await repo.load();
    r.task = (await repo.putEntity('tasks', { id: 'T' + id.slice(1), projectId: 'p1', title: 't' })).code ?? 'ok'; await repo.load();
    const pre = await repo.newOpId(''); const op = mk(n, uni, pre);
    const d = await RAW.createDoc.call(repo, { projectId: 'p1', taskId: 't1', docType: 'instruction', title: 't', body: 'b', opId: op }).catch((e) => ({ ok: false, code: 'THROW:' + e.code })); r.opId = d.ok ? 'ok' : d.code;
    const sp = await repo.newSessionId(''); const sid = mk(n, uni, sp); const dr = await RAW.saveDraft.call(repo, { sessionId: sid, title: 't', body: 'b' }); r.sessionId = dr.ok ? 'ok' : dr.code; r.endDraft = (await RAW.endDraft.call(repo, mk(n, uni, sp))).code ?? 'ok';
    o[(uni ? 'mb' : 'ascii') + n] = r; await repo.load(); }
  const ex = await backup.exportBackup(repo.db); const v = await backup.validateBackup(ex.text); o.finalValidate = [v.ok, v.code];
  return o; }); });
console.log(JSON.stringify(out));
