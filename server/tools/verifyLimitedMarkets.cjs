'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
async function main(){
  const {Db}=await import('../src/db/db.ts'),{Repo}=await import('../src/db/repo.ts'),{Player}=await import('../src/game/player.ts');
  const {GameData}=await import('../src/data/configLoader.ts'),{createModules}=await import('../src/game/modules/index.ts');
  const {resourceLabelOfItem,labelToAttr}=await import('../src/game/services/attrs.ts');
  const root=path.resolve(__dirname,'../data/runtime-verification/limited-markets','audit-'+Date.now());fs.mkdirSync(root,{recursive:true});
  const data=new GameData(path.resolve(__dirname,'../data/config')),terms=data.records('activity_data','2').filter(r=>[8,39].includes(r.type)).sort((a,b)=>a.start_time-b.start_time);
  const file=path.join(root,'game.db'),db=new Db(file),repo=new Repo(db);let now=terms[0].start_time;
  const a=repo.findOrCreateAccount({account:'markets-catalog',zoneId:1}),p=new Player(repo,repo.createRole({accountId:a.id,zoneId:1,name:'商会全期审查',lev:140,career:0,sex:1,realm:1,gold:0}),()=>now);
  p.set('hero',{heroes:[],next_id:1,max_num:100,buy_count:0});p.set('wallet',{res:{'-3':100000000}});p.set('bag',{items:[],next_id:1000});
  const packets=[],handlers=new Map(),world={deps:{data,repo,config:{zoneId:1,openTime:0}},now:()=>now,log:{info(){},warn(){},error(){}},getOnline(){},invalidateRank(){},broadcast(){},modules:[]};
  const session={player:p,world,send:(cmd,value)=>packets.push({cmd,value:structuredClone(value)})},ctx=(cmd=0,args={})=>({world,session,cmd,data:args,reply:session.send});
  const modules=createModules();for(const m of modules)m.register({on:(cmd,fn)=>handlers.set(cmd,fn)});
  for(const name of ['welfare','recharge','limitedMarkets'])modules.find(m=>m.name===name).onEnter(ctx());p.flush(true);
  const initial=structuredClone(p.read('recharge')),wallet={'-3':100000000},bag={},purchases=[];
  const invoke=(cmd,args={})=>{packets.length=0;handlers.get(cmd)(ctx(cmd,args));return packets.find(p=>p.cmd===cmd)?.value;};
  const report={passed:false,terms:terms.length,purchases:0,db:file,checks:[]};
  try{
    assert.equal(terms.length,139);
    for(const term of terms){now=term.start_time;const info=invoke(term.type===8?19031:19301,{activity_id:term.activity_id});assert.equal(info.status,1);assert.equal(info.start_time,now);
      for(const m of term.rules.matchAll(/\{([\d,]+)\}/g)){
        const a=m[1].split(',').map(Number),sku=a[0],limit=a[1],awardId=a.at(-1),price=data.record('charge_data','product',sku).price,reward=Object.values(data.record('activity_data','3',awardId).award);
        for(let iteration=0;iteration<limit;iteration++){assert.equal(invoke(12302,{type:0,reward_id:sku}).res,1,JSON.stringify({term:term.id,sku,packets},(_k,v)=>typeof v==='bigint'?String(v):v));wallet['-3']-=price*10;
        const expected=reward.map(d=>({base_id:d.base_id,num:d.num})).sort((a,b)=>a.base_id-b.base_id);
        assert.deepEqual([...packets.find(p=>p.cmd===17021).value.list].sort((a,b)=>a.base_id-b.base_id),expected);
        for(const d of reward){const label=resourceLabelOfItem(d.base_id),attr=label&&labelToAttr(label);if(attr!==undefined)wallet[attr]=(wallet[attr]??0)+d.num;else bag[d.base_id]=(bag[d.base_id]??0)+d.num;}
        }
        const before=structuredClone([p.read('wallet'),p.read('bag'),p.read('limitedMarkets')]);assert.equal(invoke(12302,{type:0,reward_id:sku}).res,0);assert.deepEqual([p.read('wallet'),p.read('bag'),p.read('limitedMarkets')],before);
        purchases.push({term:term.id,sku,awardId,limit});
      }
    }
    assert.equal(purchases.length,975);assert.deepEqual(p.read('wallet').res,wallet);
    const actualBag={};for(const i of p.read('bag').items)actualBag[i.base_id]=(actualBag[i.base_id]??0)+i.num;assert.deepEqual(actualBag,bag);
    assert.deepEqual(p.read('recharge'),initial);const rid=p.rid,final=Object.fromEntries(['wallet','bag','recharge','limitedMarkets'].map(k=>[k,structuredClone(p.read(k))]));db.close();
    const reopened=new Db(file),coldRepo=new Repo(reopened),cold=new Player(coldRepo,coldRepo.getRole(rid),()=>now);
    try{for(const [key,value]of Object.entries(final))assert.deepEqual(cold.read(key),value);}finally{reopened.close();}
    report.purchases=purchases.length;report.checks=['All139 original periods and all975 exact SKU/reward combinations bought to the original quota through real12302 handlers in disk SQLite','Every over-quota request rejected without a second debit or award','Final wallet and bag equal independently summed original award descriptors and original price×10 payments','No cash charge credit; close/reopen of the actual SQLite retains every period and exact ledger'];report.passed=true;
  }catch(e){report.error=e.stack||String(e);process.exitCode=1;try{db.close();}catch{}}
  fs.writeFileSync(path.join(root,'report.json'),JSON.stringify({...report,purchaseLedger:purchases},null,2));console.log(JSON.stringify(report));
}
main().catch(e=>{console.error(e);process.exitCode=1;});
