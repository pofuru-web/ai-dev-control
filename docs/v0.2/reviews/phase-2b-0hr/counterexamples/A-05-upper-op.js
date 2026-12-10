const o={}; const n='up_'+Math.random().toString(36).slice(2,7);
const r=await mk(n); await seed(r); const st=await r.state();
const low=await r.newOpId('s1'); const up=low.replace(st.dbId, st.dbId.toUpperCase());
const a=await r.createDoc({projectId:'p1',docType:'instruction',title:'t',body:'b',opId:low});
const b=await r.createDoc({projectId:'p1',docType:'instruction',title:'t',body:'b',opId:up}); o.upper=b;
const d=await r.createDoc({projectId:'p1',docType:'instruction',title:'t',body:'b',opId:up.replace(/s1$/,'s2')}); o.upperNewSuffix=d.ok?'ok':d.code;
o.opRows=(await snap(r,['opResults'])).opResults.map(x=>x.opId);
o.q=[ (await r.opResult(up))?.opId ?? null, (await r.opResult(low))?.opId ?? null ];
return o;
