const store=P.store; const {backup}=P; const o={}; const n='en_'+Math.random().toString(36).slice(2,7);
const r=await mk(n); await seed(r);
const sid=await r.newSessionId('ed'); await r.saveDraft({sessionId:sid,title:'secret draft',body:'body'});
const pre=(await backup.exportBackup(r.db)).text;            // pre-end backup contains live draft
o.end=(await r.endDraft(sid)).ok;
o.afterEnd=await snap(r,['drafts','endedDrafts']);
o.restore=await ip(r,pre);
o.afterRestore=await snap(r,['drafts','endedDrafts']);
await r.load();
o.saveStale=(await r.saveDraft({sessionId:sid,title:'x',body:'y'})).code;
o.endZombie=(await r.endDraft(sid)).code;                    // can the zombie be ended again?
o.saveNewSameSuffix=(await r.saveDraft({sessionId:await r.newSessionId('ed'),title:'new',body:'y'})).ok;
o.verifyAll=await r.verifyAll();
// fresh restore of pre-end backup: draft row appears too
const fn='enf_'+Math.random().toString(36).slice(2,7); o.fresh=(await backup.restoreIntoFresh(fn,pre)).ok;
const d=await store.openDb(fn,{create:false}); const f=new store.Repo(d); await f.load(); o.freshDrafts=(await snap(f,['drafts'])).drafts.map(x=>x.id); o.freshEnd=(await f.endDraft(sid)).code; d.close();
return o;
