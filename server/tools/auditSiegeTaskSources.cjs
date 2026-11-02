'use strict';
// Run current, registered handlers against separate disk databases; this tool never patches runtime rules.
const fs=require('node:fs/promises'),path=require('node:path'),assert=require('node:assert/strict');
const {execFileSync}=require('node:child_process');
async function main(){
  const {Db}=await import('../src/db/db.ts'),{Repo}=await import('../src/db/repo.ts'),{Player}=await import('../src/game/player.ts');
  const {GameData}=await import('../src/data/configLoader.ts'),{WORLD_DEPS}=await import('./testEnv.ts');
  const {SiegeModule,getSiegeSave}=await import('../src/game/modules/siege.ts'),{ShopModule}=await import('../src/game/modules/shop.ts');
  const {createHero}=await import('../src/game/modules/hero.ts'),{encodeFrame}=await import('../src/net/codec.ts');
  const root=path.resolve(__dirname,'..'),data=new GameData(path.join(root,'data/config'));
  const schemas=JSON.parse(await fs.readFile(path.join(root,'data/protocol/recv.json'),'utf8'));
  const output=path.join(root,'data/runtime-verification/siege-task-sources','audit-'+Date.now());await fs.mkdir(output,{recursive:true});
  const report={baseline:execFileSync('git',['rev-parse','HEAD'],{cwd:root,encoding:'utf8',windowsHide:true}).trim(),findings:[],verified:[],observations:[]};let serial=0;
  function fixture(){
    const db=new Db(path.join(output,'case-'+ ++serial+'.db')),repo=new Repo(db),now=Date.parse('2026-11-03T12:00:00+08:00')/1000;
    const a=repo.findOrCreateAccount({account:'siege-source-audit',zoneId:1}),p=new Player(repo,repo.createRole({accountId:a.id,zoneId:1,name:'真实任务审查',lev:160,career:0,sex:1,realm:1,gold:0}),()=>now);
    p.set('wallet',{res:{'-3':6000,'-89':100000},metadata:{keep:'source-audit'}});p.set('bag',{items:[],next_id:1000});
    p.set('hero',{heroes:[createHero(105010,1,160,10)],next_id:2,max_num:100,buy_count:0});p.set('formation',{pos:{1:1}});getSiegeSave(p,now);p.flush(true);
    const packets=[],handlers=new Map(),logs=[],world={deps:{...WORLD_DEPS(data),repo},now:()=>now,log:{info(){},warn(msg){logs.push(msg);},error(msg){logs.push(msg);}},getOnline(){},broadcast(){},invalidateRank(){}};
    const session={player:p,world,send(cmd,value){encodeFrame(cmd,schemas[cmd],value,{fillDefaults:false});packets.push({cmd,value:structuredClone(value)});}};
    const siege=new SiegeModule();siege.register({on:(cmd,fn)=>handlers.set(cmd,fn)});new ShopModule().register({on:(cmd,fn)=>handlers.set(cmd,fn)});
    siege.onEnter({world,session,cmd:0,data:{}});
    const call=(cmd,args={})=>{packets.length=0;handlers.get(cmd)({world,session,cmd,data:args});return packets.find(x=>x.cmd===cmd)?.value;};
    const order=()=>structuredClone(p.read('siege').order),gold=()=>p.read('wallet').res['-89'];
    const sql=()=>db.all('SELECT * FROM role_module ORDER BY module');
    const fresh=()=>new Player(repo,repo.getRole(p.rid),()=>now);
    const base=call(31901,{type:0});assert.ok(base.my_realm>0);
    return{db,repo,p,world,session,call,order,gold,sql,fresh,packets,logs,realm:base.my_realm};
  }
  function finding(name,exists,evidence){report[exists?'findings':'verified'].push({name,evidence});}
  async function probe(run){const f=fixture();try{await run(f);}finally{f.db.close();}}
  const formation=pos_list=>({list:[{type:41,pos_list,city_id:0}]}),valid=formation([{pos:1,id:1}]);
  await probe(f=>{
    for(let i=0;i<20;i++)assert.equal(f.call(31911,formation([])).res,1);
    const before=f.order(),reply=f.call(31892,{id:1301}),cold=f.fresh().read('siege');
    finding('twenty empty formation saves complete a season task with no team or battle',reply.res===1,
      {emptyTeam:f.p.read('siege').emb['41'].pos,weekCount:before.week.embattle,monthCount:before.month.embattle,reply,coldClaimed:cold.order.claimed_month});
  });
  await probe(f=>{
    assert.equal(f.call(31911,valid).res,1);const first=f.order();
    for(let i=0;i<4;i++)assert.equal(f.call(31911,valid).res,1);
    const after=f.order(),reply=f.call(31891,{id:1001});
    report.observations.push({name:'resending an identical valid formation counts every successful save',first:first.week.embattle,after:after.week.embattle,reply,
      ruleLimit:'config says complete5 formations; whether identical edits count needs an explicit server policy'});
  });
  await probe(f=>{
    assert.equal(f.call(31911,valid).res,1);assert.equal(f.call(31914,{type:41,city_id:f.realm}).res,1);const first=f.order();
    for(let i=0;i<4;i++)assert.equal(f.call(31914,{type:41,city_id:f.realm}).res,1);
    const after=f.order(),reply=f.call(31891,{id:1001});
    finding('repeated assignment to the same own city with no movement or combat advances formation tasks',after.week.embattle-first.week.embattle===4,
      {city:f.realm,first:first.week.embattle,after:after.week.embattle,combat:after.week.combat_week??0,reply});
  });
  await probe(f=>{
    const before=f.gold(),reply=f.call(12101,{type:1601,id:1601001,num:1,use_type:0});assert.equal(reply.total_buy_count,1);assert.equal(f.gold(),before-5000);
    const tasks=f.call(31882),task=tasks.week_tasks.find(x=>x.id===1004),cold=f.fresh();
    finding('real military shop purchase spends5000 but never advances the3000-spend task',task.value===0&&task.status===0,
      {spent:5000,wallet:f.gold(),rewardQuantity:cold.read('bag').items.find(x=>x.base_id===8001002)?.num,task,week:f.order().week,month:f.order().month});
  });
  await probe(f=>{
    const before=f.gold();assert.equal(f.call(19412,{id:540101}).res,1);assert.equal(f.gold(),before+100);
    assert.equal(f.call(31889,{lev:1}).res,1);assert.equal(f.gold(),before+150);
    const tasks=f.call(31882),task=tasks.daily_tasks.find(x=>x.id===4);
    finding('earned login activity and normal pass rewards add150 military merit but do not advance gain task',task.value===0,
      {earned:f.gold()-before,task,source:'registered19412 and31889 handlers; no direct wallet credit'});
  });
  await probe(f=>{
    assert.equal(f.call(31911,valid).res,1);const before=f.gold(),reply=f.call(31914,{type:41,city_id:5});assert.equal(reply.res,1);
    const after=f.order(),tasks=f.call(31882);
    assert.ok(after.daily.combat>0);assert.equal(after.daily.gain_military_exploit,f.gold()-before);
    report.verified.push({name:'real enemy-city battle tracks combat and actual military merit in the persisted transaction',reply,earned:f.gold()-before,daily:after.daily,task:tasks.daily_tasks.find(x=>x.id===3)});
  });
  await probe(f=>{
    f.call(12100,{type:1601});f.p.flush(true);const before=f.sql(),beforeOrder=f.order(),save=f.repo.saveModule.bind(f.repo);let count=0;
    f.repo.saveModule=(...args)=>{save(...args);if(++count===2)throw Error('source-audit partial shop save');};
    const reply=f.call(12101,{type:1601,id:1601001,num:1,use_type:0});assert.equal(reply.total_buy_count,0);assert.deepEqual(f.sql(),before);assert.deepEqual(f.order(),beforeOrder);
    f.repo.saveModule=save;assert.equal(f.call(12101,{type:1601,id:1601001,num:1,use_type:0}).total_buy_count,1);assert.equal(f.gold(),95000);
    report.verified.push({name:'shop partial failure rolls back actual debit/reward; retry consumes once',writesBeforeFailure:count});
  });
  report.observations.push({name:'original level award sheet3 remains absent and1305 remains closed; no new product registered'});
  report.files=serial;await fs.writeFile(path.join(output,'report.json'),JSON.stringify(report,null,2));console.log(JSON.stringify({output,...report}));
}
main().catch(error=>{console.error(error);process.exitCode=1;});
