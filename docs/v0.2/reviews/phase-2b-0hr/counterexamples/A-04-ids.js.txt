const {store}=P; const o={}; const n='id_'+Math.random().toString(36).slice(2,7);
const r=await mk(n); await seed(r); const st=await r.state();
const low=await r.newOpId('sfx1'); const up=low.replace(st.dbId, st.dbId.toUpperCase());
const a=await r.createDoc({projectId:'p1',docType:'instruction',title:'t',body:'b',opId:low});
const b=await r.createDoc({projectId:'p1',docType:'instruction',title:'t',body:'b',opId:up});
o.lowerOp=a.ok; o.upperRetry=b.ok?b:b.code; o.opRows=(await snap(r,['opResults'])).opResults.map(x=>x.opId);
// same id different input
const c=await r.createDoc({projectId:'p1',docType:'instruction',title:'DIFF',body:'b',opId:low}); o.sameIdDiffInput=c.ok?c:c.code;
// revise with uppercase variant & different suffix is just another op; same suffix:
const rv=await r.reviseDoc({docId:a.value.docId,expectedLatestRevNo:1,title:'t2',body:'b2',opId:await r.newOpId('sfx1')}); o.reviseSameSuffix=rv.ok?'ok':rv.code;
// session ids: end lowercase, save uppercase variant
const sid=await r.newSessionId('ss'); const supper=sid.replace(st.dbId, st.dbId.toUpperCase());
o.save1=(await r.saveDraft({sessionId:sid,title:'a',body:'b'})).ok; o.end=(await r.endDraft(sid)).ok;
o.saveLowerAfterEnd=(await r.saveDraft({sessionId:sid,title:'a',body:'b'})).code;
const su=await r.saveDraft({sessionId:supper,title:'revived?',body:'b'}); o.saveUpperAfterEnd=su.ok?'ok(accepted)':su.code;
o.drafts=(await snap(r,['drafts','endedDrafts']));
// epoch numeric forms
const e2=sid.replace('s'+st.epoch+'.','s0'+st.epoch+'.'); o.leadingZero=(await r.saveDraft({sessionId:e2,title:'x',body:'y'})).code;
return o;
