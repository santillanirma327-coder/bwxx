// Fresh isolated characters only; lets the original wheel animation and reward popup complete.
const assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path');
const {chromium,settings}=require('./browserRuntime.cjs');
async function main(){
 const runtime=settings();assert.ok(runtime.dbFile.replaceAll('\\','/').includes('/runtime-verification/treasure/'));
 const {Db}=await import('../src/db/db.ts'),{Repo}=await import('../src/db/repo.ts'),{Player}=await import('../src/game/player.ts');
 const {addItem,countItem}=await import('../src/game/services/item.ts'),{addRes,getByLabel}=await import('../src/game/services/wallet.ts');
 const {createHero}=await import('../src/game/modules/hero.ts'),{TREASURE_LOCAL}=await import('../src/game/services/treasureState.ts');
 const {decode,ByteReader}=await import('../src/net/codec.ts'),recv=JSON.parse(await fs.readFile(path.join(__dirname,'../data/protocol/recv.json')));
 const stamp=Date.now(),output=path.join(runtime.outputRoot,'treasure-browser-'+stamp);await fs.mkdir(output,{recursive:true});
 const repoCall=fn=>{const db=new Db(runtime.dbFile);try{return fn(new Repo(db))}finally{db.close()}};
 const account='treasure_native_'+stamp,rid=repoCall(repo=>{const a=repo.findOrCreateAccount({account,zoneId:1});const p=new Player(repo,repo.createRole({accountId:a.id,zoneId:1,name:'寻宝'+String(stamp).slice(-5),lev:220,career:0,sex:1,realm:1,gold:0}));
  addRes(p,-3,100);addItem(p,1000100,100);addItem(p,1000090,100);p.set('hero',{heroes:[createHero(105010,1,220,9)],next_id:2,max_num:200,buy_count:0});p.set('formation',{pos:{1:1}});assert.ok(p.flush(true));return p.rid});
 const saved=()=>repoCall(repo=>{const p=new Player(repo,repo.getRole(rid));return{save:p.read('treasure'),gold:getByLabel(p,'gold'),explore:getByLabel(p,'explore'),normal:countItem(p,1000100),advanced:countItem(p,1000090),bag:p.read('bag'),wallet:p.read('wallet')}});
 const report={origin:runtime.origin,rid,account,isolatedFixture:true,checks:[],errors:[],failedRequests:[],packets:[]};
 const browser=await chromium.launch({headless:true});let page;
 const wait=async(start,cmd)=>{for(let i=0;i<400;i++){const p=report.packets.slice(start).find(p=>p.cmd===cmd);if(p)return p.data;await page.waitForTimeout(50)}throw Error('Missing '+cmd)};
 const dismiss=()=>page.evaluate(()=>ViewMgr.gInst().closeExceptPointView({[ViewConst.mainUpUi]:true,[ViewConst.treasureUi]:true}));
 async function login(){if(page){(report.nativeErrors??=[]).push(...await page.evaluate(()=>globalThis.__treasureErrors??[]));await page.close();}page=await browser.newPage({viewport:{width:900,height:1000}});
  page.on('pageerror',e=>report.errors.push(e.stack||e.message));page.on('requestfailed',r=>report.failedRequests.push({url:r.url(),error:r.failure()?.errorText}));page.on('response',r=>{if(r.status()>=400)report.failedRequests.push({url:r.url(),status:r.status()})});
  page.on('websocket',ws=>{report.ws=ws.url();ws.on('framereceived',frame=>{if(typeof frame.payload==='string')return;const b=Buffer.from(frame.payload),cmd=b.readUInt16LE(4);if([30601,30602,30603,30604,12390,12391,17021].includes(cmd))report.packets.push({cmd,data:decode(recv[cmd],new ByteReader(b.subarray(6)))})});});
  await page.goto(runtime.origin+'/index.html');await page.waitForFunction(()=>globalThis.LoginCtrl?.gLoginCtrl?.m_sltPoy);await page.evaluate(a=>LoginCtrl.gInst().startLogin(a),account);await page.waitForFunction(()=>!!LoginCtrl.gInst().m_curSelectServerData);
  await page.evaluate(()=>LoginCtrl.gInst().connectServer());await page.waitForFunction(()=>!!RoleCtrl.gInst().getRoleInfo()&&HangupCtrl.gInst().m_curStageId>0);assert.equal(new URL(report.ws).port,process.env.WS_PORT||'19061');
  await page.evaluate(()=>{globalThis.__treasureErrors=[];const n=NetMgr.gInst(),dispatch=n.dispatchEvent;n.dispatchEvent=function(e){try{return dispatch.apply(this,arguments)}catch(error){__treasureErrors.push(error.stack||String(error));throw error}};});
  await page.evaluate(()=>{ViewMgr.gInst().closeExceptPointView({[ViewConst.mainUpUi]:true});XunBCtrl.gInst().showTreasureView(0)});
  await page.waitForFunction(()=>ViewMgr.gInst().getViewByName(ViewConst.treasureUi)?._treDat?.treList?.length===2&&!!ViewMgr.gInst().getViewByName(ViewConst.treasureUi).cjDt);
 }
 async function draw(type,num){await dismiss();await page.evaluate(type=>ViewMgr.gInst().getViewByName(ViewConst.treasureUi).clickTab(type-1),type);const before=saved(),start=report.packets.length;
  await page.evaluate(num=>{const v=ViewMgr.gInst().getViewByName(ViewConst.treasureUi);(num===1?v.cp6:v.cp7).dispatchEventWith(egret.TouchEvent.TOUCH_TAP,true)},num);
  const r=await wait(start,30602);assert.equal(r.res,1);const count=num===1?1:type===1?15:10;assert.equal(r.item_list.length,count);assert.equal(r.stop_base_id,r.item_list.at(-1).box_index);
  await page.waitForFunction(()=>{const v=ViewMgr.gInst().getViewByName(ViewConst.treasureUi);return v._tweenning===true},null,{timeout:10000});
  await page.waitForFunction(()=>{const v=ViewMgr.gInst().getViewByName(ViewConst.treasureUi);return v._tweenning===false&&v.cp6.touchEnabled&&v.cp7.touchEnabled},null,{timeout:30000});
  await page.waitForFunction(()=>ViewMgr.gInst().getViewByName(ViewConst.backpackGetAwardTipsUi)?.visible);
  const after=saved();assert.equal(after.explore-before.explore,count*10);assert.equal(after[type===1?'normal':'advanced'],before[type===1?'normal':'advanced']-(num===1?1:type===1?12:10));
  assert.equal(after.save.boards[type].luck-before.save.boards[type].luck,count*10);assert.equal(after.save.accDraw-before.save.accDraw,count);
  const expected=new Map();for(const roll of r.item_list){const item=TREASURE_LOCAL.pools[type][roll.box_index-1];assert.equal(roll.base_id,item.base_id);expected.set(item.base_id,(expected.get(item.base_id)||0)+item.num)}
  const notice=report.packets.slice(start).find(p=>p.cmd===17021&&p.data.notice_type===8);assert.ok(notice);for(const [base,amount]of expected)assert.equal(notice.data.list.find(i=>i.base_id===base)?.num,amount);
  await page.waitForTimeout(1200);await page.screenshot({path:path.join(output,'draw-'+type+'-'+num+'.png')});report.checks.push('Native '+type+'/'+num+' wheel naturally stops, shows its cached reward, charges exact maps and grants per-draw luck/points');
 }
 try{await login();await page.waitForTimeout(600);await page.screenshot({path:path.join(output,'01-normal-board.png')});assert.equal(await page.evaluate(()=>ViewMgr.gInst().getViewByName(ViewConst.treasureUi)._slotList.length),8);
  await draw(1,1);await draw(1,2);await draw(2,2);await dismiss();
  const other=structuredClone(saved().save.boards[1]),start=report.packets.length;await page.evaluate(()=>ViewMgr.gInst().getViewByName(ViewConst.treasureUi).cp8.dispatchEventWith(egret.TouchEvent.TOUCH_TAP,true));const free=await wait(start,30604);assert.equal(free.res,1);assert.equal(free.type,2);assert.equal(saved().gold,100);assert.deepEqual(saved().save.boards[1],other);
  await page.waitForTimeout(1200);const second=report.packets.length;await page.evaluate(()=>ViewMgr.gInst().getViewByName(ViewConst.treasureUi).cp8.dispatchEventWith(egret.TouchEvent.TOUCH_TAP,true));assert.equal((await wait(second,30604)).res,1);assert.equal(saved().gold,70);await page.waitForTimeout(1200);await page.screenshot({path:path.join(output,'02-advanced-refreshed.png')});report.checks.push('Native advanced refresh affects its whole page; free then 30 gold; normal page and earned luck stay intact');
  for(const type of [2,1]){await dismiss();await page.evaluate(type=>ViewMgr.gInst().getViewByName(ViewConst.treasureUi).clickTab(type-1),type);const before=saved(),start=report.packets.length,id=type===1?1:6;
   await page.evaluate(()=>ViewMgr.gInst().getViewByName(ViewConst.treasureUi).cp1.getChildByName('cpI0').dispatchEventWith(egret.TouchEvent.TOUCH_TAP,true));
   const r=await wait(start,30603);assert.equal(r.res,1);assert.equal(r.luck,before.save.boards[type].luck);assert.ok(saved().save.boards[type].luckList.includes(id));
   await page.waitForFunction(()=>!ViewMgr.gInst().getViewByName(ViewConst.treasureUi).cp1.getChildByName('cpI0').touchEnabled);await page.waitForTimeout(1200);await page.screenshot({path:path.join(output,'claim-'+type+'.png')});await dismiss();
   const claimed=saved(),again=report.packets.length;await page.evaluate(id=>XunBCtrl.gInst().send30603(id),id);assert.equal((await wait(again,30603)).res,0);assert.deepEqual(saved(),claimed);
  }report.checks.push('Both native 100-luck milestone icons grant once, keep cumulative luck and reject duplicates without changing inventory');
  const before=saved();await login();assert.deepEqual(saved(),before);assert.equal(await page.evaluate(()=>ViewMgr.gInst().getViewByName(ViewConst.treasureUi).cjDt.cur),26);report.checks.push('Full board, inventory, luck, claims, currency and 26-draw shared counter survive cold login');
  (report.nativeErrors??=[]).push(...await page.evaluate(()=>__treasureErrors));assert.deepEqual(report.nativeErrors,[]);assert.deepEqual(report.errors,[]);assert.deepEqual(report.failedRequests,[]);report.passed=true;
 }catch(error){report.passed=false;report.error=error.stack||String(error);report.debug=await page?.evaluate(()=>({visible:Object.entries(ViewConst).filter(([k,v])=>typeof v==='string'&&ViewMgr.gInst().getViewByName(v)?.visible).map(([k])=>k),errors:globalThis.__treasureErrors,tween:ViewMgr.gInst().getViewByName(ViewConst.treasureUi)?._tweenning})).catch(()=>null);await page?.screenshot({path:path.join(output,'failure.png')}).catch(()=>{});}
 finally{await fs.writeFile(path.join(output,'report.json'),JSON.stringify(report,(_,v)=>typeof v==='bigint'?v.toString():v,2));await browser.close()}
 console.log(JSON.stringify({output,passed:report.passed,checks:report.checks,error:report.error}));if(!report.passed)process.exitCode=1;
}
main().catch(error=>{console.error(error);process.exitCode=1});
