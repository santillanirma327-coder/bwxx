const assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path');
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright-core');
async function main(){
 const {Db}=await import('../src/db/db.ts'),{Repo}=await import('../src/db/repo.ts'),{Player}=await import('../src/game/player.ts');
 const {addByLabel,getByLabel}=await import('../src/game/services/wallet.ts'),{addItem,countItem}=await import('../src/game/services/item.ts');
 const {artifactCountOf}=await import('../src/game/modules/artifact.ts'),{decode,ByteReader}=await import('../src/net/codec.ts');
 const stamp=Date.now(),root=path.resolve(__dirname,'../data/runtime-verification'),output=path.join(root,'artifact-pavilion-browser-'+stamp);
 await fs.mkdir(output,{recursive:true});
 const report={isolatedFixture:true,checks:[],errors:[],failedRequests:[]},json=v=>JSON.stringify(v,(_,v)=>typeof v==='bigint'?String(v):v,2);
 const withRepo=fn=>{const db=new Db(path.join(root,'game.db'));try{return fn(new Repo(db));}finally{db.close();}};
 const start=Date.parse('2026-10-19T00:00:00+08:00')/1000;
 const roles=withRepo(repo=>[0,1].map(i=>{
  const account='pavilion_native_'+stamp+'_'+i,a=repo.findOrCreateAccount({account,zoneId:1});
  const p=new Player(repo,repo.createRole({accountId:a.id,zoneId:1,name:'宝阁'+String(stamp).slice(-5)+i,lev:200,career:0,sex:1,realm:0,gold:0}));
  addByLabel(p,'gold',10000);addItem(p,1000270,i?1:10);
  if(i)p.set('artifactPavilion',{start,unique:1036004,total:98,sinceAncient:98,freeAt:0,claimed:[]});
  assert.equal(p.flush(true),true);return{account,rid:p.rid};
 }));report.roles=roles;
 const state=role=>withRepo(repo=>{const p=new Player(repo,repo.getRole(role.rid));return{gold:getByLabel(p,'gold'),stone:getByLabel(p,'knife_stone'),tokens:countItem(p,1000270),
   ancient:artifactCountOf(p,13040040),save:repo.loadModule(p.rid,'artifactPavilion',{}),bag:repo.loadModule(p.rid,'bag',{})};});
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
  await clean();await page.evaluate(()=>SwingGiftCtrl.gInst().showSwingGiftMainUi(27));
  await page.waitForFunction(()=>ViewMgr.gInst().getViewByName(ViewConst.swingGiftMainUi)?.m_pageGroup?.[27]?.info?.unique_id===1036004);
  await clean({swingGiftMainUi:true});
 };
 const click=button=>page.evaluate(button=>ViewMgr.gInst().getViewByName(ViewConst.swingGiftMainUi).m_pageGroup[27][button].dispatchEventWith(egret.TouchEvent.TOUCH_TAP,true),button);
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
  const r=await wait(begin,19072);assert.equal(r.res,1);await reward(name);return r;
 };
 const query=()=>native(19071,()=>DesenoActivityCtrl.gInst().send19071(2503));
 let clockChanged=false;
 try{
  await login();clockChanged=true;await ask(10110,{cmd:'设服务器时间 2026-10-23 12:00:00'});await login();await open();
  const initial=state(roles[0]),info=await query();assert.equal(info.left_free_times,1);assert.equal(info.status,1);assert.equal(info.stage_list.length,5);
  assert.equal(await page.evaluate(()=>ViewMgr.gInst().getViewByName(ViewConst.swingGiftMainUi).m_pageGroup[27].recordBtn.visible),false);
  const free=await draw('freeBtn1',false,'01-real-free-reward.png');assert.equal(free.left_free_times,0);assert.equal(state(roles[0]).gold,initial.gold);assert.equal(state(roles[0]).tokens,10);assert.equal(state(roles[0]).save.total,1);
  const ten=await draw('onceBtn2',false,'02-real-item-ten-reward.png');assert.equal(ten.times,10);assert.equal(state(roles[0]).tokens,0);assert.equal(state(roles[0]).gold,initial.gold);assert.equal(state(roles[0]).save.total,11);
  const cb=state(roles[0]);const cr=await native(19073,()=>ViewMgr.gInst().getViewByName(ViewConst.swingGiftMainUi).m_pageGroup[27].progressAwardGroup0.dispatchEventWith(egret.TouchEvent.TOUCH_TAP,true));
  assert.equal(cr.res,1);assert.equal(cr.stage_list[0].status,2);assert.equal(state(roles[0]).tokens-cb.tokens,2);
  await clean({swingGiftMainUi:true});assert.equal((await native(19073,()=>DesenoActivityCtrl.gInst().send19073(10))).res,0);
  for(let n=0;n<2;n++)await draw('onceBtn1');
  assert.equal(state(roles[0]).tokens,0);const pb=state(roles[0]);
  await draw('onceBtn1',true);assert.equal(state(roles[0]).gold,pb.gold-220);
  await draw('onceBtn2',true);assert.equal(state(roles[0]).gold,pb.gold-2220);assert.equal(state(roles[0]).save.total,24);
  assert.ok(!packets.some(p=>p.cmd===19382),'Legacy payment must not use new chosen-artifact event protocol');
  await clean({swingGiftMainUi:true});await page.screenshot({path:path.join(output,'03-native-pavilion-progress.png')});
  report.checks.push('Native tab27 renders matching real model, free draw/ten tokens, five local stages, 10-stage claim and duplicate rejection; full reward animations; native 220/2000 gold confirmation routes to19072 and costs exactly2220');
  const durable=state(roles[0]);await login();await open();assert.deepEqual(state(roles[0]),durable);assert.equal((await query()).cur_stage,24);
  await login(roles[1]);await open();const pity=await draw('freeBtn1');assert.equal(pity.left_artifact_times,1);
  const begin=packets.length;await click('onceBtn1');const got=await wait(begin,19072);assert.equal(got.res,1);assert.equal(got.left_artifact_times,100);
  assert.deepEqual(got.item_list,[{base_id:13040040,quantity:1}]);assert.equal(state(roles[1]).ancient,1);assert.equal(state(roles[1]).tokens,0);assert.equal(state(roles[1]).gold,10000);
  await page.waitForTimeout(2000);await page.screenshot({path:path.join(output,'04-designated-ancient-result.png')});
  const ancient=state(roles[1]);await login(roles[1]);await open();assert.deepEqual(state(roles[1]),ancient);
  report.checks.push('Second isolated fixture plays draws99/100; actual hundredth draw grants designated 13040040 whole artifact, pity resets100, token/gold/owned instance persist on relogin');
  await login();await ask(10110,{cmd:'设服务器时间 2026-10-24 12:01:00'});await login();await open();assert.equal((await query()).left_free_times,1);
  await draw('freeBtn1');assert.equal(state(roles[0]).gold,durable.gold);assert.equal(state(roles[0]).save.total,25);
  await ask(10110,{cmd:'设服务器时间 2026-10-23 12:00:00'});await login();await open();assert.equal((await query()).left_free_times,0);
  const previous=state(roles[0]);await ask(10110,{cmd:'设服务器时间 2026-10-26 12:00:00'});await login();await open();
  assert.equal((await query()).cur_stage,0);await draw('freeBtn1');assert.equal(state(roles[0]).save.total,1);assert.equal(state(roles[0]).gold,previous.gold);
  await ask(10110,{cmd:'设服务器时间 2026-10-23 12:00:00'});
  assert.equal((await query()).status,2);assert.equal((await native(19072,()=>DesenoActivityCtrl.gInst().send19072(1))).res,0);
  report.checks.push('Cooldown refresh after24h and weekly reset happen only forwards; backwards time cannot reissue free draws or prior event claims');
  assert.deepEqual(report.errors,[]);assert.deepEqual(report.failedRequests,[]);report.passed=true;
 }catch(e){report.passed=false;report.failure=e.stack||String(e);process.exitCode=1;await page.screenshot({path:path.join(output,'failure.png')}).catch(()=>{});}
 finally{
  if(clockChanged)try{await ask(10110,{cmd:'恢复服务器时间'});report.clockRestored=true;}catch(e){report.passed=false;report.clockFailure=String(e);process.exitCode=1;}
  await fs.writeFile(path.join(output,'report.json'),json(report));await fs.writeFile(path.join(output,'packets.json'),json(packets));
  await browser.close();console.log(json({output,...report}));
 }
}
main().catch(e=>{console.error(e);process.exitCode=1;});
