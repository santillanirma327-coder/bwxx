// Original seeded fragment draw reaches the exact signed boundary, with real mouse rejection and cold recovery.
'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path');
const {chromium,settings}=require('./browserRuntime.cjs');
async function main(){
  const rt=settings(),cold=process.argv.includes('--cold'),ITEM=14040010,MAX=2147483647;
  assert.equal(rt.origin,'http://127.0.0.1:21310');assert.equal(process.env.WS_PORT,'21311');assert.ok(rt.dbFile.split(path.sep).includes('artifact-search-reward-bounds'));
  const {Db}=await import('../src/db/db.ts'),{Repo}=await import('../src/db/repo.ts'),{Player}=await import('../src/game/player.ts');
  const {getArtifactSave}=await import('../src/game/modules/artifact.ts'),{createHero}=await import('../src/game/modules/hero.ts'),{ByteReader,decode}=await import('../src/net/codec.ts');
  const output=path.join(rt.outputRoot,'bounds-browser-'+Date.now()),fixtureFile=path.join(rt.outputRoot,'fixture.json');await fs.mkdir(output,{recursive:true});
  const dbCall=fn=>{const db=new Db(rt.dbFile);try{return fn(new Repo(db));}finally{db.close();}};
  const fixture=cold?JSON.parse(await fs.readFile(fixtureFile,'utf8')):dbCall(repo=>{
    const roles=[];for(const extra of [0,1]){
      const account='artifact_search_bounds_'+Date.now()+'_'+extra,a=repo.findOrCreateAccount({account,zoneId:1}),p=new Player(repo,repo.createRole({accountId:a.id,zoneId:1,name:extra?'搜寻超限拒绝':'搜寻精确上限',lev:160,career:0,sex:1,realm:0,gold:0}));
      p.set('hero',{heroes:[createHero(105010,1,100,6)],next_id:2,max_num:100,buy_count:0});p.set('formation',{pos:{1:1}});p.set('wallet',{res:{'-3':6000}});p.set('bag',{items:[{id:1000,base_id:ITEM,num:MAX-2+extra,bind:1}],next_id:1001});
      const s=getArtifactSave(p);s.free_used=1;s.total_draws=1;p.markDirty('artifact');assert.ok(p.flush(true));roles.push({account,rid:p.rid});
    }return{role:roles[0],overflow:roles[1]};
  });
  const state=role=>dbCall(repo=>Object.fromEntries(['artifact','bag','wallet'].map(key=>[key,repo.loadModule(role.rid,key,null)])));
  const qty=s=>s.bag.items.filter(i=>i.base_id===ITEM).reduce((n,i)=>n+i.num,0),report={passed:false,cold,checks:[],packets:[],errors:[],nativeErrors:[],failedRequests:[]};
  const recv=JSON.parse(await fs.readFile(path.join(__dirname,'../data/protocol/recv.json'))),browser=await chromium.launch({headless:true});let page;
  const wait=async(start,cmd)=>{for(let n=0;n<400;n++){const p=report.packets.slice(start).find(p=>p.cmd===cmd);if(p)return p.data;await page.waitForTimeout(50);}throw Error('Missing '+cmd);};
  const shot=async name=>{await page.waitForTimeout(500);await page.screenshot({path:path.join(output,name+'.png')});};
  const login=async role=>{
    await page.goto(rt.origin+'/index.html');await page.waitForFunction(()=>globalThis.LoginCtrl?.gLoginCtrl?.m_sltPoy);await page.evaluate(a=>LoginCtrl.gInst().startLogin(a),role.account);await page.waitForFunction(()=>!!LoginCtrl.gInst().m_curSelectServerData);await page.evaluate(()=>LoginCtrl.gInst().connectServer());
    await page.waitForFunction(()=>!!RoleCtrl.gInst().getRoleInfo()&&HangupCtrl.gInst().m_curStageId>0,null,{timeout:120000});
    await page.evaluate(()=>{globalThis.__boundsErrors=[];const net=NetMgr.gInst(),dispatch=net.dispatchEvent;net.dispatchEvent=function(){try{return dispatch.apply(this,arguments);}catch(e){__boundsErrors.push(e.stack||String(e));throw e;}};ViewMgr.gInst().closeExceptPointView({[ViewConst.mainUpUi]:true});GACtrl.gInst().showLtUi();GACtrl.gInst().send31401();});
    await page.waitForFunction(()=>ViewMgr.gInst().getViewByName(ViewConst.gALtUi)?.freeBtn1?.visible&&GACtrl.gInst().scmd31401Data);await page.waitForTimeout(700);
  };
  const draw=async()=>{
    await page.waitForTimeout(300);const point=await page.evaluate(()=>{const button=ViewMgr.gInst().getViewByName(ViewConst.gALtUi).freeBtn1,stage=button.stage,b=button.getTransformedBounds(stage),c=document.querySelector('canvas').getBoundingClientRect(),x=b.x+b.width/2,y=b.y+b.height/2;let hit=stage.$hitTest(x,y);while(hit&&hit!==button)hit=hit.parent;if(hit!==button)throw Error('Native free button obscured');return{x:c.left+x*c.width/stage.stageWidth,y:c.top+y*c.height/stage.stageHeight};});
    const start=report.packets.length;await page.mouse.click(point.x,point.y);return{start,response:await wait(start,31402)};
  };
  const closeReward=async()=>{await page.waitForTimeout(1800);await page.evaluate(()=>{const v=ViewMgr.gInst();if(v.viewIsVisible(ViewConst.backpackGetAwardTipsUi))v.getViewByName(ViewConst.backpackGetAwardTipsUi).closeGetAwardUi();});await page.waitForTimeout(400);};
  try{
    page=await browser.newPage({viewport:{width:900,height:1100}});page.on('pageerror',e=>report.errors.push(e.stack||e.message));page.on('requestfailed',r=>report.failedRequests.push({url:r.url(),error:r.failure()?.errorText}));page.on('response',r=>{if(r.status()>=400)report.failedRequests.push({url:r.url(),status:r.status()});});
    page.on('websocket',ws=>{assert.equal(new URL(ws.url()).port,process.env.WS_PORT);ws.on('framereceived',f=>{if(typeof f.payload==='string')return;const b=Buffer.from(f.payload),cmd=b.readUInt16LE(4);if([31402,17000,17021].includes(cmd))report.packets.push({cmd,data:decode(recv[cmd],new ByteReader(b.subarray(6)))});});});
    if(!cold){
      await login(fixture.overflow);const before=state(fixture.overflow),result=await draw();assert.equal(result.response.res,0);assert.match(result.response.msg,/上限/);await page.waitForTimeout(350);assert.deepEqual(state(fixture.overflow),before);assert.ok(!report.packets.slice(result.start).some(p=>p.cmd===17021));await shot('warm-original-fragment-overflow-refused');report.nativeErrors.push(...await page.evaluate(()=>__boundsErrors));
      report.checks.push('Original free mouse on actual102-row seeded stream refuses fragment2147483646 +2, retaining quota,cursor,gold,SQL and no reward popup');
    }
    await login(fixture.role);if(!cold){
      const before=state(fixture.role),result=await draw();assert.equal(result.response.res,1);assert.deepEqual(result.response.item_list,[{base_id:ITEM,num:2}]);assert.equal(result.response.left_free_times,1);await closeReward();const s=state(fixture.role);
      assert.equal(qty(s),MAX);assert.equal(s.wallet.res['-3'],6000);assert.equal(s.wallet.res['-77'],5000);assert.equal(s.artifact.free_used,2);assert.equal(s.artifact.total_draws,2);assert.equal(qty(before),MAX-2);
      assert.ok(report.packets.slice(result.start).some(p=>p.cmd===17000&&p.data.storagetype===2&&p.data.items.some(i=>i.id===1000&&i.quantity===MAX)));await page.waitForFunction(()=>PropsCtrl.gInst().findGoodsNum(14040010)===2147483647&&RoleCtrl.gInst().getRoleInfo().knife_stone===5000);await shot('warm-exact-fragment-maximum-with-full-bonus');
      fixture.expected=s;await fs.writeFile(fixtureFile,JSON.stringify(fixture,null,2));report.checks.push('Exact native signed maximum2147483647 reaches SQL,R17000 and original bag with full5000 bonus; free2/cursor2 and6000 gold remain exact');
    }else{
      assert.deepEqual(state(fixture.role),fixture.expected);await page.waitForFunction(()=>PropsCtrl.gInst().findGoodsNum(14040010)===2147483647);assert.equal(await page.evaluate(()=>GACtrl.gInst().scmd31401Data.left_free_times),1);
      const result=await draw();assert.equal(result.response.res,1);assert.deepEqual(result.response.item_list,[{base_id:63,num:20000}]);await closeReward();const s=state(fixture.role);assert.equal(qty(s),MAX);assert.equal(s.artifact.total_draws,3);assert.equal(s.artifact.free_used,3);assert.equal(s.wallet.res['-3'],6000);assert.equal(s.wallet.res['-77'],10000);assert.equal(s.bag.items.filter(i=>i.base_id===63).reduce((n,i)=>n+i.num,0),20000);await shot('cold-maximum-retained-next-real-draw');
      report.checks.push('Actual stopped/restarted same-role client retains exact maximum and full bonus; next seeded original free draw is20000 physical stones plus5000 wallet bonus, no fragment mutation or debit');
    }
    report.nativeErrors.push(...await page.evaluate(()=>__boundsErrors));const failures=[];for(const f of report.failedRequests){if(f.error==='net::ERR_ABORTED'&&/\.(m4a|mp3|ogg)$/i.test(new URL(f.url).pathname)){const r=await fetch(f.url);assert.equal(r.status,200);assert.match(r.headers.get('content-type')??'',/^audio\//);assert.ok((await r.arrayBuffer()).byteLength>0);}else failures.push(f);}report.failedRequests=failures;
    assert.equal(dbCall(repo=>repo.db.get('PRAGMA integrity_check').integrity_check),'ok');assert.deepEqual(report.errors,[]);assert.deepEqual(report.nativeErrors,[]);assert.deepEqual(report.failedRequests,[]);report.passed=true;
  }catch(e){report.fatal=e.stack||String(e);if(page)await page.screenshot({path:path.join(output,'failure.png')});throw e;}finally{await fs.writeFile(path.join(output,'report.json'),JSON.stringify(report,null,2));await browser.close();}
  console.log(JSON.stringify({passed:true,cold,output,checks:report.checks},null,2));
}
main().catch(e=>{console.error(e);process.exitCode=1;});
