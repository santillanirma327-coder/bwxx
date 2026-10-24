const assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path');
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright-core');
async function main(){
 const {Db}=await import('../src/db/db.ts'),{Repo}=await import('../src/db/repo.ts'),{Player}=await import('../src/game/player.ts');
 const {addByLabel,getByLabel}=await import('../src/game/services/wallet.ts'),{addItem,countItem}=await import('../src/game/services/item.ts');
 const {getHeroes}=await import('../src/game/modules/hero.ts'),{decode,ByteReader}=await import('../src/net/codec.ts');
 const {GameData}=await import('../src/data/configLoader.ts'),{limitedRecruitTerm,limitedRecruitPool}=await import('../src/game/services/limitedRecruit.ts');
 const stamp=Date.now(),root=path.resolve(__dirname,'../data/runtime-verification'),output=path.join(root,'limited-recruit-browser-'+stamp);
 await fs.mkdir(output,{recursive:true});
 const report={isolatedFixture:true,checks:[],errors:[],failedRequests:[]},json=v=>JSON.stringify(v,(_,v)=>typeof v==='bigint'?String(v):v,2);
 const withRepo=fn=>{const db=new Db(path.join(root,'game.db'));try{return fn(new Repo(db));}finally{db.close();}};
 const world={deps:{data:new GameData(path.join(__dirname,'../data/config')),config:{openTime:0}},now:()=>Date.parse('2026-10-23T12:00:00+08:00')/1000};
 const term=limitedRecruitTerm(world),ups=limitedRecruitPool(world,term).rows.filter(r=>r.type===1).map(r=>r.hero_id);
 const roles=withRepo(repo=>[0,1].map(i=>{
  const account='limited_native_'+stamp+'_'+i,a=repo.findOrCreateAccount({account,zoneId:1});
  const p=new Player(repo,repo.createRole({accountId:a.id,zoneId:1,name:'限招'+String(stamp).slice(-5)+i,lev:200,career:0,sex:1,realm:0,gold:0}));
  addByLabel(p,'gold',10000);addItem(p,1000180,i?1:10);
  if(i)p.set('limitedRecruit',{start:term.start,unique:term.id,total:59,sinceUp:59,freeAt:0,claimed:[]});
  assert.equal(p.flush(true),true);return{account,rid:p.rid};
 }));report.roles=roles;
 const state=role=>withRepo(repo=>{const p=new Player(repo,repo.getRole(role.rid));return{gold:getByLabel(p,'gold'),exp:getByLabel(p,'hero_exp'),tokens:countItem(p,1000180),
  heroes:getHeroes(p).heroes,save:repo.loadModule(p.rid,'limitedRecruit',{}),bag:repo.loadModule(p.rid,'bag',{})};});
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
  await clean();await page.evaluate(()=>PropitiousActivityCtrl.gInst().openPropitiousActivityUi(25));
  await page.waitForFunction(()=>ViewMgr.gInst().getViewByName(ViewConst.propitiousActivityMainUi)?.m_pageGroup?.[25]?.m_curModel?.scmd19036Data?.activity_id===1103);
  await clean({[await page.evaluate(()=>ViewConst.propitiousActivityMainUi)]:true});
 };
 const click=button=>page.evaluate(button=>ViewMgr.gInst().getViewByName(ViewConst.propitiousActivityMainUi).m_pageGroup[25][button].dispatchEventWith(egret.TouchEvent.TOUCH_TAP,true),button);
 const reward=async(name)=>{
  const end=Date.now()+120000;
  let done=false;
  while(Date.now()<end){
   const status=await page.evaluate(()=>{
    const p=ViewMgr.gInst().getViewByName(ViewConst.heroPreviewUi),v=ViewMgr.gInst().getViewByName(ViewConst.swingGiftEffectUi);
    return{preview:!!(p?.visible&&p.cp9?.visible&&p.cp5?.visible&&p.hero_bones?.isFinishLoaded&&!p.hero_bones.m_bonesCompleteCb),
     done:!!(v?.confirmBtn?.visible&&v.m_heroViewGroup?.length===v.m_heroDataGroup?.length&&v.m_heroViewGroup.every(r=>r.visible))};
   });
   if(status.done){done=true;break;}
   if(status.preview){
    await page.waitForTimeout(1000);
    await page.evaluate(()=>{const p=ViewMgr.gInst().getViewByName(ViewConst.heroPreviewUi);if(p?.visible)p.cp9.dispatchEventWith(egret.TouchEvent.TOUCH_TAP,true);});
   }else await page.waitForTimeout(150);
  }
  assert.ok(done,'Full native reveal and hero previews must complete');
  if(name)await page.screenshot({path:path.join(output,name)});
  await page.evaluate(()=>ViewMgr.gInst().getViewByName(ViewConst.swingGiftEffectUi).confirmBtn.dispatchEventWith(egret.TouchEvent.TOUCH_TAP,true));
  await clean({[await page.evaluate(()=>ViewConst.propitiousActivityMainUi)]:true});
 };
 const draw=async(button,paid=false,name)=>{
  const begin=packets.length;await click(button);
  if(paid){await page.waitForFunction(()=>ViewMgr.gInst().getViewByName(ViewConst.recruitTipsUi)?.confirmBtn);
   await page.evaluate(()=>ViewMgr.gInst().getViewByName(ViewConst.recruitTipsUi).confirmBtn.dispatchEventWith(egret.TouchEvent.TOUCH_TAP,true));}
  const r=await wait(begin,19037);assert.equal(r.res,1);console.log(json({draw:button,times:r.times,total:r.cur_stage}));await reward(name);return r;
 };
 const query=()=>native(19036,()=>SwingGiftCtrl.gInst().send19036(1103));
 let clockChanged=false;
 try{
  await login();clockChanged=true;await ask(10110,{cmd:'设服务器时间 2026-10-23 12:00:00'});await login();await open();
  const initial=state(roles[0]),info=await query();assert.equal(info.left_free_times,1);assert.equal(info.status,1);assert.equal(info.stage_list.length,5);
  assert.deepEqual(info.hero_ids.map(h=>h.base_id),ups);
  assert.equal(await page.evaluate(()=>ViewMgr.gInst().getViewByName(ViewConst.propitiousActivityMainUi).m_pageGroup[25].recordBtn.visible),false);
  await draw('freeBtn1',false,'01-native-free-hero.png');assert.equal(state(roles[0]).gold,initial.gold);assert.equal(state(roles[0]).tokens,10);
  assert.equal(state(roles[0]).heroes.length-initial.heroes.length,1);assert.equal(state(roles[0]).exp-initial.exp,5000);
  const tenBefore=state(roles[0]);await draw('onceBtn2',false,'02-native-ten-heroes.png');
  const tenAfter=state(roles[0]);assert.equal(tenAfter.tokens,0);assert.equal(tenAfter.gold,initial.gold);assert.equal(tenAfter.save.total,11);
  assert.ok(tenAfter.heroes.slice(tenBefore.heroes.length).some(h=>h.star>=4));
  const cr=await native(19039,()=>ViewMgr.gInst().getViewByName(ViewConst.propitiousActivityMainUi).m_pageGroup[25].stageGroup.dispatchEventWith(egret.TouchEvent.TOUCH_TAP,true));
  assert.equal(cr.res,1);assert.equal(cr.stage_list[0].status,2);assert.equal(state(roles[0]).tokens,2);
  await clean({[await page.evaluate(()=>ViewConst.propitiousActivityMainUi)]:true});assert.equal((await native(19039,()=>SwingGiftCtrl.gInst().send19039(10))).res,0);
  for(let n=0;n<2;n++)await draw('onceBtn1');
  const pb=state(roles[0]);await draw('onceBtn1',true);assert.equal(state(roles[0]).gold,pb.gold-220);
  await draw('onceBtn2',true,'03-native-paid-ten.png');assert.equal(state(roles[0]).gold,pb.gold-2220);assert.equal(state(roles[0]).save.total,24);
  assert.equal(state(roles[0]).heroes.length-initial.heroes.length,24);
  await page.screenshot({path:path.join(output,'04-native-progress.png')});
  report.checks.push('Native1103 three UP models, free complete hero,10token ten with four-star minimum,10stage2token claim/duplicate rejection,token singles and real220/2000 confirmation;24 complete heroes with full animations');
  const durable=state(roles[0]);await login();await open();assert.deepEqual(state(roles[0]),durable);assert.equal((await query()).cur_stage,24);
  await login(roles[1]);await open();const r=await draw('freeBtn1',false,'05-native-sixtieth-up.png');
  assert.equal(r.left_up_times,60);assert.equal(r.cur_stage,60);assert.ok(ups.includes(r.hero_list[0].base_id));
  const pity=state(roles[1]);assert.equal(pity.heroes.at(-1).star,5);assert.equal(pity.gold,10000);assert.equal(pity.tokens,1);
  await login(roles[1]);await open();assert.deepEqual(state(roles[1]),pity);
  report.checks.push('Sixtieth actual native draw guarantees current UP complete five-star, resets60 and persists after relogin');
  await login();await ask(10110,{cmd:'设服务器时间 2026-10-24 12:01:00'});await login();await open();assert.equal((await query()).left_free_times,1);
  await draw('freeBtn1');assert.equal(state(roles[0]).gold,durable.gold);assert.equal(state(roles[0]).save.total,25);
  await ask(10110,{cmd:'设服务器时间 2026-10-23 12:00:00'});await login();await open();assert.equal((await query()).left_free_times,0);
  await ask(10110,{cmd:'设服务器时间 2026-10-26 12:00:00'});await login();await open();
  assert.equal((await query()).cur_stage,0);await draw('freeBtn1');assert.equal(state(roles[0]).save.total,1);
  await ask(10110,{cmd:'设服务器时间 2026-10-23 12:00:00'});
  assert.equal((await query()).status,2);assert.equal((await native(19037,()=>SwingGiftCtrl.gInst().send19037(1))).res,0);
  report.checks.push('24hour free and next weekly template/reset work forwards, rollback cannot repeat free or reopen prior event');
  assert.deepEqual(report.errors,[]);assert.deepEqual(report.failedRequests,[]);report.passed=true;
 }catch(e){report.passed=false;report.failure=e.stack||String(e);process.exitCode=1;await page.screenshot({path:path.join(output,'failure.png')}).catch(()=>{});}
 finally{
  if(clockChanged)try{await ask(10110,{cmd:'恢复服务器时间'});report.clockRestored=true;}catch(e){report.passed=false;report.clockFailure=String(e);process.exitCode=1;}
  await fs.writeFile(path.join(output,'report.json'),json(report));await fs.writeFile(path.join(output,'packets.json'),json(packets));
  await browser.close();console.log(json({output,...report}));
 }
}
main().catch(e=>{console.error(e);process.exitCode=1;});
