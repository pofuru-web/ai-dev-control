// old (phantom) plain claim + new opener racing with reclaimStale(ttl expired by old claimedAt)
const {store,catalog,backup}=P; const res={};
for (let i=0;i<40;i++){
  const n='rc_'+i+'_'+Math.random().toString(36).slice(2,6);
  try { await store.openDb(n,{onCreated(){ throw new Error('x'); }}); } catch{}   // phantom plain claim
  await new Promise(r=>setTimeout(r,30));                                          // claim is now >20ms old
  const obs=await backup.observeGeneration(n);
  const [op,rc]=await Promise.allSettled([ (async()=>{ const d=await store.openDb(n); const repo=new store.Repo(d); await repo.load(); await repo.putEntity('projects',{id:'p1',name:'x'}); d.close(); return 'opened+wrote'; })(),
     backup.reclaimStale(n,{ttlMs:5,physical:obs.physical}) ]);
  await backup.sweepGarbage();
  const exists=(await indexedDB.databases()).some(d=>d.name===n);
  const key=[op.status==='fulfilled'?op.value:('open:'+op.reason?.name), rc.value?.status+'/'+rc.value?.code, 'dbExists='+exists, 'entry='+JSON.stringify((await catalog.entryOf(n))?.physical)].join(' | ');
  res[key]=(res[key]??0)+1;
}
return res;
