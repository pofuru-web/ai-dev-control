const {store,backup,catalog}=P; const o={}; const n='ab_'+Math.random().toString(36).slice(2,7);
const iso=await backup.createIsolatedForTest(n);            // owner holds creating-state region + token
const h=await store.openDb(n);                              // anybody: public openDb(logical) returns raw handle of the isolated physical
o.physical=iso.physical; o.handleName=h.name;
const w=await store.run(h,['meta'],async(tx)=>{const m=tx.objectStore('meta'); const st=await store.req(m.get('state')); st.lifecycle='ready'; st.createdBy='attacker'; await store.req(m.put(st)); return st.lifecycle;});
o.flip=w; h.close();
o.ownerReclaim=(await backup.reclaimOwned(n,iso.token)).code;      // owner token no longer works
iso.db.close();
return o;
