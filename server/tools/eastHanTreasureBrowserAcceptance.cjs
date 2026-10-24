const assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path');
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright-core');
async function main(){
 const {Db}=await import('../src/db/db.ts'),{Repo}=await import('../src/db/repo.ts'),{Player}=await import('../src/game/player.ts');
 const {addByLabel,getByLabel}=await import('../src/game/services/wallet.ts'),{addItem,countItem}=await import('../src/game/services/item.ts');
 const {decode,ByteReader}=await import('../src/net/codec.ts');
 const stamp=Date.now(),root=path.resolve(__dirname,'../data/runtime-verification'),output=path.join(root,'east-han-browser-'+stamp);
 await fs.mkdir(output,{recursive:true});
 const report={isolatedFixture:true,checks:[],errors:[],failedRequests:[]},json=v=>JSON.stringify(v,(_,v)=>typeof v==='bigint'?String(v):v,2);
 const withRepo=fn=>{const db=new Db(path.join(root,'game.db'));try{return fn(new Repo(db));}finally{db.close();}};
 const start=Date.parse('2026-10-19T00:00:00+08:00')/1000;
 const roles=withRepo(repo=>[0,1,2].map(i=>{
  const account='east_han_native_'+stamp+'_'+i,a=repo.findOrCreateAccount({account,zoneId:1});
  const p=new Player(repo,repo.createRole({accountId:a.id,zoneId:1,name:'秘宝'+String(stamp).slice(-5)+i,lev:200,career:0,sex:1,realm:0,gold:0}));
  addByLabel(p,'gold',10000);addByLabel(p,'secret',500);addItem(p,1000190,i?1:10);
  if(i)p.set('eastHanTreasure',{start,unique:1018003,total:i===1?29:99,sinceRed:i===1?29:99,sinceOrange:29,freeAt:0,claimed:[],purchases:{}});
  assert.equal(p.flush(true),true);return{account,rid:p.rid};
 }));report.roles=roles;
 const state=role=>withRepo(repo=>{const p=new Player(repo,repo.getRole(role.rid));return{gold:getByLabel(p,'gold'),exp:getByLabel(p,'hero_exp'),points:getByLabel(p,'secret'),tokens:countItem(p,1000190),
   save:repo.loadModule(p.rid,'eastHanTreasure',{}),bag:repo.loadModule(p.rid,'bag',{})};});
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
  await clean();await page.evaluate(()=>SwingGiftCtrl.gInst().showSwingGiftMainUi(26));
  await page.waitForFunction(()=>ViewMgr.gInst().getViewByName(ViewConst.swingGiftMainUi)?.m_pageGroup?.[26]?._dat?.activity_id===2001);
  await clean({swingGiftMainUi:true});
 };
 const click=button=>page.evaluate(button=>ViewMgr.gInst().getViewByName(ViewConst.swingGiftMainUi).m_pageGroup[26][button].dispatchEventWith(egret.TouchEvent.TOUCH_TAP,true),button);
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
  const r=await wait(begin,19056);assert.equal(r.res,1);await reward(name);return r;
 };
 const query=()=>native(19055,()=>MidAutumnActivityCtrl.gInst().send19055(2001));
 let clockChanged=false;
 try{
  await login();clockChanged=true;await ask(10110,{cmd:'设服务器时间 2026-10-23 12:00:00'});await login();await open();
  const initial=state(roles[0]),info=await query();assert.equal(info.status,1);assert.equal(info.unique_id,1018003);assert.equal(info.left_free_times,1);
  await draw('freeBtn1',false,'01-native-free-reward.png');assert.equal(state(roles[0]).gold,initial.gold);assert.equal(state(roles[0]).tokens,10);
  assert.equal(state(roles[0]).exp-initial.exp,5000);assert.equal(state(roles[0]).points-initial.points,1);
  await draw('onceBtn2',false,'02-native-token-ten.png');assert.equal(state(roles[0]).tokens,0);assert.equal(state(roles[0]).gold,initial.gold);
  const before=state(roles[0]);await draw('onceBtn1',true);assert.equal(state(roles[0]).gold,before.gold-220);
  await draw('onceBtn2',true,'03-native-paid-ten.png');assert.equal(state(roles[0]).gold,before.gold-2220);assert.equal(state(roles[0]).save.total,22);
  assert.equal(state(roles[0]).points-initial.points,22);assert.equal(state(roles[0]).exp-initial.exp,110000);
  await page.screenshot({path:path.join(output,'04-native-treasure-page.png')});
  report.checks.push('Native2001/1018003 free,token-ten and220/2000 paid confirmation, full box/reward animations,22 actual draws,exact2220gold/22secret points/110000experience');
  const shopBefore=state(roles[0]);
  await click('shopGp');await page.waitForFunction(()=>ViewMgr.gInst().getViewByName(ViewConst.midAutumnActivityShopMainUi)?.m_pageGroup?.[1]?.shopList?.numChildren>0);
  const shopId=await page.evaluate(()=>{
   const v=ViewMgr.gInst().getViewByName(ViewConst.midAutumnActivityShopMainUi).m_pageGroup[1].shopList.getChildAt(0).m_itemSlotGroup[0];
   const id=v.info.id;v.priceGroup.dispatchEventWith(egret.TouchEvent.TOUCH_TAP,true);return id;
  });
  assert.equal(shopId,603);
  await page.waitForFunction(()=>ViewMgr.gInst().getViewByName(ViewConst.midAutumnActivityShopBatchBuyUi)?.okBtn);
  const buy=await native(19059,()=>ViewMgr.gInst().getViewByName(ViewConst.midAutumnActivityShopBatchBuyUi).okBtn.dispatchEventWith(egret.TouchEvent.TOUCH_TAP,true));
  assert.equal(buy.res,1);assert.equal(buy.num,1);assert.equal(state(roles[0]).points,shopBefore.points-480);
  assert.equal(state(roles[0]).bag.items.filter(r=>r.base_id===9060010).reduce((n,r)=>n+r.num,0),1);
  await clean({midAutumnActivityShopMainUi:true});await page.screenshot({path:path.join(output,'05-native-shop-purchased.png')});
  assert.equal((await native(19059,()=>MidAutumnActivityCtrl.gInst().send19059(603,1))).res,0);
  const durable=state(roles[0]);await login();await open();assert.deepEqual(state(roles[0]),durable);
  const si=await native(19058,()=>MidAutumnActivityCtrl.gInst().send19058());assert.equal(si.buy_list.find(r=>r.shop_id===603).num,1);
  report.checks.push('Native shop item and quantity confirmation buys9060010 for480secret points,exact one item and cap1,duplicate rejected,whole inventory/counters/shop survive relogin');
  for(const index of [1,2]){
   await login(roles[index]);await open();const start=packets.length;await click('freeBtn1');const r=await wait(start,19056);
   assert.equal(r.res,1);const base=r.item_list[0].base_id;assert.equal(Math.floor(base/10000),index===1?904:905);
   if(index===1)assert.equal(r.left_orange_times,30);
   else{assert.equal(r.left_orange_times,30);assert.equal(r.left_red_times,100);}
   assert.equal(state(roles[index]).gold,10000);assert.equal(state(roles[index]).tokens,1);
   await reward(index===1?'06-native-thirtieth-orange.png':'07-native-hundredth-red.png');
   const saved=state(roles[index]);await login(roles[index]);await open();assert.deepEqual(state(roles[index]),saved);
  }
  report.checks.push('Actual native draws30/100 guarantee orange/red bags,reset correct independent counters,do not spend token/gold,full box/reward animations and relogin');
  await login();await ask(10110,{cmd:'设服务器时间 2026-10-24 12:01:00'});await login();await open();assert.equal((await query()).left_free_times,1);
  await draw('freeBtn1');assert.equal(state(roles[0]).save.total,23);
  await ask(10110,{cmd:'设服务器时间 2026-10-23 12:00:00'});await login();await open();assert.equal((await query()).left_free_times,0);
  await ask(10110,{cmd:'设服务器时间 2026-10-26 12:00:00'});await login();await open();assert.equal((await query()).cur_stage,0);
  const next=await native(19058,()=>MidAutumnActivityCtrl.gInst().send19058());assert.ok(next.buy_list.every(r=>r.num===0));
  await draw('freeBtn1');assert.equal(state(roles[0]).save.total,1);assert.equal(state(roles[0]).gold,durable.gold);
  await ask(10110,{cmd:'设服务器时间 2026-10-23 12:00:00'});assert.equal((await query()).status,2);
  assert.equal((await native(19056,()=>MidAutumnActivityCtrl.gInst().send19056(1))).res,0);
  assert.equal((await native(19059,()=>MidAutumnActivityCtrl.gInst().send19059(603,1))).res,0);
  report.checks.push('24hour free,next Monday progress/shop reset and rollback protection verified;no old-term free/claim/shop reuse');
  assert.deepEqual(report.errors,[]);assert.deepEqual(report.failedRequests,[]);report.passed=true;
 }catch(e){report.passed=false;report.failure=e.stack||String(e);process.exitCode=1;await page.screenshot({path:path.join(output,'failure.png')}).catch(()=>{});}
 finally{
  if(clockChanged)try{await ask(10110,{cmd:'恢复服务器时间'});report.clockRestored=true;}catch(e){report.passed=false;report.clockFailure=String(e);process.exitCode=1;}
  await fs.writeFile(path.join(output,'report.json'),json(report));await fs.writeFile(path.join(output,'packets.json'),json(packets));
  await browser.close();console.log(json({output,...report}));
 }
}
main().catch(e=>{console.error(e);process.exitCode=1;});
