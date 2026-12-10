const {store,catalog,backup,isolated}=P; const o={}; const err=async(f)=>{try{const r=await f(); return r?.ok===false?('code:'+r.code):'ok';}catch(e){return 'throw:'+e?.name;}};
const n='nc_'+Math.random().toString(36).slice(2,7);
o.noCreateMissing=await err(async()=>(await store.openDb(n,{create:false})).close()); o.entryAfterNoCreate=await catalog.entryOf(n);
// concurrent create:true vs create:false vs createIsolated
const m='cc_'+Math.random().toString(36).slice(2,7);
const rs=await Promise.allSettled([store.openDb(m,{create:false}),store.openDb(m),isolated.createIsolated(m),store.openDb(m,{create:false})]);
o.concurrent=rs.map(x=>x.status==='fulfilled'?(x.value?.ok===false?'iso:'+x.value.code:(x.value?.ok?'iso-created':'db')):'rej:'+x.reason?.name);
for(const x of rs) if(x.status==='fulfilled'){ (x.value?.db??x.value)?.close?.(); }
o.concEntry=await catalog.entryOf(m);
// stale/future epoch op ids without stored result, after an in-place restore
const k='ep_'+Math.random().toString(36).slice(2,7); const r=await mk(k); await seed(r); const st=await r.state(); const base=(await backup.exportBackup(r.db)).text;
const old=`g1.${st.dbId}.never`; await ip(r,base); await r.load();
const mkop=(e,s)=>({projectId:'p1',docType:'instruction',title:'t',body:'b',opId:`g${e}.${st.dbId}.${s}`});
o.oldNoResult=(await r.createDoc(mkop(1,'never'))).code; o.future=(await r.createDoc(mkop(99,'fut'))).code; o.foreignDb=(await r.createDoc({...mkop(2,'f'),opId:`g2.${crypto.randomUUID()}.f`})).code;
o.curOk=(await r.createDoc(mkop(2,'cur'))).ok;
// concurrent restore vs write: write started against old ctx
const r2=await mk(k+'b'); await seed(r2); const b2=(await backup.exportBackup(r2.db)).text; const pend=r2.createDoc({projectId:'p1',docType:'instruction',title:'t',body:'b',opId:await r2.newOpId('race')});
const rr=await ip(r2,b2); o.race=[ (await pend).ok?'write ok':(await pend).code, rr.ok?'restore ok':rr.code ?? rr.threw];
o.raceDocs=(await snap(r2,['documents'])).documents.length;
return o;
