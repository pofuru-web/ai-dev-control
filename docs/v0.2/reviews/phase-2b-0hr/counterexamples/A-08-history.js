const {backup,store}=P; const o={}; const n='hs_'+Math.random().toString(36).slice(2,7);
const r=await mk(n); await seed(r); const a=await mkdoc(r,'a'); const st0=await r.state(); const opA=`g1.${st0.dbId}.a`;
const base=(await backup.exportBackup(r.db)).text;
await mkdoc(r,'b'); const before=(await snap(r,['opResults'])).opResults;           // current: ops a,b at epoch 1
// (1) restore base (has only a) -> b's row must survive unmodified
o.r1=(await ip(r,base)).ok; await r.load(); const after=(await snap(r,['opResults','documents'])); 
o.keptB=JSON.stringify(after.opResults.find(x=>x.opId.endsWith('.b')))===JSON.stringify(before.find(x=>x.opId.endsWith('.b'))); o.docsAfter=after.documents.map(d=>d.id);
o.opResultB_after_restore=(await r.opResult(`g1.${st0.dbId}.b`))?.result?.docId;           // history says doc_b was created; doc_b no longer exists
// (2) collision: backup row with same opId but different result replaces current row (history lost)
const forged=await forge(base,(h,recs)=>{ for(const x of recs) if(x.store==='opResults'&&x.value.opId===opA){ x.value.result={...x.value.result,docId:'doc_a',docNo:77}; } return recs; });
const curA=JSON.stringify((await r.opResult(opA))); o.r2=(await ip(r,forged)).ok; await r.load();
o.collisionRowChanged=JSON.stringify(await r.opResult(opA))!==curA; o.collisionNow=(await r.opResult(opA))?.result?.docNo;
// (3) repeated restores: epoch & row growth
for(let i=0;i<3;i++){ await ip(r,base); await r.load(); } o.epoch=(await r.state()).epoch; o.opRows=(await snap(r,['opResults'])).opResults.length;
// (4) capacity abort leaves DB untouched
store.testOnly.setTotalLimit(4000); const pre=await snap(r,['meta',...store.PORTABLE_STORES]);
const big=await forge(base,(h,recs)=>recs); const res=await ip(r,big); const post=await snap(r,['meta',...store.PORTABLE_STORES]);
store.testOnly.setTotalLimit(null); o.capRestore=res.code??res.threw??'ok';
// compare ignoring lease fields
const strip=(s)=>{const c=JSON.parse(JSON.stringify(s)); for(const m of c.meta){ delete m.lease; delete m.restore; delete m.leaseGen;} return JSON.stringify(c);}; o.capUntouched=strip(pre)===strip(post);
return o;
