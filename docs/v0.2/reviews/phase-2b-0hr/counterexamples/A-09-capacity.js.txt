const {backup,store}=P; const o={}; const n='cp_'+Math.random().toString(36).slice(2,7);
const r=await mk(n); await seed(r); await mkdoc(r,'a'); const base=(await backup.exportBackup(r.db)).text;
const size=async()=> (await store.run(r.db,store.PORTABLE_STORES,(tx)=>store.portableBytes(tx),{mode:'readonly'})).value;
const baseBytes=await size();
for(let i=0;i<5;i++) await mkdoc(r,'x'+i);                  // current DB gets 5 more docs+opResults (history)
const cur=await size(); o.baseBytes=baseBytes; o.cur=cur;
// limit just above what backup alone needs, below backup+history
store.testOnly.setTotalLimit(baseBytes+400);
const pre=await snap(r,['meta',...store.PORTABLE_STORES]); const res=await ip(r,base);
const post=await snap(r,['meta',...store.PORTABLE_STORES]); store.testOnly.setTotalLimit(null);
o.res=res.code??res.threw??'ok';
const strip=(s)=>{const c=JSON.parse(JSON.stringify(s)); for(const m of c.meta){ delete m.lease; delete m.restore; delete m.leaseGen;} return JSON.stringify(c);};
o.untouched=strip(pre)===strip(post); o.stateAfter=await r.state().then(s=>({epoch:s.epoch,lease:!!s.lease,restore:!!s.restore}));
return o;
