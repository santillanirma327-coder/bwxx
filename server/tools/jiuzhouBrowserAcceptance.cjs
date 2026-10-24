// Disposable local fixtures, native challenge/sweep controls, complete native battle playback.
const assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path');
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright-core');
async function main(){
 const {Db}=await import('../src/db/db.ts'),{Repo}=await import('../src/db/repo.ts'),{Player}=await import('../src/game/player.ts');
 const {createHero}=await import('../src/game/modules/hero.ts'),{getByLabel}=await import('../src/game/services/wallet.ts');
 const {getBag}=await import('../src/game/services/item.ts'),{decode,ByteReader}=await import('../src/net/codec.ts');
 const stamp=Date.now(),root=path.resolve(__dirname,'../data/runtime-verification'),output=path.join(root,'jiuzhou-browser-'+stamp),dbFile=path.join(root,'game.db');
 await fs.mkdir(output,{recursive:true});
 const report={isolatedFixture:true,checks:[],errors:[],failedRequests:[],dbFile};
 const json=v=>JSON.stringify(v,(_,v)=>typeof v==='bigint'?String(v):v,2);
 const withRepo=fn=>{const db=new Db(dbFile);try{return fn(new Repo(db));}finally{db.close();}};
 const roles=withRepo(repo=>[600,1].map((lev,i)=>{
  const account='jiuzhou_native_'+stamp+'_'+i,a=repo.findOrCreateAccount({account,zoneId:1});
  const p=new Player(repo,repo.createRole({accountId:a.id,zoneId:1,name:'秘境'+String(stamp).slice(-5)+i,lev:200,career:0,sex:1,realm:0,gold:1000}));
  p.set('hero',{heroes:[createHero(101010,1,600,1),createHero(201010,2,lev,1)],next_id:3,max_num:100,buy_count:0});
  p.set('formation',{pos:{'1':1},bySign:{'7':{'4':2}}});assert.equal(p.flush(true),true);
  return {account,rid:p.rid,lev};
 }));report.roles=roles;
 const state=role=>withRepo(repo=>{
  const p=new Player(repo,repo.getRole(role.rid));
  return {soul:getByLabel(p,'ware_soul'),gold:getByLabel(p,'gold'),items:getBag(p).items.filter(i=>i.base_id===1000230).reduce((n,i)=>n+i.num,0),
   dungeon:repo.loadModule(role.rid,'dungeon',{}),formation:repo.loadModule(role.rid,'formation',{}),daily:repo.loadModule(role.rid,'dailyTask',{})};
 });
 const schemas=JSON.parse(await fs.readFile(path.join(__dirname,'../data/protocol/recv.json')));
 const browser=await chromium.launch({channel:'msedge',headless:true,args:['--disable-background-timer-throttling','--disable-renderer-backgrounding']}),clients=[];
 let clockChanged=false;
 async function client(role){
  const page=await browser.newPage({viewport:{width:900,height:1000}}),packets=[];
  page.on('pageerror',e=>report.errors.push(e.stack||e.message));
  page.on('requestfailed',r=>report.failedRequests.push({url:r.url(),error:r.failure()?.errorText}));
  page.on('response',r=>{if(r.status()>=400)report.failedRequests.push({url:r.url(),status:r.status()});});
  page.on('websocket',ws=>ws.on('framereceived',f=>{if(typeof f.payload==='string')return;const b=Buffer.from(f.payload),cmd=b.readUInt16LE(4);if(schemas[cmd])packets.push({cmd,data:decode(schemas[cmd],new ByteReader(b.subarray(6)))});}));
  const wait=async(start,cmd)=>{const until=Date.now()+25000;while(Date.now()<until){const p=packets.slice(start).find(p=>p.cmd===cmd);if(p)return p.data;await page.waitForTimeout(40);}throw Error('Missing response '+cmd);};
  const native=async(cmd,fn,args)=>{const start=packets.length;await page.evaluate(fn,args);return wait(start,cmd);};
  const ask=(cmd,payload={})=>native(cmd,({cmd,payload})=>NetMgr.gInst().sendMsg(cmd,payload),{cmd,payload});
  const login=async()=>{
   await page.goto('http://127.0.0.1:19000/index.html');await page.waitForFunction(()=>globalThis.LoginCtrl?.gLoginCtrl?.m_sltPoy);
   await page.evaluate(a=>LoginCtrl.gInst().startLogin(a),role.account);await page.waitForFunction(()=>!!LoginCtrl.gInst().m_curSelectServerData);
   await page.evaluate(()=>LoginCtrl.gInst().connectServer());await page.waitForFunction(()=>!!RoleCtrl.gInst().getRoleInfo()&&HangupCtrl.gInst().m_curStageId>0);
   await page.waitForTimeout(600);await page.evaluate(()=>ViewMgr.gInst().closeExceptPointView({[ViewConst.mainUpUi]:true}));
  };
  const open=async()=>{
   await page.evaluate(()=>{ViewMgr.gInst().closeExceptPointView({[ViewConst.mainUpUi]:true});DailyDungeonCtrl.gInst().openFaSelUi(1);});
   await page.waitForFunction(()=>{const v=ViewMgr.gInst().getViewByName(ViewConst.faSelectUi);return v?.cp11?.numChildren>0&&v.cp11.getChildAt(0).itemData?.id===1071001;});
  };
  const click=()=>page.evaluate(()=>{const list=ViewMgr.gInst().getViewByName(ViewConst.faSelectUi).cp11;for(let i=0;i<list.numChildren;i++){const row=list.getChildAt(i);if(row.itemData?.id===1071001){row.cp7.dispatchEventWith(egret.TouchEvent.TOUCH_TAP,true);return;}}throw Error('Native stage renderer missing');});
  return {role,page,packets,wait,native,ask,login,open,click};
 }
 try{
  clients.push(await client(roles[0]));const a=clients[0];await a.login();clockChanged=true;await a.ask(10110,{cmd:'设服务器时间 2026-10-25 12:00:00'});await a.login();
  clients.push(await client(roles[1]));await clients[1].login();
  for(const [i,c] of clients.entries()){
   await c.ask(11004,{type:7});const before=state(c.role);await c.open();
   const preview=await c.page.evaluate(()=>{const r=ViewMgr.gInst().getViewByName(ViewConst.faSelectUi).cp11.getChildAt(0);return {label:r.cp7.label,first:r.itemData.first_award,award:r.itemData.award};});
   report['preview'+i]=preview;assert.equal(preview.label,'挑 战');
   await c.page.screenshot({path:path.join(output,'0'+i+'-native-challenge.png')});
   await c.click();await c.page.waitForFunction(()=>ViewMgr.gInst().getViewByName(ViewConst.embattleUi)?.cp10&&EmbattleCtrl.gInst().embObj?.itemList?.some(h=>h.heroId===2));
   const formed=await c.ask(14012,{type:16,sign:7});assert.deepEqual(formed.pos_list,[{pos:4,id:2}]);
   await c.page.evaluate(()=>{
    globalThis.__jiuzhouFinishes=[];const m=EntityMgr.gInst(),f=m.finishRoundFight;
    m.finishRoundFight=function(...args){if(this.getIsFighting()&&DailyDungeonCtrl.gInst().gFaId()===1071001){const actor=this.getHeroById(2,1),hp=actor?.getFightAttri('curHp');__jiuzhouFinishes.push({hp:Number(hp?.dataNum??hp??0),exists:!!actor,round:this.m_curRoundIndex});}return f.apply(this,args);};
   });
   const start=c.packets.length;
   assert.equal((await c.native(14010,()=>ViewMgr.gInst().getViewByName(ViewConst.embattleUi).cp10.dispatchEventWith(egret.TouchEvent.TOUCH_TAP,true))).res,1);
   assert.equal((await c.wait(start,11001)).res,1);const battle=await c.wait(start,14002);
   assert.equal(battle.type,13);assert.equal(battle.result,i?0:1);assert.deepEqual(battle.role_list[0].hero_list.map(h=>[h.id,h.pos]),[[2,4]]);
   assert.equal(battle.role_list[1].hero_list.length,6);assert.deepEqual(battle.role_list[1].hero_list.map(h=>h.lev),[110,110,110,120,130,120]);
   const deadline=Date.now()+240000;let last='',progressAt=Date.now(),lastLog=0;
   while(await c.page.evaluate(()=>__jiuzhouFinishes.length<1||EntityMgr.gInst().getIsFighting())){
    const p=await c.page.evaluate(()=>{const m=EntityMgr.gInst();return {round:m.m_curRoundIndex,order:m.m_curFrameParentIndex,sub:m.m_curFrameChildIndex,active:m.getIsFighting()};});
    if(JSON.stringify(p)!==last){last=JSON.stringify(p);progressAt=Date.now();}
    assert.ok(Date.now()<deadline&&Date.now()-progressAt<60000,'Native battle stalled '+last);
    if(Date.now()-lastLog>15000){lastLog=Date.now();console.log(json({role:i,progress:p}));}
    await c.page.waitForTimeout(200);
   }
   const finishes=await c.page.evaluate(()=>__jiuzhouFinishes);assert.equal(finishes.length,1);assert.equal(finishes[0].exists,true);
   report['battle'+i]={result:battle.result,finishes};const after=state(c.role);
   assert.deepEqual(after.formation.pos,{'1':1});assert.deepEqual(after.formation.bySign['7'],{'4':2});
   assert.equal(after.gold,before.gold);assert.equal(after.soul-before.soul,i?0:600);assert.equal(after.items-before.items,i?0:2);
   assert.equal(after.dungeon.todayPass['7']||0,i?0:1);assert.equal(after.daily.tasks['15']?.progress||0,i?0:1);
   assert.equal(after.dungeon.his['1071001']?.count||0,i?0:1);
   await c.page.waitForTimeout(500);await c.page.screenshot({path:path.join(output,'1'+i+'-native-result.png')});
   report.checks.push(i?'Level-one separate Shu team plays real defeat against all six configured enemies: no rewards, clear, success daily or used attempt':'Native challenge and save buttons play the separate Shu team through a real victory; ordinary plus first bonus exactly match native preview; main formation unchanged');
   await c.login();assert.deepEqual(state(c.role),after);
   if(!i){
    await c.open();const start=c.packets.length;await c.click();assert.equal((await c.wait(start,11005)).res,1);
    const swept=state(c.role);assert.equal(swept.soul-after.soul,100);assert.equal(swept.items-after.items,1);assert.equal(swept.gold,after.gold);
    assert.equal(swept.dungeon.todayPass['7'],2);assert.equal(swept.daily.tasks['15'].progress,2);
    assert.equal(c.packets.slice(start).filter(p=>p.cmd===14002).length,0);
    await c.login();assert.deepEqual(state(c.role),swept);
    report.checks.push('Real sweep renderer consumes one shared attempt, grants exactly 100 soul plus one item, costs no gems and persists across native relogin');
   }
  }
  assert.deepEqual(report.errors,[]);assert.deepEqual(report.failedRequests,[]);report.passed=true;
 }catch(e){report.passed=false;report.failure=e.stack||String(e);process.exitCode=1;for(let i=0;i<clients.length;i++)await clients[i].page.screenshot({path:path.join(output,'failure-'+i+'.png')}).catch(()=>{});
 }finally{
  if(clockChanged)try{await clients[0].ask(10110,{cmd:'恢复服务器时间'});report.clockRestored=true;}catch(e){report.clockFailure=String(e);report.passed=false;process.exitCode=1;}
  for(let i=0;i<clients.length;i++)await fs.writeFile(path.join(output,'packets-'+i+'.json'),json(clients[i].packets));
  await fs.writeFile(path.join(output,'report.json'),json(report));await browser.close();console.log(json({output,...report}));
 }
}
main().catch(e=>{console.error(e);process.exitCode=1;});
