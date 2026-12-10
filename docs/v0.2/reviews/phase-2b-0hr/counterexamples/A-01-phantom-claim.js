// A-01: onupgradeneeded fires (created=true) but upgrade tx aborts -> no DB, claim remains (phantom), abandonPlain not called.
const {store,catalog,backup}=P; const n='ph_'+Math.random().toString(36).slice(2,8); const o={};
try { await store.openDb(n,{onCreated(){ throw new Error('boom'); }}); o.open='ok'; } catch(e){ o.open=e.name+':'+e.message; }
o.entry=await catalog.entryOf(n); o.dbExists=(await indexedDB.databases()).some(d=>d.name===n);
const iso=await backup.createIsolatedForTest(n); o.createIso=iso.ok?'created':iso.code;
// create:false open on the phantom
try { (await store.openDb(n,{create:false})).close(); o.openNoCreate='ok'; } catch(e){ o.openNoCreate=e.name; }
o.entryAfter=await catalog.entryOf(n);
// later plain create works?
try { (await store.openDb(n)).close(); o.openAgain='ok'; } catch(e){ o.openAgain=e.name; }
o.entryAfter2=await catalog.entryOf(n); o.dbExists2=(await indexedDB.databases()).some(d=>d.name===n);
// stale reclaim on a phantom plain claim (old claim) -> retires plain name
const n2='ph2_'+Math.random().toString(36).slice(2,8);
try { await store.openDb(n2,{onCreated(){ throw new Error('boom'); }}); } catch{}
const obs=await backup.observeGeneration(n2); o.obs=obs;
o.reclaim=await backup.reclaimStale(n2,{ttlMs:0,now:Date.now()+5,physical:obs.physical});
o.entry2=await catalog.entryOf(n2);
try { (await store.openDb(n2)).close(); o.plainAfterReclaim='ok'; } catch(e){ o.plainAfterReclaim=e.name; }
return o;
