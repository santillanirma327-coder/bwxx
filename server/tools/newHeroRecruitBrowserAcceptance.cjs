const assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path');
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright-core');
async function main(){
 const {Db}=await import('../src/db/db.ts'),{Repo}=await import('../src/db/repo.ts'),{Player}=await import('../src/game/player.ts');
 const {addByLabel,getByLabel}=await import('../src/game/services/wallet.ts'),{addItem,countItem}=await import('../src/game/services/item.ts');
 const {getHeroes}=await import('../src/game/modules/hero.ts'),{decode,ByteReader}=await import('../src/net/codec.ts');
 const stamp=Date.now(),root=path.resolve(__dirname,'../data/runtime-verification'),output=path.join(root,'new-hero-browser-'+stamp);
 await fs.mkdir(output,{recursive:true});
 const report={isolatedFixture:true,checks:[],errors:[],failedRequests:[]},json=v=>JSON.stringify(v,(_,v)=>typeof v==='bigint'?String(v):v,2);
 const withRepo=fn=>{const db=new Db(path.join(root,'game.db'));try{return fn(new Repo(db));}finally{db.close();}};
 const start=Date.parse('2026-10-19T00:00:00+08:00')/1000;
 const roles=withRepo(repo=>[0,1].map(i=>{
  const account='new_hero_native_'+stamp+'_'+i,a=repo.findOrCreateAccount({account,zoneId:1});
  const p=new Player(repo,repo.createRole({accountId:a.id,zoneId:1,name:'新将'+String(stamp).slice(-5)+i,lev:200,career:0,sex:1,realm:0,gold:0}));
  addByLabel(p,'gold',10000);addItem(p,1000290,i?1:10);
  if(i)p.set('newHeroRecruit',{start,unique:1052005,total:99,sinceUp:99,freeAt:0,claimed:[]});
  assert.equal(p.flush(true),true);return{account,rid:p.rid};
 }));report.roles=roles;
 const state=role=>withRepo(repo=>{const p=new Player(repo,repo.getRole(role.rid));return{gold:getByLabel(p,'gold'),exp:getByLabel(p,'hero_exp'),tokens:countItem(p,1000290),
  upFragments:countItem(p,105150),heroes:getHeroes(p).heroes,save:repo.loadModule(p.rid,'newHeroRecruit',{}),bag:repo.loadModule(p.rid,'bag',{})};});
 const recv=JSON.parse(await fs.readFile(path.join(__dirname,'../data/protocol/recv.json'))),packets=[];
 const browser=await chromium.launch({channel:'msedge',headless:true,args:['--disable-background-timer-throttling','--disable-renderer-backgrounding']});
 const page=await browser.newPage({viewport:{width:900,height:1000}});
 page.on('pageerror',e=>report.errors.push(e.stack||e.message));page.on('requestfailed',r=>report.failedRequests.push(r.url()));
 page.on('response',r=>{if(r.status()>=400)report.failedRequests.push(r.url());});
 page.on('websocket',ws=>ws.on('framereceived',f=>{if(typeof f.payload==='string')return;const b=Buffer.from(f.payload),cmd=b.readUInt16LE(4);if(recv[cmd])packets.push({cmd,data:decode(recv[cmd],new ByteReader(b.subarray(6)))});}));
 const wait=async(start,cmd)=>{const end=Date.now()+25000;while(Date.now()<end){const p=packets.slice(start).find(p=>p.cmd===cmd);if(p)return p.data;await page.waitForTimeout(50);}throw Error('Missing native response '+cmd);};
 const native=async(cmd,fn,args)=>{const start=packets.length;await page.evaluate(fn,args);return wait(start,cmd);};
 const ask=(cmd,data={})=>native(cmd,({cmd,data})=>NetMgr.gInst().sendMsg(cmd,data),{cmd,data});
 const clean=async(keep={})=>{await page.waitForTimeout(650);await page.evaluate(keep=>ViewMgr.gInst().closeExceptPointView({[ViewConst.mainUpUi]:true,...keep}),keep);};
 const login=async(role=roles[0])=>{
  await page.goto('http://127.0.0.1:19000/index.html');await page.waitForFunction(()=>globalThis.LoginCtrl?.gLoginCtrl?.m_sltPoy);
  await page.evaluate(account=>LoginCtrl.gInst().startLogin(account),role.account);await page.waitForFunction(()=>!!LoginCtrl.gInst().m_curSelectServerData);
  await page.evaluate(()=>LoginCtrl.gInst().connectServer());await page.waitForFunction(()=>!!RoleCtrl.gInst().getRoleInfo()&&HangupCtrl.gInst().m_curStageId>0);await clean();
 };
 const open=async()=>{
  await clean();await page.evaluate(()=>{
   if(!globalThis.__newHeroDiagnostic){globalThis.__newHeroDiagnostic=[];const fn=SwingGiftMainUi.prototype.childrenCreated;
    SwingGiftMainUi.prototype.childrenCreated=function(){try{return fn.apply(this,arguments);}catch(e){globalThis.__newHeroDiagnostic.push(e.stack||String(e));throw e;}};
   }
   SwingGiftCtrl.gInst().showSwingGiftMainUi(33);
  });
  await page.waitForFunction(()=>ViewMgr.gInst().getViewByName(ViewConst.swingGiftMainUi)?.m_pageGroup?.[33]?.m_curModel?.scmd19078Data?.activity_id===2801).catch(async e=>{
   report.pageTrace=await page.evaluate(()=>{const v=ViewMgr.gInst().getViewByName(ViewConst.swingGiftMainUi);return{diagnostics:globalThis.__newHeroDiagnostic,select:v?.select_index,keys:Object.keys(v?.m_pageGroup||{}),tab33:SwingGiftConst.tabType.tab_type33,pageClass:v?.m_pageGroup?.[33]?.__class__,model:SwingGiftCtrl.gInst().getCurlModel().scmd19078Data,viewName:ViewConst.swingGiftMainUi};});throw e;
  });
  await clean({swingGiftMainUi:true});
 };
 const click=button=>page.evaluate(button=>ViewMgr.gInst().getViewByName(ViewConst.swingGiftMainUi).m_pageGroup[33][button].dispatchEventWith(egret.TouchEvent.TOUCH_TAP,true),button);
 const reward=async(name)=>{
  await page.waitForFunction(()=>{
   const v=ViewMgr.gInst().getViewByName(ViewConst.backpackGetAwardTipsUi);
   return v?.group?.scaleY===1&&v.itemList?.length>0&&v.index===v.itemList.length&&v.itemList.every(i=>i.visible&&i.nameLabel?.text);
  });
  if(name)await page.screenshot({path:path.join(output,name)});
  await page.evaluate(()=>ViewMgr.gInst().getViewByName(ViewConst.backpackGetAwardTipsUi).closeGetAwardUi());
  await clean({swingGiftMainUi:true});
 };
 const draw=async(button,paid=false,name)=>{
  const begin=packets.length;await click(button);
  if(paid){await page.waitForFunction(()=>ViewMgr.gInst().getViewByName(ViewConst.recruitTipsUi)?.confirmBtn);
   await page.evaluate(()=>ViewMgr.gInst().getViewByName(ViewConst.recruitTipsUi).confirmBtn.dispatchEventWith(egret.TouchEvent.TOUCH_TAP,true));}
  const r=await wait(begin,19079);assert.equal(r.res,1);assert.deepEqual(r.hero_list,[]);await reward(name);return r;
 };
 const query=()=>native(19078,()=>SwingGiftCtrl.gInst().send19078(2801));
 let clockChanged=false;
 try{
  await login();clockChanged=true;await ask(10110,{cmd:'设服务器时间 2026-10-23 12:00:00'});await login();await open();
  const initial=state(roles[0]),info=await query();assert.equal(info.status,1);assert.equal(info.unique_id,1052005);assert.equal(info.left_free_times,1);
  assert.equal(await page.evaluate(()=>ViewMgr.gInst().getViewByName(ViewConst.swingGiftMainUi).m_pageGroup[33].recordBtn.visible),false);
  await draw('freeBtn1',false,'01-native-free-items.png');assert.equal(state(roles[0]).gold,initial.gold);assert.equal(state(roles[0]).tokens,10);
  assert.equal(state(roles[0]).exp-initial.exp,5000);assert.deepEqual(state(roles[0]).heroes,initial.heroes);
  await draw('onceBtn2',false,'02-native-token-ten.png');assert.equal(state(roles[0]).tokens,0);assert.equal(state(roles[0]).gold,initial.gold);
  const claim=await native(19080,()=>ViewMgr.gInst().getViewByName(ViewConst.swingGiftMainUi).m_pageGroup[33].stageGroup.dispatchEventWith(egret.TouchEvent.TOUCH_TAP,true));
  assert.equal(claim.res,1);assert.equal(claim.stage_list[0].status,2);assert.equal(state(roles[0]).tokens,2);
  await clean({swingGiftMainUi:true});assert.equal((await native(19080,()=>SwingGiftCtrl.gInst().send19080(10))).res,0);
  for(let n=0;n<2;n++)await draw('onceBtn1');
  const before=state(roles[0]);await draw('onceBtn1',true);assert.equal(state(roles[0]).gold,before.gold-250);
  await draw('onceBtn2',true,'03-native-paid-ten.png');assert.equal(state(roles[0]).gold,before.gold-2750);assert.equal(state(roles[0]).save.total,24);
  assert.equal(state(roles[0]).exp-initial.exp,120000);assert.deepEqual(state(roles[0]).heroes,initial.heroes);assert.equal((await query()).gold_times,11);
  await page.screenshot({path:path.join(output,'04-native-new-hero-page.png')});
  report.checks.push('Native2801/1052005 free,10tokens,stage10claim2tokens/duplicate refusal,token singles and250/2500confirmations;24 actual draws/2750gold/120000exp;all item animations,no whole hero');
  const durable=state(roles[0]);await login();await open();assert.deepEqual(state(roles[0]),durable);assert.equal((await query()).gold_times,11);
  await login(roles[1]);await open();const pityBefore=state(roles[1]);const r=await draw('freeBtn1',false,'05-native-hundredth-up-fragments.png');
  assert.equal(r.cur_stage,100);assert.equal(r.left_up_times,100);assert.equal(r.gold_times,0);
  const pity=state(roles[1]);assert.equal(pity.upFragments-pityBefore.upFragments,50);assert.deepEqual(pity.heroes,pityBefore.heroes);assert.equal(pity.gold,10000);assert.equal(pity.tokens,1);
  await login(roles[1]);await open();assert.deepEqual(state(roles[1]),pity);
  report.checks.push('Actual100th native draw yields50LiDian fragments,resets100,no hero instance,free/token/gold counters and relogin precisely verified');
  await login();await ask(10110,{cmd:'设服务器时间 2026-10-24 12:01:00'});await login();await open();assert.equal((await query()).left_free_times,1);assert.equal((await query()).gold_times,0);
  await draw('freeBtn1');assert.equal(state(roles[0]).save.total,25);assert.equal(state(roles[0]).gold,durable.gold);
  await ask(10110,{cmd:'设服务器时间 2026-10-23 12:00:00'});await login();await open();assert.equal((await query()).left_free_times,0);
  await ask(10110,{cmd:'设服务器时间 2026-10-26 12:00:00'});await login();await open();assert.equal((await query()).cur_stage,0);
  await draw('freeBtn1');assert.equal(state(roles[0]).save.total,1);assert.equal(state(roles[0]).gold,durable.gold);
  await ask(10110,{cmd:'设服务器时间 2026-10-23 12:00:00'});assert.equal((await query()).status,2);assert.equal((await native(19079,()=>SwingGiftCtrl.gInst().send19079(1))).res,0);
  report.checks.push('24hour free,daily gold reset,next Monday template/progress reset,rollback cannot reclaim previous free/event');
  assert.deepEqual(report.errors,[]);assert.deepEqual(report.failedRequests,[]);report.passed=true;
 }catch(e){report.passed=false;report.failure=e.stack||String(e);process.exitCode=1;await page.screenshot({path:path.join(output,'failure.png')}).catch(()=>{});}
 finally{
  if(clockChanged)try{await ask(10110,{cmd:'恢复服务器时间'});report.clockRestored=true;}catch(e){report.passed=false;report.clockFailure=String(e);process.exitCode=1;}
  await fs.writeFile(path.join(output,'report.json'),json(report));await fs.writeFile(path.join(output,'packets.json'),json(packets));
  await browser.close();console.log(json({output,...report}));
 }
}
main().catch(e=>{console.error(e);process.exitCode=1;});
