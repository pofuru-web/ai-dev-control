const {store,catalog,backup,physical,isolated}=P; const o={};
const err=async(f)=>{try{const r=await f(); return r?.ok===false?('code:'+r.code):'ok';}catch(e){return 'throw:'+(e?.name)+':'+e?.message;}};
// adc-catalog at each entry point
o.openDb=await err(async()=>(await store.openDb('adc-catalog')).close());
o.openDbNoCreate=await err(async()=>(await store.openDb('adc-catalog',{create:false})).close());
o.createIsolated=await err(()=>isolated.createIsolated('adc-catalog'));
o.restoreIntoFresh=await err(()=>backup.restoreIntoFresh('adc-catalog','x'));
o.reclaimStale=JSON.stringify(await backup.reclaimStale('adc-catalog',{ttlMs:0,physical:'adc-catalog'}));
o.reclaimOwned=JSON.stringify(await backup.reclaimOwned('adc-catalog','t'));
o.deleteDb=JSON.stringify(await physical.deleteDb('adc-catalog'));
o.openPhysicalNoClaim=await err(()=>physical.openPhysical('adc-catalog'));
// catalog-level claim fns are unguarded
o.claim=JSON.stringify(await catalog.claim('adc-catalog','adc-catalog','t'));
o.claimPlain=JSON.stringify(await catalog.claimPlain('adc-catalog'));
// after claim, low-level open returns a handle to the catalog DB itself
let h; try{ h=await physical.openPhysical('adc-catalog',{create:false}); o.catalogHandle=[...h.objectStoreNames]; h.close(); }catch(e){o.catalogHandle='throw '+e.message;}
await catalog.unclaim('adc-catalog','adc-catalog');
o.entryAfter=await catalog.entryOf('adc-catalog');
// release path to garbage for catalog name
o.release=JSON.stringify(await catalog.release('adc-catalog','adc-catalog')); o.garb=JSON.stringify(await catalog.garbage());
// lone surrogate aliasing
const a='sur_'+Math.random().toString(36).slice(2,6); const lone=a+'\uD800', rep=a+'�';
const d1=await store.openDb(lone); d1.close(); const d2=await store.openDb(rep); d2.close();
o.dbs=(await indexedDB.databases()).filter(d=>d.name.startsWith(a)).map(d=>JSON.stringify(d.name));
o.entries=[JSON.stringify(await catalog.entryOf(lone)),JSON.stringify(await catalog.entryOf(rep))];
o.isoOnRep=await err(()=>isolated.createIsolated(lone));
return o;
