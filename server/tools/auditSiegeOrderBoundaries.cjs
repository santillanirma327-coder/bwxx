'use strict';
// Evidence gathering only: exercise the existing runtime against isolated SQLite files.
const fs=require('node:fs/promises'),path=require('node:path'),assert=require('node:assert/strict');
const {execFileSync}=require('node:child_process');
const {pathToFileURL}=require('node:url');

async function main(){
  process.env.TZ='Asia/Shanghai';
  const server=path.resolve(__dirname,'..'),root=path.dirname(server);
  const load=file=>import(pathToFileURL(path.join(server,file)).href);
  const {Db}=await load('src/db/db.ts'),{Repo}=await load('src/db/repo.ts'),{Player}=await load('src/game/player.ts');
  const {GameData}=await load('src/data/configLoader.ts'),{WORLD_DEPS}=await load('tools/testEnv.ts');
  const {SiegeModule,getSiegeSave}=await load('src/game/modules/siege.ts');
  const {encodeFrame}=await load('src/net/codec.ts');
  const data=new GameData(path.join(server,'data/config'));
  const schemas=JSON.parse(await fs.readFile(path.join(server,'data/protocol/recv.json'),'utf8'));
  const output=path.join(server,'data/runtime-verification/siege-order-boundaries','audit-'+Date.now());
  await fs.mkdir(output,{recursive:true});
  const baseline=execFileSync('git',['rev-parse','HEAD'],{cwd:root,encoding:'utf8',windowsHide:true}).trim();
  const report={baseline,timezone:process.env.TZ,findings:[],verified:[],observations:[]};let serial=0;
  function fixture(lev=80,now=Date.parse('2026-11-02T12:00:00+08:00')/1000){
    const file=path.join(output,'case-'+ ++serial+'.db'),db=new Db(file),repo=new Repo(db);
    const account=repo.findOrCreateAccount({account:'siege-order-audit',zoneId:1});
    const p=new Player(repo,repo.createRole({accountId:account.id,zoneId:1,name:'霸业边界核查',lev,career:0,sex:1,realm:1,gold:0}),()=>now);
    p.set('wallet',{res:{'-3':6000},metadata:{keep:'wallet'}});p.set('bag',{items:[],next_id:1});
    p.set('hero',{heroes:[],next_id:1,max_num:100,buy_count:0});p.flush(true);
    const packets=[],handlers=new Map(),world={deps:{...WORLD_DEPS(data),repo},now:()=>now,
      log:{info(){},warn(){},error(){}},getOnline(){},broadcast(){},invalidateRank(){}};
    const session={player:p,world,send(cmd,value){encodeFrame(cmd,schemas[cmd],value,{fillDefaults:false});packets.push({cmd,value:structuredClone(value)});}};
    new SiegeModule().register({on:(cmd,fn)=>handlers.set(cmd,fn)});
    const call=(cmd,args={})=>{packets.length=0;handlers.get(cmd)({world,session,cmd,data:args});return packets.find(v=>v.cmd===cmd)?.value;};
    const snap=()=>({sql:db.all('SELECT * FROM role_module ORDER BY module'),global:repo.getGlobal('siege')??null,
      row:structuredClone(p.row),dirty:p.dirtyCount,cache:structuredClone(['siege','wallet','bag','unrelated'].map(k=>[k,p.peek(k)]))});
    const initialize=()=>{getSiegeSave(p,now);p.flush(true);};
    return{file,db,repo,p,world,call,snap,initialize,packets,setNow:value=>now=value};
  }
  async function probe(name,run){const f=fixture();try{await run(f);}finally{f.db.close();}}
  function finding(name,exists,evidence){report[exists?'findings':'verified'].push({name,evidence});}

  await probe('fresh query',f=>{
    const before=f.snap(),reply=f.call(31881),after=f.snap();
    assert.equal(reply.id,1);
    finding('31881 query creates durable global state and pending player defaults',after.global!==before.global||after.dirty!==before.dirty,
      {before:{global:before.global,dirty:before.dirty},after:{globalCreated:after.global!==null,dirty:after.dirty},replyStatus:reply.status});
  });
  await probe('rejected purchase',f=>{
    const before=f.snap(),reply=f.call(31886,{num:0}),after=f.snap();assert.equal(reply.res,0);
    finding('rejected zero-level purchase leaves new pending siege state',after.dirty!==before.dirty||JSON.stringify(after.cache)!==JSON.stringify(before.cache),
      {reply,beforeDirty:before.dirty,afterDirty:after.dirty});
  });
  await probe('corrupt durable record',f=>{
    f.initialize();f.db.run('UPDATE role_module SET data=? WHERE rid=? AND module=?','{broken',f.p.rid,'siege');
    const reply=f.call(31886,{num:1}),stored=f.db.get('SELECT data FROM role_module WHERE rid=? AND module=?',f.p.rid,'siege').data;
    finding('valid warm cache hides corrupt siege SQL and paid level purchase replaces it',reply.res===1&&stored!=='{broken',
      {reply,storedWasReplaced:stored!=='{broken',gold:f.p.read('wallet').res['-3']});
  });
  await probe('cross-day failed purchase',f=>{
    f.initialize();const old=f.p.read('siege');old.order.daily={combat:3};old.order.claimed_daily=[1];f.p.markDirty('siege');f.p.flush(true);
    f.setNow(f.world.now()+86400);f.p.set('unrelated',{keep:'pending'});const before=f.snap();
    const save=f.repo.saveModule.bind(f.repo);let writes=0;f.repo.saveModule=(...args)=>{save(...args);if(++writes===2)throw Error('injected partial save');};
    const reply=f.call(31886,{num:1}),after=f.snap();assert.equal(reply.res,0);assert.deepEqual(after.sql,before.sql);
    finding('failed paid level purchase retains pre-transaction daily reset in pending cache',JSON.stringify(after.cache)!==JSON.stringify(before.cache)||after.dirty!==before.dirty,
      {reply,writes,beforeDirty:before.dirty,afterDirty:after.dirty,dailyAfter:f.p.read('siege').order.daily});
  });
  {
    const f=fixture(79);try{f.initialize();const reply=f.call(31886,{num:1});finding('level79 can buy levels before configured80-level opening',reply.res===1,{reply,level:f.p.lev,gold:f.p.read('wallet').res['-3']});}finally{f.db.close();}
  }
  {
    const f=fixture(80,Date.parse('2026-11-26T12:00:00+08:00')/1000);try{
      f.initialize();const info=f.call(31881),reply=f.call(31886,{num:1});
      finding('closed season still advertises open pass and accepts paid levels',info.status===1&&reply.res===1,
        {reply,status:info.status,endTime:info.end_time,now:f.world.now(),gold:f.p.read('wallet').res['-3']});
    }finally{f.db.close();}
  }
  await probe('valid purchase',f=>{
    f.initialize();const before=structuredClone(f.p.read('siege').order);assert.equal(f.call(31886,{num:1}).res,1);
    const cold=new Player(f.repo,f.repo.getRole(f.p.rid));assert.equal(cold.read('wallet').res['-3'],5400);
    assert.equal(cold.read('siege').order.lev,before.lev+1);assert.equal(f.call(31889,{lev:1}).res,1);
    assert.equal(f.call(31889,{lev:1}).res,0);report.verified.push({name:'ordinary600-gold level purchase persists and free reward rejects a duplicate'});
  });
  const config=JSON.parse(await fs.readFile(path.join(server,'data/config/config/siege_order_data.json'),'utf8'));
  report.observations.push({name:'original siege config lacks level award sheet3; runtime synthesizes50 levels',sheets:Object.keys(config),hasLevelAwards:Object.hasOwn(config,'3')});
  report.observations.push({name:'purchase1305 remains unavailable; audit does not register or open it',product:data.record('charge_data','product',1305),implementedPurchase:false});
  report.files=serial;await fs.writeFile(path.join(output,'report.json'),JSON.stringify(report,null,2));
  console.log(JSON.stringify({output,files:serial,findings:report.findings,verified:report.verified,observations:report.observations}));
}
main().catch(error=>{console.error(error);process.exitCode=1;});
