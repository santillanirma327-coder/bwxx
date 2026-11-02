'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),{execFileSync}=require('node:child_process');
async function main(){
  const{Db}=await import('../src/db/db.ts'),{Repo}=await import('../src/db/repo.ts'),{Player}=await import('../src/game/player.ts'),{GameData}=await import('../src/data/configLoader.ts'),{createModules}=await import('../src/game/modules/index.ts'),{WORLD_DEPS}=await import('./testEnv.ts');
  const{resourceLabelOfItem,labelToAttr}=await import('../src/game/services/attrs.ts'),{encodeFrame}=await import('../src/net/codec.ts');
  const data=new GameData(path.resolve(__dirname,'../data/config')),terms=data.records('activity_data','2').filter(t=>[30,41].includes(t.type)).sort((a,b)=>a.start_time-b.start_time),root=path.resolve(__dirname,'../data/runtime-verification/fashion-jade-offers','audit-'+Date.now());fs.mkdirSync(root,{recursive:true});
  const file=path.join(root,'game.db'),db=new Db(file),repo=new Repo(db);let now=terms[0].start_time;const a=repo.findOrCreateAccount({account:'fashion-jade-catalog',zoneId:1}),p=new Player(repo,repo.createRole({accountId:a.id,zoneId:1,name:'时装玉石核账',lev:200,career:0,sex:1,realm:1,gold:0}),()=>now);
  p.set('hero',{heroes:[],next_id:1,max_num:100,buy_count:0});p.set('wallet',{res:{'-3':100000000},metadata:{keep:1}});p.set('bag',{items:[],next_id:1000,metadata:{keep:1}});
  const recv=JSON.parse(fs.readFileSync(path.join(__dirname,'../data/protocol/recv.json'),'utf8')),packets=[],handlers=new Map(),world={deps:{...WORLD_DEPS(data),repo},now:()=>now,log:{info(){},warn(){},error(){}},getOnline(){},broadcast(){},invalidateRank(){},modules:[]};
  const session={player:p,world,send:(cmd,value)=>{encodeFrame(cmd,recv[cmd],value,{fillDefaults:false});packets.push({cmd,value:structuredClone(value)});}},ctx=(cmd=0,args={})=>({world,session,cmd,data:args,reply:session.send});
  const modules=createModules();for(const m of modules)m.register({on:(cmd,h)=>handlers.set(cmd,h)});for(const name of ['welfare','recharge','fashionJadeOffers'])modules.find(m=>m.name===name).onEnter(ctx());p.flush(true);
  const invoke=(cmd,args={})=>{packets.length=0;handlers.get(cmd)(ctx(cmd,args));return packets.find(p=>p.cmd===cmd)?.value;},wallet={'-3':100000000},bag={},initial=structuredClone(p.read('recharge')),ledger=[];
  const report={baseline:execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8',windowsHide:true}).trim(),passed:false,db:file,periods:terms.length,purchases:0,rejections:0,checks:[]};
  try{
    assert.equal(terms.length,48);
    for(const term of terms){
      now=term.start_time;const[sku,origin,price,limit,awardId]=term.rules.slice(2,-2).split(',').map(Number),info=invoke(term.type===30?19083:19091,{activity_id:term.activity_id}),reward=Object.values(data.record('activity_data','3',awardId).award);
      assert.equal(info.status,1);assert.equal(info.unique_id,term.id);assert.equal(info.list[0].charge_id,sku);assert.equal(info.list[0].origin,origin);assert.equal(info.list[0].price,price);if(term.type===30)assert.equal(info.record_id,0);
      const meta=term.rules2?term.rules2.slice(1,-1).split(',').map(Number):[0,0,0];if(term.type===30){assert.equal(info.hero_base_id,meta[0]);assert.equal(info.skid_id,meta[1]);}
      for(let i=0;i<limit;i++){
        assert.equal(invoke(12302,{type:0,reward_id:sku}).res,1,JSON.stringify({term:term.id,sku,packets},(_k,v)=>typeof v==='bigint'?String(v):v));report.purchases++;wallet['-3']-=price*10;
        assert.deepEqual(packets.find(p=>p.cmd===(term.type===30?19084:19092))?.value,{res:1,msg:'',charge_id:sku,buy_times:i+1,...(term.type===30?{activity_id:term.activity_id}:{})});
        const expected=reward.map(d=>({base_id:d.base_id,num:d.num})).sort((a,b)=>a.base_id-b.base_id);assert.deepEqual([...packets.find(p=>p.cmd===17021).value.list].sort((a,b)=>a.base_id-b.base_id),expected);
        for(const d of reward){const label=resourceLabelOfItem(d.base_id),attr=label&&labelToAttr(label);if(attr!==undefined)wallet[attr]=(wallet[attr]??0)+d.num;else bag[d.base_id]=(bag[d.base_id]??0)+d.num;}
      }
      const before=structuredClone([p.read('wallet'),p.read('bag'),p.read('fashionJadeOffers')]);assert.equal(invoke(12302,{type:0,reward_id:sku}).res,0);assert.deepEqual([p.read('wallet'),p.read('bag'),p.read('fashionJadeOffers')],before);report.rejections++;ledger.push({term:term.id,sku,price,limit,awardId});
    }
    assert.deepEqual(p.read('wallet').res,wallet);const actualBag={};for(const i of p.read('bag').items)actualBag[i.base_id]=(actualBag[i.base_id]??0)+i.num;assert.deepEqual(actualBag,bag);assert.deepEqual(p.read('recharge'),initial);
    assert.equal(Object.keys(p.read('fashionJadeOffers').terms).length,48);const rid=p.rid,final=Object.fromEntries(['wallet','bag','recharge','welfare','fashionJadeOffers'].map(k=>[k,structuredClone(p.read(k))]));db.close();
    const reopened=new Db(file),coldRepo=new Repo(reopened),cold=new Player(coldRepo,coldRepo.getRole(rid),()=>now);try{for(const[k,v]of Object.entries(final))assert.deepEqual(cold.read(k),v);}finally{reopened.close();}
    report.checks=['All48 original terms bought to exact original quotas via real12302 and disk SQLite','Original metadata and full17021 rewards match source; unavailable static replay is hidden','Every over-quota request rejected without mutation','Independent wallet/bag ledger matches all upfront payments and complete rewards; no cash credit','Actual SQLite close/reopen retains all48 term counts and economic state'];report.passed=true;
  }catch(e){report.error=e.stack||String(e);process.exitCode=1;try{db.close();}catch{}}
  fs.writeFileSync(path.join(root,'report.json'),JSON.stringify({...report,ledger},null,2));console.log(JSON.stringify({root,...report}));
}
main().catch(e=>{console.error(e);process.exitCode=1;});
