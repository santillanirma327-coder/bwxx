// Native ordinary equipment and seal composition, exact wallet/bag settlement and cold login.
const assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path');
const {chromium,settings}=require('./browserRuntime.cjs');
async function main(){
 const rt=settings();assert.ok(rt.dbFile.replaceAll('\\','/').includes('/runtime-verification/ordinary-crafting/'));
 const {Db}=await import('../src/db/db.ts'),{Repo}=await import('../src/db/repo.ts'),{Player}=await import('../src/game/player.ts');
 const {GameData}=await import('../src/data/configLoader.ts'),{createHero}=await import('../src/game/modules/hero.ts');
 const {addItem,addEquipItem,countItem}=await import('../src/game/services/item.ts'),{addRes,getByLabel}=await import('../src/game/services/wallet.ts'),{RES_ATTR}=await import('../src/game/services/attrs.ts');
 const {decode,ByteReader}=await import('../src/net/codec.ts');const recv=JSON.parse(await fs.readFile(path.join(__dirname,'../data/protocol/recv.json'))),data=new GameData(path.join(__dirname,'../data/config'));
 const rows=Object.entries(data.sheet('comb_data','1')),gold=rows.find(([,r])=>r.type1===5&&r.type2===1),seal=rows.find(([,r])=>r.type2===2);
 const stamp=Date.now(),output=path.join(rt.outputRoot,'ordinary-crafting-browser-'+stamp);await fs.mkdir(output,{recursive:true});
 const dbCall=fn=>{const db=new Db(rt.dbFile);try{return fn(new Repo(db),db)}finally{db.close()}};
 const roles=dbCall(repo=>[null,gold,seal].map((recipe,i)=>{const account='ordinary_craft_'+stamp+'_'+i,a=repo.findOrCreateAccount({account,zoneId:1}),p=new Player(repo,repo.createRole({accountId:a.id,zoneId:1,name:'合成'+String(stamp).slice(-4)+i,lev:i===2?75:150,career:0,sex:1,realm:1,gold:0}));
  p.set('hero',{heroes:[createHero(105010,1,1,1)],next_id:2,max_num:100,buy_count:0});p.set('formation',{pos:{1:1}});addRes(p,RES_ATTR.coin,100000000);
  if(recipe)for(const d of Object.values(recipe[1].loss))addItem(p,d.base_id,d.num);else{addItem(p,5001010,12);addEquipItem(p,5002010,[],10);}
  assert.ok(p.flush(true));return{account,rid:p.rid};}));
 const state=i=>dbCall(repo=>{const p=new Player(repo,repo.getRole(roles[i].rid));return{bag:p.read('bag'),wallet:p.read('wallet')}});
 const coin=i=>dbCall(repo=>getByLabel(new Player(repo,repo.getRole(roles[i].rid)),'coin'));
 const count=(i,bid)=>dbCall(repo=>countItem(new Player(repo,repo.getRole(roles[i].rid)),bid));
 const report={origin:rt.origin,roles,checks:[],errors:[],nativeErrors:[],failedRequests:[],packets:[]};const browser=await chromium.launch({headless:true});let page;
 const wait=async(start,cmd)=>{for(let n=0;n<400;n++){const p=report.packets.slice(start).find(p=>p.cmd===cmd);if(p)return p.data;await page.waitForTimeout(50)}throw Error('Missing '+cmd)};
 const ask=async(cmd,payload)=>{const start=report.packets.length;await page.evaluate(({cmd,payload})=>NetMgr.gInst().sendMsg(cmd,payload),{cmd,payload});return wait(start,cmd)};
 const tidy=()=>page.evaluate(()=>ViewMgr.gInst().closeExceptPointView({[ViewConst.mainUpUi]:true,[ViewConst.combSystemUi]:true}));
 async function login(i){if(page){report.nativeErrors.push(...await page.evaluate(()=>globalThis.__craftErrors??[]));await page.close()}
  page=await browser.newPage({viewport:{width:900,height:1000}});page.on('pageerror',e=>report.errors.push(e.stack||e.message));page.on('requestfailed',r=>report.failedRequests.push({url:r.url(),error:r.failure()?.errorText}));page.on('response',r=>{if(r.status()>=400)report.failedRequests.push({url:r.url(),status:r.status()})});
  page.on('websocket',ws=>{assert.equal(new URL(ws.url()).port,process.env.WS_PORT||'19191');ws.on('framereceived',f=>{if(typeof f.payload==='string')return;const b=Buffer.from(f.payload),cmd=b.readUInt16LE(4);if([17050,17052,17053,17021,17000,12011].includes(cmd))report.packets.push({cmd,data:decode(recv[cmd],new ByteReader(b.subarray(6)))})})});
  await page.goto(rt.origin+'/index.html');await page.waitForFunction(()=>globalThis.LoginCtrl?.gLoginCtrl?.m_sltPoy);await page.evaluate(a=>LoginCtrl.gInst().startLogin(a),roles[i].account);await page.waitForFunction(()=>!!LoginCtrl.gInst().m_curSelectServerData);await page.evaluate(()=>LoginCtrl.gInst().connectServer());await page.waitForFunction(()=>!!RoleCtrl.gInst().getRoleInfo()&&HangupCtrl.gInst().m_curStageId>0);
  await page.evaluate(()=>{globalThis.__craftErrors=[];const n=NetMgr.gInst(),send=n.dispatchEvent;n.dispatchEvent=function(e){try{return send.apply(this,arguments)}catch(error){__craftErrors.push(error.stack||String(error));throw error}};ViewMgr.gInst().closeExceptPointView({[ViewConst.mainUpUi]:true})});
 }
 const open=async()=>{await page.evaluate(()=>CombCtrl.gInst().openCombUi());await page.waitForFunction(()=>{const v=ViewMgr.gInst().getViewByName(ViewConst.combSystemUi);return v?.visible&&v.pageGroup?.[0]?.hechengBtn&&v.pageGroup[0].listCol2?.length>0});};
 const visibleRewards=async expected=>{await page.waitForFunction(n=>{const v=ViewMgr.gInst().getViewByName(ViewConst.backpackGetAwardTipsUi);return v?.visible&&v.itemDataGroup?.length===n&&v.itemList?.length===n&&v.index===n&&v.itemList.every(i=>i.visible)},expected.length);assert.deepEqual(await page.evaluate(()=>ViewMgr.gInst().getViewByName(ViewConst.backpackGetAwardTipsUi).itemDataGroup.map(i=>({base_id:i.base_id,num:i.num}))),expected);await page.waitForTimeout(650)};
 const shot=async name=>{await page.waitForTimeout(650);await page.screenshot({path:path.join(output,name+'.png')})};
 async function manual(i,recipe,pageIndex=0,tab=0){await tidy();const gain=Object.values(recipe[1].gain)[0],before=coin(i),fee=Object.values(recipe[1].currency_loss).reduce((n,d)=>n+d.num,0),old=count(i,gain.base_id);
  await page.evaluate(({pageIndex,tab,bid})=>{const v=ViewMgr.gInst().getViewByName(ViewConst.combSystemUi);v.clickTab(pageIndex);const p=v.pageGroup[pageIndex];p.selectTab(tab);CombCtrl.gInst().selectItem(bid)}, {pageIndex,tab,bid:gain.base_id});
  await page.waitForFunction(({pageIndex,id})=>{const p=ViewMgr.gInst().getViewByName(ViewConst.combSystemUi).pageGroup[pageIndex];return p.hechengData?.hecheng_id===id},{pageIndex,id:Number(recipe[0])});
  await page.waitForFunction(pageIndex=>{const p=ViewMgr.gInst().getViewByName(ViewConst.combSystemUi).pageGroup[pageIndex];return p.numberBar&&(p.hechengBtn||p.cp7)},pageIndex);
  await page.evaluate(pageIndex=>ViewMgr.gInst().getViewByName(ViewConst.combSystemUi).pageGroup[pageIndex].numberBar.setCurNum(1),pageIndex);
  const start=report.packets.length;await page.evaluate(pageIndex=>ViewMgr.gInst().getViewByName(ViewConst.combSystemUi).pageGroup[pageIndex][pageIndex===0?'hechengBtn':'cp7'].dispatchEventWith(egret.TouchEvent.TOUCH_TAP,true),pageIndex);assert.equal((await wait(start,17050)).res,1);
  assert.equal(coin(i),before-fee);assert.equal(count(i,gain.base_id),old+gain.num);assert.equal(report.packets.slice(start).find(p=>p.cmd===17021)?.data.notice_type,7);
  await page.waitForFunction(()=>ViewMgr.gInst().getViewByName(ViewConst.backpackGetAwardTipsUi)?.visible,null,{timeout:20000});await visibleRewards([{base_id:gain.base_id,num:gain.num}]);await shot('manual-'+i+'-reward');await tidy();return state(i);
 }
 try{
  await login(0);await open();await shot('01-original-equipment-page');const protectedItem=state(0).bag.items.find(i=>i.lev===10);await manual(0,['1',data.record('comb_data','1',1)]);
  assert.equal(count(0,5001010),9);assert.deepEqual(state(0).bag.items.find(i=>i.id===protectedItem.id),protectedItem);report.checks.push('The real manual button consumes three plain materials and 1056 coin, preserves the levelled output instance and shows the cached native reward after animation');
  const before=state(0),start=report.packets.length;await page.evaluate(()=>ViewMgr.gInst().getViewByName(ViewConst.combSystemUi).pageGroup[0].autoBtn.dispatchEventWith(egret.TouchEvent.TOUCH_TAP,true));const quote=await wait(start,17052);
  assert.deepEqual(quote,{type:1,coin:5491,list:[{base_id:5002010,num:1},{base_id:5003010,num:1}]});assert.deepEqual(state(0),before);
  await page.waitForFunction(()=>{const v=ViewMgr.gInst().getViewByName(ViewConst.combEquipAutoUi);return v?.visible&&v.listCol?.length>0&&v.type===1});await shot('02-readonly-auto-preview');
  const execution=report.packets.length;await page.evaluate(()=>ViewMgr.gInst().getViewByName(ViewConst.combEquipAutoUi).hechengBtn.dispatchEventWith(egret.TouchEvent.TOUCH_TAP,true));assert.equal((await wait(execution,17053)).res,1);assert.equal(coin(0),100000000-1056-5491);assert.equal(count(0,5001010),0);assert.equal(count(0,5002010),2);assert.equal(count(0,5003010),1);assert.deepEqual(state(0).bag.items.find(i=>i.id===protectedItem.id),protectedItem);
  await page.waitForFunction(()=>ViewMgr.gInst().getViewByName(ViewConst.backpackGetAwardTipsUi)?.visible);await visibleRewards(quote.list);await shot('03-auto-final-reward');await tidy();const complete=state(0);report.checks.push('The real auto button opens a read-only 5491 coin quote for final outputs, confirms exact settlement and shows the immediate native reward');
  await login(0);await open();assert.deepEqual(state(0),complete);assert.deepEqual((await ask(17052,{type:1})).list,[]);assert.equal((await ask(17050,{id:1,num:1,bind:1})).res,0);assert.deepEqual(state(0),complete);await shot('04-cold-durable');report.checks.push('Cold login retains exact IDs, protected metadata, final goods and coin; empty auto and insufficient manual requests cannot grant another result');
  await login(1);await open();const goldComplete=await manual(1,gold,0,4);assert.equal(await page.evaluate(()=>ViewMgr.gInst().getViewByName(ViewConst.combSystemUi).pageGroup[0].autoBtn.visible),false);await login(1);assert.deepEqual(state(1),goldComplete);report.checks.push('The native level-150 gold tab consumes its original equipment, special scrolls and coin once and survives cold login');
  await login(2);await open();const sealComplete=await manual(2,seal,1,0);await login(2);assert.deepEqual(state(2),sealComplete);report.checks.push('The native level-75 seal tab composes its original faction recipe and survives cold login');
  report.nativeErrors.push(...await page.evaluate(()=>__craftErrors));assert.deepEqual(report.errors,[]);assert.deepEqual(report.nativeErrors,[]);assert.deepEqual(report.failedRequests,[]);report.passed=true;
 }catch(error){report.passed=false;report.error=error.stack||String(error);report.debug=await page?.evaluate(()=>({views:Object.keys(ViewConst).filter(k=>typeof ViewConst[k]==='string'&&ViewMgr.gInst().getViewByName(ViewConst[k])?.visible),equipment:(()=>{const p=ViewMgr.gInst().getViewByName(ViewConst.combSystemUi)?.pageGroup?.[0];return p?{selBid:p.selBid,hechengData:p.hechengData,count:p.numberBar?.getCurNumber(),effect:p.ishowEff}:null})()})).catch(()=>null);await page?.screenshot({path:path.join(output,'failure.png')}).catch(()=>{});process.exitCode=1}
 finally{await fs.writeFile(path.join(output,'report.json'),JSON.stringify(report,(_,v)=>typeof v==='bigint'?String(v):v,2));await browser.close()}
 console.log(JSON.stringify({output,passed:report.passed,checks:report.checks,error:report.error,debug:report.debug}));
}
main().catch(error=>{console.error(error);process.exitCode=1});
