const {backup,store}=P; const o={}; const n='fg_'+Math.random().toString(36).slice(2,7);
const r=await mk(n); await seed(r); await mkdoc(r,'a'); const st0=await r.state();
const base=(await backup.exportBackup(r.db)).text; o.baseEpoch=st0.epoch;
const opid=(s)=>`g1.${st0.dbId}.${s}`;
const call=async(label,fn)=>{ try{ const text=await forge(base,fn); const v=await backup.validateBackup(text); o[label]={ok:v.ok,code:v.code,detail:v.detail&&JSON.stringify(v.detail).slice(0,150)}; return text;}catch(e){o[label]={threw:e.name+':'+e.message};} };
// (1) fabricated history row: epoch < header.epoch, target doc missing, arbitrary shape
await call('fabricated_row',(h,recs)=>{ h.epoch=5; return [...recs,{type:'rec',store:'opResults',value:{opId:opid('forged'),kind:'doc.create',fingerprint:'zz',epoch:1,result:{docId:'doc_never_existed',docNo:99,revNo:1,createdSeq:1,contentHash:'0'.repeat(64)},createdSeq:1}}]; });
// (2) wrong kind types
await call('kind_number_at_header_epoch',(h,recs)=>[...recs,{type:'rec',store:'opResults',value:{opId:opid('k5'),kind:5,fingerprint:'zz',epoch:h.epoch,result:{},createdSeq:1}}]);
await call('kind_number_old_epoch',(h,recs)=>{h.epoch=5; return [...recs,{type:'rec',store:'opResults',value:{opId:opid('k6'),kind:{a:1},fingerprint:7,epoch:1,result:'str',createdSeq:1}}];});
// (3) retired:true with junk epoch and foreign dbId
await call('retired_junk',(h,recs)=>[...recs,{type:'rec',store:'opResults',value:{opId:'anything-not-an-opid',retired:true,epoch:'x',kind:'doc.approve',result:null,createdSeq:0}}]);
// (4) huge header epoch
const hugeText=await call('header_epoch_max_minus_1',(h,recs)=>{ h.epoch=Number.MAX_SAFE_INTEGER-1; return recs; });
const r1=await ip(r,hugeText); o.restoreHuge=r1.ok?r1:r1.code||r1;
const s1=await r.state(); o.epochAfter=s1.epoch;
await r.load(); const ex=await backup.exportBackup(r.db); o.exportAfter=ex.ok?'ok':ex.code;
o.restoreAgainInPlace=(await ip(r,base)).code ?? 'ok';
const fresh='fgf_'+Math.random().toString(36).slice(2,7); o.freshFromPoisonedBackup=(await backup.restoreIntoFresh(fresh,ex.text)).code ?? 'ok';
o.newOpIdStillWorks=(await r.createDoc({projectId:'p1',docType:'instruction',title:'t',body:'b',opId:await r.newOpId('zz1')})).ok;
return o;
