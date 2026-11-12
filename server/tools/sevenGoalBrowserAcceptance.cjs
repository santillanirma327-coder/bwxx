// Original seven-target renderers/buttons, real WS/SQLite and actual default-main restarts.
'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path');
const {chromium,settings}=require('./browserRuntime.cjs');
async function main(){
 const rt=settings(),cold=process.argv.includes('--cold'),rollback=process.argv.includes('--rollback'),expired=process.env.SEVEN_GOAL_CLOCK==='1'&&(cold||rollback),anchor=Number(process.env.SEVEN_GOAL_ANCHOR);
 assert.equal(rt.origin,'http://127.0.0.1:21410');assert.equal(process.env.WS_PORT,'21411');assert.ok(rt.dbFile.replaceAll('\\','/').includes('/runtime-verification/seven-goal-native/'));
 const {Db}=await import('../src/db/db.ts'),{Repo}=await import('../src/db/repo.ts'),{Player}=await import('../src/game/player.ts'),{GameData}=await import('../src/data/configLoader.ts');
 const {createHero}=await import('../src/game/services/heroState.ts'),{addItem}=await import('../src/game/services/item.ts'),{decode,ByteReader}=await import('../src/net/codec.ts');
 const {getDungeonSave}=await import('../src/game/services/dungeonState.ts'),{getHangup}=await import('../src/game/modules/hangup.ts');
 const data=new GameData(path.join(__dirname,'../data/config')),recv=JSON.parse(await fs.readFile(path.join(__dirname,'../data/protocol/recv.json'))),fixtureFile=path.join(rt.outputRoot,'fixture.json'),output=path.join(rt.outputRoot,'seven-goal-browser-'+Date.now());await fs.mkdir(output,{recursive:true});
 const dbCall=fn=>{const db=new Db(rt.dbFile);try{return fn(new Repo(db),db);}finally{db.close();}};
 const fixture=cold||rollback?JSON.parse(await fs.readFile(fixtureFile,'utf8')):dbCall((repo,db)=>{
  assert.equal(repo.allRoles(1).length,0);return{roles:['newborn','history'].map((key,i)=>{
   const account='seven_goal_'+key+'_'+Date.now(),a=repo.findOrCreateAccount({account,zoneId:1}),p=new Player(repo,repo.createRole({accountId:a.id,zoneId:1,name:i?'七日历史进度':'七日真实新号',lev:i?150:1,career:0,sex:1,realm:1,gold:0}));
   p.set('hero',{heroes:i?[createHero(105010,1,120,6),createHero(105020,2,120,6),createHero(105030,3,120,5),createHero(105040,4,120,5),createHero(105050,5,120,5)]:[createHero(101010,1,1,1)],next_id:i?6:2,max_num:100,buy_count:0});
   p.set('formation',{pos:{1:1}});p.set('wallet',{res:{'-3':10000}});p.set('bag',{next_id:1000,items:[]});
   if(i){Object.assign(getHangup(p),{passCount:70,last_time:anchor});p.markDirty('hangup');getDungeonSave(p,anchor).his[1010050]={dungeon_id:1010050,count:1,first_time:anchor-86400,is_pass_award:0};p.markDirty('dungeon');addItem(p,1000070,10);}
   const tiers=data.records('welfare_data','4');p.set('olGift',{loginTime:anchor,lastTick:anchor,onlineTime:tiers.reduce((n,r)=>n+r.ol_time,0),claimed:tiers.map(r=>r.id),version:2});assert.ok(p.flush(true));
   db.run('UPDATE role SET created_at=? WHERE rid=?',anchor-i*6*86400,p.rid);return{account,rid:p.rid,key};
  })};
 });
 const report={passed:false,cold,rollback,expired,origin:rt.origin,fixturePolicy:'isolated newborn plus existing mainline70/ordinaryTower50/owned-roster history; no seeded goal claims',checks:[],packets:[],requests:[],errors:[],nativeErrors:[],resources:[]};
 const state=i=>dbCall(repo=>Object.fromEntries(['sevenGoal','wallet','bag','hero','recruit'].map(key=>[key,repo.loadModule(fixture.roles[i].rid,key,null)])));
 const browser=await chromium.launch({headless:true,args:['--disable-background-timer-throttling','--disable-renderer-backgrounding']});let page,key;
 const wait=async(start,cmd)=>{for(let n=0;n<600;n++){const p=report.packets.slice(start).find(p=>p.cmd===cmd&&p.key===key);if(p)return p.data;await page.waitForTimeout(50);}throw Error('Missing original packet '+cmd);};
 const ask=async(cmd,payload={})=>{const start=report.packets.length;await page.evaluate(({cmd,payload})=>NetMgr.gInst().sendMsg(cmd,payload),{cmd,payload});return wait(start,cmd);};
 const closeGain=async()=>{for(let i=0;i<3;i++){await page.waitForTimeout(150);await page.evaluate(()=>{const v=ViewMgr.gInst().getViewByName(ViewConst.backpackGetAwardTipsUi);if(v?.visible)v.closeGetAwardUi();});}};
 const tidy=async()=>{await closeGain();await page.evaluate(()=>ViewMgr.gInst().closeExceptPointView({[ViewConst.mainUpUi]:true,[ViewConst.seTgtUi]:true}));};
 const shot=async name=>{await page.waitForTimeout(600);await page.screenshot({path:path.join(output,name+'.png')});};
 async function login(i){
  if(page){report.nativeErrors.push(...await page.evaluate(()=>globalThis.__goalErrors??[]));await page.close();}key=fixture.roles[i].key;
  page=await browser.newPage({viewport:{width:900,height:1100}});page.on('pageerror',e=>report.errors.push(e.stack||e.message));page.on('requestfailed',r=>report.resources.push({url:r.url(),error:r.failure()?.errorText}));page.on('response',r=>{if(r.status()>=400)report.resources.push({url:r.url(),status:r.status()});});
  page.on('websocket',ws=>{assert.equal(new URL(ws.url()).port,'21411');ws.on('framesent',f=>{if(typeof f.payload!=='string')report.requests.push({key,cmd:Buffer.from(f.payload).readUInt16LE(4)});});ws.on('framereceived',f=>{if(typeof f.payload==='string')return;const b=Buffer.from(f.payload),cmd=b.readUInt16LE(4);if([30901,30902,30903,30904,30905,30906,30402,12011,17000,17021].includes(cmd))report.packets.push({key,cmd,data:decode(recv[cmd],new ByteReader(b.subarray(6)))});});});
  await page.goto(rt.origin+'/index.html');await page.waitForFunction(()=>globalThis.LoginCtrl?.gLoginCtrl?.m_sltPoy);
  await page.evaluate(()=>{globalThis.__goalErrors=[];globalThis.__goalDeleted=[];const n=NetMgr.gInst(),dispatch=n.dispatchEvent;n.dispatchEvent=function(){try{return dispatch.apply(this,arguments);}catch(e){__goalErrors.push(e.stack||String(e));throw e;}};const c=CityCtrl.gInst(),del=c.delAcivityBtn;c.delAcivityBtn=function(id){__goalDeleted.push(id);return del.apply(this,arguments);};});
  await page.evaluate(a=>LoginCtrl.gInst().startLogin(a),fixture.roles[i].account);await page.waitForFunction(()=>!!LoginCtrl.gInst().m_curSelectServerData);await page.evaluate(()=>LoginCtrl.gInst().connectServer());await page.waitForFunction(()=>!!RoleCtrl.gInst().getRoleInfo()&&HangupCtrl.gInst().m_curStageId>0,null,{timeout:120000});await page.waitForTimeout(1200);
  await page.evaluate(()=>ViewMgr.gInst().closeExceptPointView({[ViewConst.mainUpUi]:true}));
 }
 async function open(){await tidy();await page.evaluate(()=>{MainCtrl.gInst().selectMainFunc(MainConst.funcGroup.city);SeTgtCtrl.gInst().openSevenTargetUi();});await page.waitForFunction(()=>{const v=ViewMgr.gInst().getViewByName(ViewConst.seTgtUi);return v?.visible&&v.info?.day_list.length===7&&v.list?.numElements>0;});await page.waitForTimeout(700);}
 async function mouse(target){await page.waitForTimeout(180);const point=await page.evaluate(target=>{
  const v=ViewMgr.gInst().getViewByName(ViewConst.seTgtUi);let control;
  if(target.kind==='day')control=v['dayGroup'+target.id];
  if(target.kind==='tab')control=v.tabList.getElementAt(target.id)?.tabBtn;
  if(target.kind==='row'){const list=v.listCollection,idx=list.source.findIndex(a=>a?.[0]?.[target.gift?'gift_id':'task_id']===target.id);control=v.list.getElementAt(idx)?.cpG2;}
  if(target.kind==='box')control=v['boxGroup'+target.id];
  if(target.kind==='recruit')control=ViewMgr.gInst().getViewByName(ViewConst.recruitUi)?.tenBtn1;
  if(target.kind==='reveal')control=ViewMgr.gInst().getViewByName(ViewConst[target.view])?.[target.button];
  if(!control?.visible||!control.stage)throw Error('Missing actual goal control '+JSON.stringify(target));const stage=control.stage,b=control.getTransformedBounds(stage),canvas=document.querySelector('canvas').getBoundingClientRect();
  const x=b.x+b.width/2,y=b.y+b.height/2;let hit=stage.$hitTest(x,y);while(hit&&hit!==control)hit=hit.parent;if(hit!==control)throw Error('Obscured goal control '+JSON.stringify(target));
  return{x:canvas.left+x*canvas.width/stage.stageWidth,y:canvas.top+y*canvas.height/stage.stageHeight};
 },target);assert.ok(point.x>0&&point.x<900&&point.y>0&&point.y<1100);await page.mouse.click(point.x,point.y);}
 async function select(day,tab){await tidy();if(await page.evaluate(day=>ViewMgr.gInst().getViewByName(ViewConst.seTgtUi).select_day!==day,day)){await mouse({kind:'day',id:day});await page.waitForFunction(day=>ViewMgr.gInst().getViewByName(ViewConst.seTgtUi).select_day===day,day);}
  const selected=await page.evaluate(tab=>ViewMgr.gInst().getViewByName(ViewConst.seTgtUi).tab_listCollection.getItemAt(tab)?.isSelect,tab);if(!selected)await mouse({kind:'tab',id:tab});await page.waitForTimeout(220);}
 async function row(id,gift=false){await page.evaluate(({id,gift})=>{const v=ViewMgr.gInst().getViewByName(ViewConst.seTgtUi),idx=v.listCollection.source.findIndex(a=>a?.[0]?.[gift?'gift_id':'task_id']===id);if(idx<0)throw Error('Missing goal row '+id);const h=v.list.getElementAt(0)?.height??180;v.content.viewport.scrollV=Math.max(0,Math.min(idx*(h+(v.list.layout?.gap??0)),v.content.viewport.contentHeight-v.content.height));},{id,gift});await page.waitForTimeout(350);}
 async function claim(id,day,tab,gift=false){await select(day,tab);await row(id,gift);const start=report.packets.length;await mouse({kind:'row',id,gift});assert.equal((await wait(start,gift?30906:30904)).res,1);await wait(start,30901);await page.waitForFunction(({id,gift})=>{const v=ViewMgr.gInst().getViewByName(ViewConst.seTgtUi),data=v.listCollection.source.find(a=>a?.[0]?.[gift?'gift_id':'task_id']===id)?.[0];return gift?data?.remain_num===0:data?.status===2;},{id,gift});await closeGain();}
 try{
  if(expired){
   for(let i=0;i<2;i++){await login(i);await page.evaluate(()=>MainCtrl.gInst().selectMainFunc(MainConst.funcGroup.city));await page.waitForFunction(()=>ViewMgr.gInst().getViewByName(ViewConst.cityMainUi)?.visible);const before=state(i),panel=await ask(30901);assert.equal(panel.end_time,0);await page.waitForFunction(()=>__goalDeleted.includes(NCityConst.EActivityId.sevenDayTarget));assert.equal((await ask(30906,{gift_id:i?4:2})).res,0);assert.deepEqual(state(i),before);await shot((rollback?'rollback':'expired')+'-original-entry-removed-'+i);assert.deepEqual(before.wallet,fixture.expected[i].wallet);assert.deepEqual(before.bag,fixture.expected[i].bag);assert.deepEqual(before.sevenGoal.gifts,fixture.expected[i].sevenGoal.gifts);}
   report.checks.push(rollback?'Third actual default-main process rolls World back: both owned ledgers stay closed, original activity entrance removed and unbought gifts denied without changing rewards':'Actual stop/cold boot after fixed end persists closure for newborn and historical roles, removes the original entrance and refuses new gift receipts');
  }else{
   await login(0);await open();assert.equal(await page.evaluate(()=>SeTgtCtrl.gInst().info.day),1);
   if(!cold){await mouse({kind:'day',id:2});assert.equal(await page.evaluate(()=>ViewMgr.gInst().getViewByName(ViewConst.seTgtUi).select_day),1);assert.equal((await ask(30904,{task_id:15})).res,0);await claim(1,1,0);await claim(1,1,3,true);await shot('01-newborn-login-and-free-gift-claimed');report.checks.push('Actual level-one original seven-target UI shows only day one; future mouse tab/claim refused; original login-task and free-gift buttons persist exact receipts');}
   else{assert.deepEqual(state(0).wallet,fixture.expected[0].wallet);assert.deepEqual(state(0).bag,fixture.expected[0].bag);assert.equal((await ask(30904,{task_id:1})).res,0);assert.equal((await ask(30906,{gift_id:1})).res,0);await shot('cold-newborn-original-claimed');report.checks.push('Real default-main cold restart restores newborn task/free-gift receipts and wallet/bag, and rejects duplicate original requests');}
   await login(1);await open();assert.equal(await page.evaluate(()=>SeTgtCtrl.gInst().info.day),7);
   if(!cold){
    // The actual UI keeps the same tab open between chained claims, exercising native30903 repainting.
    for(const id of [3,4,5,6,7,8])await claim(id,1,1);for(const id of [9,10,11,12,13,14])await claim(id,1,2);for(const id of [17,18,19,20,21,22])await claim(id,2,1);
    await claim(85,7,0);await claim(93,7,2);assert.equal(await page.evaluate(()=>SeTgtCtrl.gInst().info.finish_num),20);await shot('02-original-twenty-task-receipts');
    await tidy();const box=report.packets.length;await mouse({kind:'box',id:1});assert.equal((await wait(box,30905)).res,1);await closeGain();await shot('03-original-first-chest-claimed');
    await claim(1,1,3,true);await claim(2,1,3,true);report.checks.push('Twenty actual mouse task claims retain chain/claimed renderers on the same tab; first chest and free/150-gold original gift buttons commit their exact original receipts on historical source fixtures');
    await page.evaluate(()=>{ViewMgr.gInst().closeExceptPointView({[ViewConst.mainUpUi]:true});RecruitCtrl.gInst().showRecruitView();});await page.waitForFunction(()=>ViewMgr.gInst().getViewByName(ViewConst.recruitUi)?.tenBtn1?.stage);await page.waitForTimeout(700);const draw=report.packets.length;await mouse({kind:'recruit'});assert.equal((await wait(draw,30402)).res,1);
    const end=Date.now()+120000;let done=false;while(Date.now()<end){const s=await page.evaluate(()=>{const v=ViewMgr.gInst().getViewByName(ViewConst.recruitEffectUi),p=ViewMgr.gInst().getViewByName(ViewConst.heroPreviewUi);return{preview:!!(p?.visible&&p.cp9?.visible&&p.hero_bones?.isFinishLoaded&&!p.hero_bones.m_bonesCompleteCb),done:!!(v?.visible&&v.confirmBtn?.visible&&v.m_heroViews?.every(o=>o.visible))};});if(s.done){done=true;break;}if(s.preview){await page.waitForTimeout(900);await mouse({kind:'reveal',view:'heroPreviewUi',button:'cp9'});}else await page.waitForTimeout(150);}assert.ok(done,'Natural original ten-draw finishes');await shot('04-original-war-ten-draw-reveal');await mouse({kind:'reveal',view:'recruitEffectUi',button:'confirmBtn'});await page.waitForFunction(()=>!RecruitCtrl.gInst().m_isRecruiting);
    assert.equal(state(1).sevenGoal.counters.warRecruit,10);await page.evaluate(()=>ViewMgr.gInst().closeExceptPointView({[ViewConst.mainUpUi]:true}));await open();await claim(23,2,2);assert.equal(state(1).sevenGoal.tasks[23].claimed,true);await shot('05-real-recruit-goal-claimed');report.checks.push('Real original war ten-draw mouse button naturally reveals ten owned heroes, commits warRecruit10 and unlocks task23; actual goal claim persists once');
    fixture.expected=[state(0),state(1)];await fs.writeFile(fixtureFile,JSON.stringify(fixture,null,2));
   }else{
    const actual=state(1);for(const key of ['wallet','bag','hero'])assert.deepEqual(actual[key],fixture.expected[1][key]);assert.equal(actual.sevenGoal.tasks[23].claimed,true);assert.deepEqual(actual.sevenGoal.chests,[1]);assert.equal(actual.sevenGoal.counters.warRecruit,10);assert.equal((await ask(30905,{treasure_id:1})).res,0);assert.equal((await ask(30904,{task_id:23})).res,0);assert.equal((await ask(30906,{gift_id:2})).res,0);await shot('cold-historical-original-receipts');report.checks.push('Actual server stop/same-DB restart retains21 task receipts, first chest, original gifts,15 heroes and all economic values; replay requests cannot pay twice');
   }
  }
  report.nativeErrors.push(...await page.evaluate(()=>globalThis.__goalErrors??[]));report.canceledAudio=[];
  for(const r of [...report.resources])if(r.error==='net::ERR_ABORTED'&&new URL(r.url).pathname.endsWith('.m4a')){const response=await page.request.get(r.url);assert.equal(response.status(),200);const bytes=(await response.body()).length;assert.ok(bytes>0);report.canceledAudio.push({...r,verifiedStatus:200,bytes});report.resources.splice(report.resources.indexOf(r),1);}
  assert.deepEqual(report.errors,[]);assert.deepEqual(report.nativeErrors,[]);assert.deepEqual(report.resources,[]);report.passed=true;
 }catch(error){report.error=error.stack||String(error);process.exitCode=1;report.debug=await page?.evaluate(()=>({goal:SeTgtCtrl.gInst().info,visible:Object.keys(ViewConst).filter(k=>typeof ViewConst[k]==='string'&&ViewMgr.gInst().getViewByName(ViewConst[k])?.visible)})).catch(()=>null);await page?.screenshot({path:path.join(output,'failure.png')}).catch(()=>{});}
 finally{await fs.writeFile(path.join(output,'report.json'),JSON.stringify(report,(_k,v)=>typeof v==='bigint'?String(v):v,2));await browser.close();}
 console.log(JSON.stringify({output,passed:report.passed,checks:report.checks,error:report.error}));
}
main().catch(error=>{console.error(error);process.exitCode=1;});
