// Local isolated fixture; real dispatch/selection buttons and unmodified native battle playback.
const assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path');
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright-core');
async function main(){
 const {Db}=await import('../src/db/db.ts'),{Repo}=await import('../src/db/repo.ts'),{Player}=await import('../src/game/player.ts');
 const {createHero}=await import('../src/game/modules/hero.ts'),{decode,ByteReader}=await import('../src/net/codec.ts');
 const stamp=Date.now(),root=path.resolve(__dirname,'../data/runtime-verification'),output=path.join(root,'help-browser-'+stamp),dbFile=path.join(root,'game.db');
 await fs.mkdir(output,{recursive:true});const report={isolatedFixture:true,dbFile,checks:[],errors:[],failedRequests:[]};
 const json=v=>JSON.stringify(v,(_,v)=>typeof v==='bigint'?String(v):v,2);
 const withRepo=fn=>{const db=new Db(dbFile);try{return fn(new Repo(db));}finally{db.close();}};
 const roles=withRepo(repo=>{
  const roles=[0,1].map(i=>{const account='support_native_'+stamp+'_'+i,a=repo.findOrCreateAccount({account,zoneId:1});
   const p=new Player(repo,repo.createRole({accountId:a.id,zoneId:1,name:'援军'+String(stamp).slice(-5)+i,lev:200,career:0,sex:1,realm:0,gold:1000}));
   p.set('hero',{heroes:[createHero(i?201010:101010,1,600,1)],next_id:2,max_num:100,buy_count:0});p.set('formation',{pos:{'1':1}});assert.equal(p.flush(true),true);return {account,rid:p.rid,name:p.name};});
  const state=JSON.parse(repo.getGlobal('friend:1')||'{"day":"2026-10-23","users":{}}');
  roles.forEach((r,i)=>state.users[r.rid]={friends:[roles[1-i].rid],blocked:[],requests:[],given:[],accepted:[],inbox:[],signature:''});repo.setGlobal('friend:1',JSON.stringify(state));return roles;
 });report.roles=roles;
 const state=()=>withRepo(repo=>repo.loadModule(roles[0].rid,'dungeon',{}));
 const schemas=JSON.parse(await fs.readFile(path.join(__dirname,'../data/protocol/recv.json')));
 const browser=await chromium.launch({channel:'msedge',headless:true,args:['--disable-background-timer-throttling','--disable-renderer-backgrounding']}),clients=[];
 async function client(role){
  const page=await browser.newPage({viewport:{width:900,height:1000}}),packets=[];
  page.on('pageerror',e=>report.errors.push(e.stack||e.message));page.on('requestfailed',r=>report.failedRequests.push({url:r.url(),error:r.failure()?.errorText}));
  page.on('response',r=>{if(r.status()>=400)report.failedRequests.push({url:r.url(),status:r.status()});});
  page.on('websocket',ws=>ws.on('framereceived',f=>{if(typeof f.payload==='string')return;const b=Buffer.from(f.payload),cmd=b.readUInt16LE(4);if(schemas[cmd])packets.push({cmd,data:decode(schemas[cmd],new ByteReader(b.subarray(6)))});}));
  const wait=async(start,cmd)=>{const until=Date.now()+20000;while(Date.now()<until){const p=packets.slice(start).find(p=>p.cmd===cmd);if(p)return p.data;await page.waitForTimeout(40);}throw Error('Missing response '+cmd);};
  const native=async(cmd,fn,args)=>{const start=packets.length;await page.evaluate(fn,args);return wait(start,cmd);};
  const ask=(cmd,payload={})=>native(cmd,({cmd,payload})=>NetMgr.gInst().sendMsg(cmd,payload),{cmd,payload});
  const login=async()=>{await page.goto('http://127.0.0.1:19000/index.html');await page.waitForFunction(()=>globalThis.LoginCtrl?.gLoginCtrl?.m_sltPoy);await page.evaluate(a=>LoginCtrl.gInst().startLogin(a),role.account);
   await page.waitForFunction(()=>!!LoginCtrl.gInst().m_curSelectServerData);await page.evaluate(()=>LoginCtrl.gInst().connectServer());await page.waitForFunction(()=>!!RoleCtrl.gInst().getRoleInfo()&&HangupCtrl.gInst().m_curStageId>0);
   await page.waitForTimeout(600);await page.evaluate(()=>ViewMgr.gInst().closeExceptPointView({[ViewConst.mainUpUi]:true}));};
  const open=async(tab)=>{await page.evaluate(()=>ETCtrl.gInst().opEThelpSysUi());await page.waitForFunction(()=>ViewMgr.gInst().getViewByName(ViewConst.eTHelpSys)?.tabList?.length===2);
   await page.evaluate(tab=>{const v=ViewMgr.gInst().getViewByName(ViewConst.eTHelpSys);v.cp3.getChildByName('itemGroup'+(tab+1)).dispatchEventWith(egret.TouchEvent.TOUCH_TAP,true);},tab);await page.waitForTimeout(500);};
  return {page,packets,wait,native,ask,login,open};
 }
 try{
  clients.push(await client(roles[0]),await client(roles[1]));const [a,b]=clients;await a.login();await b.login();
  await b.open(1);await b.page.waitForFunction(()=>ViewMgr.gInst().getViewByName(ViewConst.eTHelpSys)?.pgObjs[1]?.cp8?.numChildren===1);
  assert.equal((await b.native(14021,()=>ViewMgr.gInst().getViewByName(ViewConst.eTHelpSys).pgObjs[1].cp8.getChildAt(0).cp3.dispatchEventWith(egret.TouchEvent.TOUCH_TAP,true))).res,1);
  const dispatched=await b.ask(14020,{type:1});assert.equal(dispatched.public_list.length,1);assert.equal(dispatched.public_list[0].id,1);
  report.checks.push('Real dispatch renderer button accepts the strongest hero in the main formation; public_list contains exactly that dispatch');
  await a.open(0);await a.page.waitForFunction(()=>ViewMgr.gInst().getViewByName(ViewConst.eTHelpSys)?.pgObjs[0]?.cp1?.numChildren===1);
  assert.equal((await a.native(14022,()=>ViewMgr.gInst().getViewByName(ViewConst.eTHelpSys).pgObjs[0].cp1.getChildAt(0).cp3.dispatchEventWith(egret.TouchEvent.TOUCH_TAP,true))).res,1);
  const list=await a.ask(14020,{type:1});assert.equal(list.select_list.length,1);assert.equal(Number(list.select_list[0].role_id),roles[1].rid);assert.deepEqual(list.friend_list,[]);
  await a.page.screenshot({path:path.join(output,'01-friend-selected.png')});report.checks.push('Real friend selection button and the native selected list retain the donor role and duplicate source hero ID');
  await a.page.evaluate(()=>{ETCtrl.gInst().clsEThelpSysUi();ETCtrl.gInst().sd11030(1);EmbattleCtrl.gInst().openEmbattle(EmbattleConst.embattleType.trial);});
  await a.page.waitForFunction(()=>ViewMgr.gInst().getViewByName(ViewConst.embattleUi)?.cp10);
  // Use the native available hero list and its selection method, then the real challenge button.
  await a.page.evaluate(()=>{const c=EmbattleCtrl.gInst(),friend=c.m_help_list[0];if(!friend)throw Error('Native friend candidate missing');c.addEmbattleById(friend,true,6);});
  await a.page.waitForTimeout(300);
  const entered=await a.native(11033,()=>ViewMgr.gInst().getViewByName(ViewConst.embattleUi).cp10.dispatchEventWith(egret.TouchEvent.TOUCH_TAP,true));
  assert.equal(entered.hero_list.length,2);const foreign=entered.hero_list.find(h=>h.id!==1);assert.equal(foreign.id,2147483647);report.foreign=foreign;
  await a.page.waitForFunction(()=>ViewMgr.gInst().getViewByName(ViewConst.eTBfUi)?.cp2?.numChildren===3);
  await a.page.evaluate(()=>{globalThis.__supportFinishes=[];const m=EntityMgr.gInst(),f=m.finishRoundFight;m.finishRoundFight=function(...args){if(this.getIsFighting())__supportFinishes.push({stage:ETCtrl.gInst().fightId,heroes:[1,2147483647].map(id=>{const a=this.getHeroById(id,1),h=a?.getFightAttri('curHp');return {id,hp:Number(h?.dataNum??h??0),exists:!!a};})});return f.apply(this,args);};});
  const start=a.packets.length;const challenge=await a.native(11031,()=>ViewMgr.gInst().getViewByName(ViewConst.eTBfUi).cp2.getChildAt(0).cp2.dispatchEventWith(egret.TouchEvent.TOUCH_TAP,true));
  assert.equal(challenge.res,1);assert.equal(challenge.is_win,1);await a.page.waitForFunction(()=>EntityMgr.gInst().getIsFighting());
  await a.page.screenshot({path:path.join(output,'02-real-support-battle.png')});
  await b.page.waitForFunction(()=>EmailCtrl.gInst().mailDat.list.some(m=>m.sub==='好友支援奖励'));
  await b.page.evaluate(()=>{ETCtrl.gInst().clsEThelpSysUi();EmailCtrl.gInst().openElUi();});
  await b.page.waitForFunction(()=>ViewMgr.gInst().getViewByName(ViewConst.emailUi)?.cp9?.numChildren>0);
  const read=await b.native(16002,()=>{const list=ViewMgr.gInst().getViewByName(ViewConst.emailUi).cp9;for(let i=0;i<list.numChildren;i++){const row=list.getChildAt(i);if(row.data.sub==='好友支援奖励'){row.cp0.dispatchEventWith(egret.TouchEvent.TOUCH_TAP,true);return;}}throw Error('Support mail row missing');});
  assert.equal(read.code,1);assert.equal(await b.page.evaluate(()=>RoleCtrl.gInst().getRoleInfo().energy),0);
  await b.page.waitForFunction(()=>ViewMgr.gInst().getViewByName(ViewConst.emailInfoUi)?.cp18?.visible);
  assert.equal((await b.native(16004,()=>ViewMgr.gInst().getViewByName(ViewConst.emailInfoUi).cp18.dispatchEventWith(egret.TouchEvent.TOUCH_TAP,true))).code,1);
  await b.page.waitForFunction(()=>RoleCtrl.gInst().getRoleInfo().energy===10&&EmailCtrl.gInst().mailDat.list.find(m=>m.sub==='好友支援奖励').fjStatus===1);
  assert.equal(withRepo(repo=>repo.loadModule(roles[1].rid,'wallet',{})).res['-26'],10);
  await b.page.screenshot({path:path.join(output,'04-donor-mail-claimed.png')});
  const used=await a.ask(14020,{type:1});assert.equal(used.use_list.length,1);assert.equal(Number(used.use_list[0].role_id),roles[1].rid);assert.deepEqual(used.select_list,[]);
  report.checks.push('Live donor mailbox receives the support reward; real row read leaves currency unchanged; real single-claim button grants exactly 10 provisional points and updates claimed state; borrower used_list records the donor');
  const playback=Date.now();let lastCursor='',lastProgress=Date.now(),lastLog=0;
  while(await a.page.evaluate(()=>__supportFinishes.length<5||EntityMgr.gInst().getIsFighting())){
   const progress=await a.page.evaluate(()=>{const m=EntityMgr.gInst();return {stage:ETCtrl.gInst().fightId,round:m.m_curRoundIndex,order:m.m_curFrameParentIndex,sub:m.m_curFrameChildIndex,active:m.getIsFighting()};});
   const cursor=JSON.stringify(progress);if(cursor!==lastCursor){lastCursor=cursor;lastProgress=Date.now();}assert.ok(Date.now()-lastProgress<60000,'Native support battle stuck '+cursor);assert.ok(Date.now()-playback<300000,'Native support playback exceeded budget');
   if(Date.now()-lastLog>15000){lastLog=Date.now();console.log(JSON.stringify({progress,elapsed:Date.now()-playback}));}await a.page.waitForTimeout(250);
  }
  const records=a.packets.slice(start).filter(p=>p.cmd===14002&&p.data.type===5).map(p=>p.data);assert.equal(records.length,5);
  const settled=state();report.finishes=await a.page.evaluate(()=>__supportFinishes);assert.equal(report.finishes.length,5);
  for(let i=0;i<5;i++)for(const hero of report.finishes[i].heroes){assert.equal(hero.exists,true);const next=records[i+1]?.role_list[0].hero_list.find(h=>h.id===hero.id);assert.equal(hero.hp,next?Number(next.hp):settled.endlessRun.hp[hero.id]);}
  assert.equal(settled.endlessRun.support.roleId,roles[1].rid);assert.equal(settled.endlessRun.support.sourceHeroId,1);
  const daily=await a.ask(30501);assert.equal(daily.task_list.find(t=>t.task_id===9).progress,1);assert.equal(daily.task_list.find(t=>t.task_id===6).progress,0);
  report.checks.push('Real formation challenge and bonus buttons start five complete native battles; both same-ID source heroes exist separately and native final HP equals each next server snapshot');
  await b.page.close();await a.login();const formed=await a.ask(14012,{type:7,sign:0});assert.equal(formed.assist_list.length,1);assert.equal(Number(formed.assist_list[0].role_id),roles[1].rid);assert.equal(formed.assist_list[0].id,1);
  assert.equal(formed.hp_list.find(h=>Number(h.rid)===roles[1].rid).id,1);
  await a.page.evaluate(()=>EmbattleCtrl.gInst().openEmbattle(EmbattleConst.embattleType.trial));await a.page.waitForFunction(()=>EmbattleCtrl.gInst().embObj?.itemList?.length===2);
  const saved=await a.page.evaluate(()=>EmbattleCtrl.gInst().embObj.itemList.map(h=>({id:h.heroId,pos:h.index,role:Number(h.hero_data.role_id.dataNum)})));assert.equal(saved.filter(h=>h.role===roles[1].rid).length,1);
  await a.page.screenshot({path:path.join(output,'03-relogin-support-formation.png')});
  assert.deepEqual(state(),settled);report.checks.push('Donor offline and borrower native relogin preserve frozen support, exact life, source identity and visible formation');
  assert.deepEqual(report.errors,[]);assert.deepEqual(report.failedRequests,[]);report.passed=true;
 }catch(e){report.passed=false;report.failure=e.stack||String(e);process.exitCode=1;for(let i=0;i<clients.length;i++)if(!clients[i].page.isClosed())await clients[i].page.screenshot({path:path.join(output,'failure-'+i+'.png')}).catch(()=>{});
 }finally{for(let i=0;i<clients.length;i++)await fs.writeFile(path.join(output,'packets-'+i+'.json'),json(clients[i].packets));await fs.writeFile(path.join(output,'report.json'),json(report));await browser.close();console.log(json({output,...report}));}
}
main().catch(e=>{console.error(e);process.exitCode=1;});
