const assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path');
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright-core');
async function main(){
 const {Db}=await import('../src/db/db.ts'),{Repo}=await import('../src/db/repo.ts'),{Player}=await import('../src/game/player.ts');
 const {createHero}=await import('../src/game/modules/hero.ts'),{getDungeonSave}=await import('../src/game/modules/dungeon.ts');
 const {decode,ByteReader}=await import('../src/net/codec.ts');
 const stamp=Date.now(),root=path.resolve(__dirname,'../data/runtime-verification'),output=path.join(root,'tower-continuation-browser-'+stamp);
 await fs.mkdir(output,{recursive:true});
 const report={isolatedFixture:true,account:'tower_continue_'+stamp,checks:[],errors:[],failedRequests:[]};
 const db=new Db(path.join(root,'game.db'));try{
  const repo=new Repo(db),a=repo.findOrCreateAccount({account:report.account,zoneId:1});
  const p=new Player(repo,repo.createRole({accountId:a.id,zoneId:1,name:'续战'+String(stamp).slice(-5),lev:180,career:0,sex:1,realm:0,gold:0}));
  report.rid=p.rid;
  p.set('hero',{heroes:[createHero(101010,1,600,1),createHero(201010,2,600,1)],next_id:3,max_num:100,buy_count:0});
  p.set('formation',{pos:{'1':1,'2':2}});getDungeonSave(p);assert.equal(p.flush(true),true);
 }finally{db.close();}
 const state=()=>{const db=new Db(path.join(root,'game.db'));try{return new Repo(db).loadModule(report.rid,'dungeon',{});}finally{db.close();}};
 const recv=JSON.parse(await fs.readFile(path.join(__dirname,'../data/protocol/recv.json'))),packets=[];
 const browser=await chromium.launch({channel:'msedge',headless:true,args:['--disable-background-timer-throttling','--disable-renderer-backgrounding']});
 const page=await browser.newPage({viewport:{width:900,height:1000}});
 page.on('pageerror',e=>report.errors.push(e.stack||e.message));page.on('requestfailed',r=>report.failedRequests.push(r.url()));
 page.on('response',r=>{if(r.status()>=400)report.failedRequests.push(r.url());});
 page.on('websocket',ws=>ws.on('framereceived',f=>{if(typeof f.payload==='string')return;const b=Buffer.from(f.payload),cmd=b.readUInt16LE(4);if(recv[cmd])packets.push({cmd,data:decode(recv[cmd],new ByteReader(b.subarray(6)))});}));
 const wait=async(start,cmd)=>{const end=Date.now()+25000;while(Date.now()<end){const p=packets.slice(start).find(p=>p.cmd===cmd);if(p)return p.data;await page.waitForTimeout(50);}throw Error('Missing native response '+cmd);};
 const native=async(cmd,fn,args)=>{const start=packets.length;await page.evaluate(fn,args);return wait(start,cmd);};
 const clean=async()=>{await page.waitForTimeout(800);await page.evaluate(()=>ViewMgr.gInst().closeExceptPointView({[ViewConst.mainUpUi]:true}));};
 const login=async()=>{
  await page.goto('http://127.0.0.1:19000/index.html');await page.waitForFunction(()=>globalThis.LoginCtrl?.gLoginCtrl?.m_sltPoy);
  await page.evaluate(account=>LoginCtrl.gInst().startLogin(account),report.account);await page.waitForFunction(()=>!!LoginCtrl.gInst().m_curSelectServerData);
  await page.evaluate(()=>LoginCtrl.gInst().connectServer());await page.waitForFunction(()=>!!RoleCtrl.gInst().getRoleInfo()&&HangupCtrl.gInst().m_curStageId>0);await clean();
 };
 const buff=async(expected)=>{
  await page.waitForFunction(expected=>{
   const v=ViewMgr.gInst().getViewByName(ViewConst.eTBfUi);
   return v?.visible&&v.cp3?.text?.includes(String(expected))&&v.cp2?.numChildren===3;
  },expected);
  const r=packets.findLast(p=>p.cmd===11033).data;assert.equal(r.enter_id,expected);return r;
 };
 try{
  await login();await native(14010,()=>NetMgr.gInst().sendMsg(14010,{type:7,sign:0,list:[{pos:1,id:1},{pos:2,id:2}]}));
  await page.evaluate(()=>{
   globalThis.__towerFinishes=[];
   const mgr=EntityMgr.gInst(),finish=mgr.finishRoundFight;
   mgr.finishRoundFight=function(...args){
    if(this.getIsFighting())__towerFinishes.push({stage:ETCtrl.gInst().fightId,heroes:[1,2].map(id=>{
     const a=this.getHeroById(id,1),hp=a?.getFightAttri('curHp');return{id,hp:Number(hp?.dataNum??hp??0),dead:!a||a.getIsDead()};
    })});return finish.apply(this,args);
   };
  });
  await page.evaluate(()=>ETCtrl.gInst().opEBuffUi(null));await buff(1);
  const begin=packets.length;
  for(const first of [1,6]){
   const offered=await buff(first),before=state();
   await page.waitForTimeout(11000);assert.deepEqual(state(),before,'Leaving bonus selection open must not advance/quit the run');
   const result=await native(11031,()=>{
    const list=ViewMgr.gInst().getViewByName(ViewConst.eTBfUi).cp2;
    list.getChildAt(0).cp2.dispatchEventWith(egret.TouchEvent.TOUCH_TAP,true);
   });assert.equal(result.res,1);assert.equal(result.buff_id,offered.buff_list[0].id);assert.deepEqual(result.ids.map(r=>r.id),Array.from({length:5},(_,i)=>first+i));
   const started=Date.now();let previous='',progressAt=started,lastLog=0;
   while(await page.evaluate(expected=>__towerFinishes.length<expected||EntityMgr.gInst().getIsFighting(),first+4)){
    const c=await page.evaluate(()=>{const m=EntityMgr.gInst();return{stage:ETCtrl.gInst().fightId,round:m.m_curRoundIndex,order:m.m_curFrameParentIndex,sub:m.m_curFrameChildIndex,active:m.getIsFighting()};});
    const cursor=JSON.stringify(c);if(cursor!==previous){previous=cursor;progressAt=Date.now();}
    assert.ok(Date.now()-progressAt<60000,'Native battle stalled '+cursor);
    const actions=packets.slice(begin).filter(p=>p.cmd===14002&&p.data.type===5).reduce((n,p)=>n+p.data.round_list.reduce((m,r)=>m+r.skill_action_list.length,0),0);
    assert.ok(Date.now()-started<Math.max(240000,actions*6500+30000),'Battle action-based timeout');
    if(Date.now()-lastLog>15000){lastLog=Date.now();console.log(JSON.stringify({wave:first,progress:c}));}
    await page.waitForTimeout(250);
   }
   // The native finish callback must open the next choice itself; no manual opEBuffUi here.
   await buff(first+5);report.checks.push('Native five-stage wave '+first+' waits11s at bonus choice and automatically opens next choice '+(first+5));
  }
  const records=packets.slice(begin).filter(p=>p.cmd===14002&&p.data.type===5).map(p=>p.data),saved=state();
  const finishes=await page.evaluate(()=>__towerFinishes);assert.equal(records.length,10);assert.equal(finishes.length,10);
  assert.deepEqual(finishes.map(f=>f.stage),Array.from({length:10},(_,i)=>i+1));
  for(let i=0;i<10;i++)for(const h of finishes[i].heroes){
   const expected=i<9?Number(records[i+1].role_list[0].hero_list.find(v=>Number(v.id)===h.id).hp):Number(saved.endlessRun.hp[h.id]);
   assert.equal(h.hp,expected);assert.equal(h.dead,expected<=0);
  }
  assert.equal(saved.trial.next,11);assert.equal(saved.trial.status,2);
  await page.screenshot({path:path.join(output,'01-automatic-third-bonus.png')});
  await login();await native(11030,()=>ETCtrl.gInst().sd11030());await buff(11);assert.deepEqual(state(),saved);
  report.checks.push('All ten stages play fully with native final HP/death matching next recorded entry or durable life; next11 survives relogin');
  assert.deepEqual(report.errors,[]);assert.deepEqual(report.failedRequests,[]);report.passed=true;
 }catch(e){report.passed=false;report.failure=e.stack||String(e);process.exitCode=1;await page.screenshot({path:path.join(output,'failure.png')}).catch(()=>{});}
 finally{await fs.writeFile(path.join(output,'report.json'),JSON.stringify(report,null,2));await fs.writeFile(path.join(output,'packets.json'),JSON.stringify(packets,(_,v)=>typeof v==='bigint'?String(v):v,2));await browser.close();console.log(JSON.stringify({output,...report},null,2));}
}
main().catch(e=>{console.error(e);process.exitCode=1;});
