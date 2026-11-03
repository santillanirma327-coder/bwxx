// Real native gift choice checkboxes, confirmation, exact rewards and cold inventory.
const assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path');
const {chromium,settings}=require('./browserRuntime.cjs');
async function main(){
 const rt=settings();assert.ok(rt.dbFile.replaceAll('\\','/').includes('/runtime-verification/gift-selection/'));
 const {Db}=await import('../src/db/db.ts'),{Repo}=await import('../src/db/repo.ts'),{Player}=await import('../src/game/player.ts');
 const {createHero}=await import('../src/game/modules/hero.ts'),{addItem,addEquipItem,countItem}=await import('../src/game/services/item.ts'),{getByLabel}=await import('../src/game/services/wallet.ts');
 const {decode,ByteReader}=await import('../src/net/codec.ts'),recv=JSON.parse(await fs.readFile(path.join(__dirname,'../data/protocol/recv.json')));
 const stamp=Date.now(),cold=process.argv.includes('--cold'),fixtureFile=path.join(rt.outputRoot,'choice-fixture.json'),output=path.join(rt.outputRoot,'gift-selection-browser-'+stamp);await fs.mkdir(output,{recursive:true});
 const dbCall=fn=>{const db=new Db(rt.dbFile);try{return fn(new Repo(db),db)}finally{db.close()}};
 const saved=cold?JSON.parse(await fs.readFile(fixtureFile,'utf8')):undefined;
 const role=saved?.role??dbCall(repo=>{const account='gift_select_'+stamp,a=repo.findOrCreateAccount({account,zoneId:1}),p=new Player(repo,repo.createRole({accountId:a.id,zoneId:1,name:'自选'+String(stamp).slice(-4),lev:150,career:0,sex:1,realm:1,gold:0}));p.set('hero',{heroes:[createHero(105010,1,1,1)],next_id:2,max_num:100,buy_count:0});p.set('formation',{pos:{1:1}});const fragment=addItem(p,2000005,2),resource=addItem(p,2000123,2),weapon=addItem(p,2000004,1),protectedItem=addEquipItem(p,11105010,[],10);p.read('bag').metadata={keep:'choice-native'};p.set('wallet',{res:{},metadata:{keep:'choice-native'}});assert.ok(p.flush(true));return{account,rid:p.rid,fragment:fragment.id,resource:resource.id,weapon:weapon.id,protectedItem:structuredClone(protectedItem)}});
 const state=()=>dbCall(repo=>{const p=new Player(repo,repo.getRole(role.rid));return{bag:p.read('bag'),wallet:p.read('wallet')}});
 const coin=()=>dbCall(repo=>getByLabel(new Player(repo,repo.getRole(role.rid)),'coin'));
 const count=bid=>dbCall(repo=>countItem(new Player(repo,repo.getRole(role.rid)),bid));
 const report={origin:rt.origin,cold,role,checks:[],errors:[],nativeErrors:[],failedRequests:[],packets:[]};const browser=await chromium.launch({headless:true});let page;
 const wait=async(start,cmd)=>{for(let n=0;n<400;n++){const p=report.packets.slice(start).find(p=>p.cmd===cmd);if(p)return p.data;await page.waitForTimeout(50)}throw Error('Missing '+cmd)};
 const ask=async(cmd,payload)=>{const start=report.packets.length;await page.evaluate(({cmd,payload})=>NetMgr.gInst().sendMsg(cmd,payload),{cmd,payload});return wait(start,cmd)};
 async function login(){if(page){report.nativeErrors.push(...await page.evaluate(()=>globalThis.__giftErrors??[]));await page.close()}
  page=await browser.newPage({viewport:{width:900,height:1000}});page.on('pageerror',e=>report.errors.push(e.stack||e.message));page.on('requestfailed',r=>report.failedRequests.push({url:r.url(),error:r.failure()?.errorText}));page.on('response',r=>{if(r.status()>=400)report.failedRequests.push({url:r.url(),status:r.status()})});
  page.on('websocket',ws=>{assert.equal(new URL(ws.url()).port,process.env.WS_PORT||'19201');ws.on('framereceived',f=>{if(typeof f.payload==='string')return;const b=Buffer.from(f.payload),cmd=b.readUInt16LE(4);if([17037,17021,17000,12011].includes(cmd))report.packets.push({cmd,data:decode(recv[cmd],new ByteReader(b.subarray(6)))})})});
  await page.goto(rt.origin+'/index.html');await page.waitForFunction(()=>globalThis.LoginCtrl?.gLoginCtrl?.m_sltPoy);await page.evaluate(a=>LoginCtrl.gInst().startLogin(a),role.account);await page.waitForFunction(()=>!!LoginCtrl.gInst().m_curSelectServerData);await page.evaluate(()=>LoginCtrl.gInst().connectServer());await page.waitForFunction(()=>!!RoleCtrl.gInst().getRoleInfo()&&HangupCtrl.gInst().m_curStageId>0,null,{timeout:120000});
  await page.evaluate(()=>{globalThis.__giftErrors=[];const n=NetMgr.gInst(),dispatch=n.dispatchEvent;n.dispatchEvent=function(e){try{return dispatch.apply(this,arguments)}catch(error){__giftErrors.push(error.stack||String(error));throw error}};ViewMgr.gInst().closeExceptPointView({[ViewConst.mainUpUi]:true})});
 }
 const tidy=()=>page.evaluate(()=>ViewMgr.gInst().closeExceptPointView({[ViewConst.mainUpUi]:true}));
 const shot=async name=>{await page.waitForTimeout(700);await page.screenshot({path:path.join(output,name+'.png')})};
 async function choose(base,id,selected,times,expected){await tidy();await page.evaluate(({base,id})=>BackpackCtrl.gInst().useGoods(base,id,1),{base,id});
  await page.waitForFunction(id=>{const v=ViewMgr.gInst().getViewByName(ViewConst.backpackGiftSelectUi);return v?.visible&&v.gift_data?.id===id&&v.liction?.length>0&&v.goodsList},id);
  await page.waitForFunction(selected=>{const v=ViewMgr.gInst().getViewByName(ViewConst.backpackGiftSelectUi);for(let i=0;i<v.liction.length;i++){if(v.liction.getItemAt(i).base_id===selected)return !!v.goodsList.getVirtualElementAt(i)?.cBox;}return false},selected);
  await page.waitForTimeout(600);
  const checkbox=await page.evaluate(({selected,times})=>{const v=ViewMgr.gInst().getViewByName(ViewConst.backpackGiftSelectUi);v.barUi.setCurNum(times);v.validateNow();for(let i=0;i<v.liction.length;i++)if(v.liction.getItemAt(i).base_id===selected){const o=v.goodsList.getVirtualElementAt(i).cBox,b=o.getTransformedBounds(o.stage),c=document.querySelector('canvas').getBoundingClientRect();return{x:c.left+(b.x+b.width/2)*c.width/o.stage.stageWidth,y:c.top+(b.y+b.height/2)*c.height/o.stage.stageHeight}}throw Error('Choice checkbox missing')}, {selected,times});
  await page.mouse.click(checkbox.x,checkbox.y);await page.waitForFunction(selected=>ViewMgr.gInst().getViewByName(ViewConst.backpackGiftSelectUi).selectNode?.base_id===selected,selected,{timeout:15000});
  assert.equal(await page.evaluate(()=>ViewMgr.gInst().getViewByName(ViewConst.backpackGiftSelectUi).selectNode.base_id),selected);await shot('choice-'+base);
  const start=report.packets.length,confirm=await page.evaluate(()=>{const o=ViewMgr.gInst().getViewByName(ViewConst.backpackGiftSelectUi).okBtn,b=o.getTransformedBounds(o.stage),c=document.querySelector('canvas').getBoundingClientRect();return{x:c.left+(b.x+b.width/2)*c.width/o.stage.stageWidth,y:c.top+(b.y+b.height/2)*c.height/o.stage.stageHeight}});await page.mouse.click(confirm.x,confirm.y);assert.equal((await wait(start,17037)).res,1);
  const popup=await wait(start,17021);assert.equal(popup.notice_type,1);assert.deepEqual(popup.list,[{base_id:selected,num:expected}]);
  await page.waitForFunction(()=>!ViewMgr.gInst().getViewByName(ViewConst.backpackGiftSelectUi)?.visible);
  await page.waitForFunction(({selected,expected})=>{const v=ViewMgr.gInst().getViewByName(ViewConst.backpackGetAwardTipsUi);return v?.visible&&v.itemDataGroup?.length===1&&v.itemDataGroup[0].base_id===selected&&v.itemDataGroup[0].num===expected&&v.itemList[0]?.visible&&v.index===1},{selected,expected});await shot('reward-'+base);await tidy();
 }
 try{
  await login();
  // Native startup persists its render scale after entering the scene. Wait for
  // that real settings write before comparing all module SQL around rejections.
  for(let i=0;i<400;i++){if(dbCall(repo=>repo.loadModule(role.rid,'systemSettings',{})).rfScale!==undefined)break;if(i===399)throw Error('Native render settings did not finish saving');await page.waitForTimeout(50)}
  // The native renderer may submit a second scale update after the first one.
  // Let startup finish before asserting exact SQL timestamps during refusals.
  await page.waitForTimeout(3000);
  if(cold){
   assert.deepEqual(state(),saved.state);await page.waitForFunction(items=>items.every(i=>{const got=BackpackCtrl.gInst().GetItemById(i.id);return got?.base_id===i.base_id&&got.quantity===i.num&&got.lev===(i.lev??0)}),saved.state.bag.items);assert.equal(await page.evaluate(()=>Number(RoleCtrl.gInst().getRoleInfo().coin?.dataNum??RoleCtrl.gInst().getRoleInfo().coin)),5000000);
   for(const args of [{id:role.fragment,select_id:100040,num:2},{id:role.resource,select_id:4,num:2},{id:0,select_id:100040,num:1}])assert.equal((await ask(17037,args)).res,0);
   assert.deepEqual(state(),saved.state);await page.evaluate(()=>BackpackCtrl.gInst().openBagSys());await page.waitForFunction(()=>ViewMgr.gInst().getViewByName(ViewConst.backpackSystemUi)?.visible);await shot('actual-restart-bag');report.checks.push('Actual same-database server restart preserves exact rewards, strengthened instance and metadata, native inventory and five-million coin; exhausted and preview IDs cannot replay');
  }else{
  const initial=state();assert.equal((await ask(17037,{id:role.fragment,select_id:2,num:1})).res,0);assert.deepEqual(state(),initial);report.checks.push('An arbitrary reward ID is refused without consuming the actual owned choice box');
  const records=()=>dbCall((repo,db)=>db.all('SELECT module,data,updated_at FROM role_module WHERE rid=? ORDER BY module',role.rid));
  for(const key of ['bag','wallet'])for(const raw of ['{broken','null','[]']){const original=records().find(r=>r.module===key);assert.ok(original);try{dbCall((repo,db)=>db.run('UPDATE role_module SET data=? WHERE rid=? AND module=?',raw,role.rid,key));const before=records(),start=report.packets.length;assert.equal((await ask(17037,{id:role.fragment,select_id:100040,num:2})).res,0);assert.deepEqual(records(),before);assert.deepEqual(report.packets.slice(start).map(p=>p.cmd),[17037]);}finally{dbCall((repo,db)=>db.run('UPDATE role_module SET data=?,updated_at=? WHERE rid=? AND module=?',original.data,original.updated_at,role.rid,key));}}
  report.checks.push('All six malformed bag/wallet SQL records behind warm native session caches refuse an otherwise legal choice without writes or reward notifications');
  await choose(2000005,role.fragment,100040,2,100);assert.equal(count(2000005),0);assert.equal(count(100040),100);assert.equal(count(100030),0);report.checks.push('The actual native checkbox and confirm button consume two boxes, close the selection dialog and display exactly one chosen hundred-fragment reward');
  await choose(2000123,role.resource,4,2,5000000);assert.equal(count(2000123),0);assert.equal(count(4),0);assert.equal(coin(),5000000);assert.equal(await page.evaluate(()=>{const v=RoleCtrl.gInst().getRoleInfo().coin;return Number(v?.dataNum??v)}),5000000);report.checks.push('The resource choice enters the real wallet, refreshes native displayed coin and shows the exact five-million reward without pseudo-items in the bag');
  await choose(2000004,role.weapon,11105010,1,1);assert.equal(count(2000004),0);assert.equal(count(11105010),2);assert.deepEqual(state().bag.items.find(i=>i.id===role.protectedItem.id),role.protectedItem);report.checks.push('The faction-filtered native weapon choice grants the exact selected weapon and preserves the original strengthened instance ID and metadata');
  const complete=state();await login();assert.deepEqual(state(),complete);await page.waitForFunction(items=>items.every(i=>{const got=BackpackCtrl.gInst().GetItemById(i.id);return got?.base_id===i.base_id&&got.quantity===i.num&&got.lev===(i.lev??0)}),complete.bag.items);assert.equal(await page.evaluate(()=>{const v=RoleCtrl.gInst().getRoleInfo().coin;return Number(v?.dataNum??v)}),5000000);assert.equal((await ask(17037,{id:role.fragment,select_id:100040,num:2})).res,0);assert.equal((await ask(17037,{id:0,select_id:100040,num:1})).res,0);assert.deepEqual(state(),complete);await page.evaluate(()=>BackpackCtrl.gInst().openBagSys());await page.waitForFunction(()=>ViewMgr.gInst().getViewByName(ViewConst.backpackSystemUi)?.visible);await shot('cold-bag');report.checks.push('Cold login restores every exact final item ID, quantity and level in the actual native inventory cache plus the real coin display; stale and preview-only source IDs cannot claim again');
  assert.deepEqual(complete.bag.metadata,{keep:'choice-native'});assert.deepEqual(complete.wallet.metadata,{keep:'choice-native'});await fs.writeFile(fixtureFile,JSON.stringify({role,state:complete}));
  }
  report.nativeErrors.push(...await page.evaluate(()=>__giftErrors));assert.deepEqual(report.errors,[]);assert.deepEqual(report.nativeErrors,[]);assert.deepEqual(report.failedRequests,[]);report.passed=true;
 }catch(error){report.passed=false;report.error=error.stack||String(error);report.debug=await page?.evaluate(()=>{const v=ViewMgr.gInst().getViewByName(ViewConst.backpackGiftSelectUi);return{gift:v?.gift_data,selected:v?.selectNode,list:v?.liction?.source,views:Object.keys(ViewConst).filter(k=>typeof ViewConst[k]==='string'&&ViewMgr.gInst().getViewByName(ViewConst[k])?.visible)}}).catch(()=>null);await page?.screenshot({path:path.join(output,'failure.png')}).catch(()=>{});process.exitCode=1}
 finally{await fs.writeFile(path.join(output,'report.json'),JSON.stringify(report,(_,v)=>typeof v==='bigint'?String(v):v,2));await browser.close()}
 console.log(JSON.stringify({output,passed:report.passed,checks:report.checks,error:report.error}));
}
main().catch(error=>{console.error(error);process.exitCode=1});
