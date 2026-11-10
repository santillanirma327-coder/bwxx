// Real native mouse draws across isolated Shanghai world midnight and actual restart.
'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path');
const {chromium,settings}=require('./browserRuntime.cjs');
async function main(){
  const rt=settings(),cold=process.argv.includes('--cold');assert.equal(rt.origin,'http://127.0.0.1:21320');assert.equal(process.env.WS_PORT,'21321');assert.ok(rt.dbFile.split(path.sep).includes('artifact-search-world-clock'));
  const {Db}=await import('../src/db/db.ts'),{Repo}=await import('../src/db/repo.ts'),{Player}=await import('../src/game/player.ts');
  const {createHero}=await import('../src/game/modules/hero.ts'),{ByteReader,decode}=await import('../src/net/codec.ts');
  const output=path.join(rt.outputRoot,'clock-browser-'+Date.now()),fixtureFile=path.join(rt.outputRoot,'fixture.json');await fs.mkdir(output,{recursive:true});
  const dbCall=fn=>{const db=new Db(rt.dbFile);try{return fn(new Repo(db));}finally{db.close();}};
  const day=seconds=>new Date((seconds+28800)*1000).toISOString().slice(0,10);
  const boundary=Math.floor((Math.floor(Date.now()/1000)+28800)/86400)*86400-28800+86400;
  const fixture=cold?JSON.parse(await fs.readFile(fixtureFile,'utf8')):dbCall(repo=>{
    const account='artifact_clock_'+Date.now(),a=repo.findOrCreateAccount({account,zoneId:1});
    const p=new Player(repo,repo.createRole({accountId:a.id,zoneId:1,name:'神器世界日界',lev:160,career:0,sex:1,realm:0,gold:0}));
    p.set('hero',{heroes:[createHero(105010,1,100,6)],next_id:2,max_num:100,buy_count:0});p.set('formation',{pos:{1:1}});p.set('wallet',{res:{'-3':6000}});p.set('bag',{items:[],next_id:1000});
    p.set('artifact',{day:day(boundary-1),free_used:3,buy_used:10,total_draws:100,next_free_time:0,active:0,owned:{},metadata:{keep:27}});assert.ok(p.flush(true));return{account,rid:p.rid,boundary};
  });
  const state=()=>dbCall(repo=>Object.fromEntries(['artifact','bag','wallet'].map(key=>[key,repo.loadModule(fixture.rid,key,null)])));
  const recv=JSON.parse(await fs.readFile(path.join(__dirname,'../data/protocol/recv.json'))),report={passed:false,cold,checks:[],packets:[],requests:[],errors:[],nativeErrors:[],failedRequests:[]};
  const browser=await chromium.launch({headless:true});let page;
  const wait=async(start,cmd)=>{for(let i=0;i<400;i++){const packet=report.packets.slice(start).find(p=>p.cmd===cmd);if(packet)return packet.data;await page.waitForTimeout(50);}throw Error('Missing '+cmd);};
  const ask=async(cmd,data={})=>{const start=report.packets.length;await page.evaluate(([cmd,data])=>NetMgr.gInst().sendMsg(cmd,data),[cmd,data]);return wait(start,cmd);};
  const clock=async seconds=>assert.match(JSON.stringify(await ask(10110,{cmd:'设服务器时间 '+seconds})),/已设为/);
  const query=async()=>{const start=report.packets.length;await page.evaluate(()=>GACtrl.gInst().send31401());return wait(start,31401);};
  const dismiss=async()=>page.evaluate(()=>ViewMgr.gInst().closeExceptPointView({[ViewConst.mainUpUi]:true,[ViewConst.gALtUi]:true}));
  const shot=async name=>{await page.waitForTimeout(700);await dismiss();await page.screenshot({path:path.join(output,name+'.png')});};
  const mouse=async(view,key)=>{
    await page.waitForTimeout(350);const point=await page.evaluate(({view,key})=>{const button=ViewMgr.gInst().getViewByName(ViewConst[view])?.[key];if(!button?.stage||!button.visible)throw Error('Native button unavailable '+view+'/'+key);
      const stage=button.stage,b=button.getTransformedBounds(stage),c=document.querySelector('canvas').getBoundingClientRect(),x=b.x+b.width/2,y=b.y+b.height/2;
      let hit=stage.$hitTest(x,y);while(hit&&hit!==button)hit=hit.parent;if(hit!==button)throw Error('Native button obscured '+view+'/'+key);return{x:c.left+x*c.width/stage.stageWidth,y:c.top+y*c.height/stage.stageHeight};
    },{view,key});await page.mouse.click(point.x,point.y);
  };
  const draw=async kind=>{
    await dismiss();
    const start=report.packets.length;await mouse('gALtUi',kind==='free'?'freeBtn1':'onceBtn1');
    if(kind==='gold'){await page.waitForFunction(()=>ViewMgr.gInst().getViewByName(ViewConst.recruitTipsUi)?.confirmBtn?.stage);await mouse('recruitTipsUi','confirmBtn');}
    const r=await wait(start,31402);assert.equal(r.res,1);assert.equal(r.times,1);assert.ok(r.item_list.length>0);
    await page.waitForTimeout(1700);await page.evaluate(()=>{const views=ViewMgr.gInst();if(views.viewIsVisible(ViewConst.gALtRslt))views.getViewByName(ViewConst.gALtRslt).closeGetAwardUi();});
    await page.waitForTimeout(350);await page.evaluate(()=>{const views=ViewMgr.gInst();if(views.viewIsVisible(ViewConst.backpackGetAwardTipsUi))views.getViewByName(ViewConst.backpackGetAwardTipsUi).closeGetAwardUi();});
    await page.waitForFunction(()=>!ViewMgr.gInst().viewIsVisible(ViewConst.backpackGetAwardTipsUi)&&!ViewMgr.gInst().viewIsVisible(ViewConst.gALtRslt));return r;
  };
  try{
    page=await browser.newPage({viewport:{width:900,height:1100}});page.on('pageerror',e=>report.errors.push(e.stack||e.message));page.on('requestfailed',r=>report.failedRequests.push({url:r.url(),error:r.failure()?.errorText}));page.on('response',r=>{if(r.status()>=400)report.failedRequests.push({url:r.url(),status:r.status()});});
    page.on('websocket',ws=>{assert.equal(new URL(ws.url()).port,process.env.WS_PORT);ws.on('framesent',f=>{if(typeof f.payload!=='string')report.requests.push(Buffer.from(f.payload).readUInt16LE(4));});ws.on('framereceived',f=>{if(typeof f.payload==='string')return;const b=Buffer.from(f.payload),cmd=b.readUInt16LE(4);if([10110,31401,31402,17021].includes(cmd))report.packets.push({cmd,data:decode(recv[cmd],new ByteReader(b.subarray(6)))});});});
    await page.goto(rt.origin+'/index.html');await page.waitForFunction(()=>globalThis.LoginCtrl?.gLoginCtrl?.m_sltPoy);await page.evaluate(a=>LoginCtrl.gInst().startLogin(a),fixture.account);await page.waitForFunction(()=>!!LoginCtrl.gInst().m_curSelectServerData);await page.evaluate(()=>LoginCtrl.gInst().connectServer());
    await page.waitForFunction(()=>!!RoleCtrl.gInst().getRoleInfo()&&HangupCtrl.gInst().m_curStageId>0,null,{timeout:120000});
    await page.evaluate(()=>{globalThis.__clockErrors=[];const net=NetMgr.gInst(),dispatch=net.dispatchEvent;net.dispatchEvent=function(){try{return dispatch.apply(this,arguments);}catch(e){__clockErrors.push(e.stack||String(e));throw e;}};});
    await clock(fixture.boundary-120);await page.evaluate(()=>{ViewMgr.gInst().closeExceptPointView({[ViewConst.mainUpUi]:true});GACtrl.gInst().showLtUi();GACtrl.gInst().send31401();});await page.waitForFunction(()=>ViewMgr.gInst().getViewByName(ViewConst.gALtUi)?.visible&&GACtrl.gInst().scmd31401Data);
    if(!cold){
      const initial=state(),before=await query();assert.equal(before.left_free_times,0);assert.equal(before.left_buy_times,0);assert.equal(before.next_free_time,fixture.boundary);assert.deepEqual(state(),initial);await shot('warm-before-midnight-exhausted');
      await clock(fixture.boundary+2);const reset=await query();assert.equal(reset.left_free_times,3);assert.equal(reset.left_buy_times,10);assert.deepEqual(state(),initial);await shot('warm-midnight-readonly-three-free');
      for(let i=1;i<=3;i++){const r=await draw('free');assert.equal(r.left_free_times,3-i);const s=state();assert.equal(s.artifact.day,day(fixture.boundary));assert.equal(s.artifact.free_used,i);assert.equal(s.artifact.buy_used,0);assert.equal(s.artifact.total_draws,100+i);assert.equal(s.wallet.res['-3'],6000);}
      let s=state();await clock(fixture.boundary-3600);const rollback=await query();assert.equal(rollback.left_free_times,0);assert.equal(rollback.left_buy_times,10);assert.equal(rollback.next_free_time,fixture.boundary+86400);assert.deepEqual(state(),s);await shot('warm-rollback-keeps-exhausted-future-day');
      await draw('gold');s=state();assert.equal(s.wallet.res['-3'],5780);assert.equal(s.artifact.buy_used,1);assert.equal(s.artifact.total_draws,104);assert.equal(s.artifact.free_used,3);assert.deepEqual(s.artifact.metadata,{keep:27});await shot('warm-rollback-real-paid-220');
      fixture.expected=s;await fs.writeFile(fixtureFile,JSON.stringify(fixture,null,2));report.checks.push('Original panel exhausted before Shanghai midnight; readonly next-day projection returns3/10 without writes; three actual free mouse draws persist one reset and original cursor101..103 with6000 gold');report.checks.push('World rollback retains future-day exhaustion and next refresh at following midnight; real original paid confirmation charges exactly220,5780 gold,buy1,cursor104');
    }else{
      const expected=structuredClone(fixture.expected);
      // Existing login migration converts original pool physical62/63 to wallet iron/stones.
      for(const [baseId,attr] of [[62,-80],[63,-77]]){const amount=expected.bag.items.filter(i=>i.base_id===baseId).reduce((n,i)=>n+i.num,0);expected.bag.items=expected.bag.items.filter(i=>i.base_id!==baseId);if(amount)expected.wallet.res[attr]=(expected.wallet.res[attr]??0)+amount;}
      assert.deepEqual(state(),expected);const r=await query();assert.equal(r.left_free_times,0);assert.equal(r.left_buy_times,9);assert.equal(r.next_free_time,fixture.boundary+86400);assert.deepEqual(state(),expected);await shot('cold-future-day-counter-and-rewards');
      await clock(fixture.boundary+2);assert.equal((await query()).left_free_times,0);await draw('gold');const s=state();assert.equal(s.wallet.res['-3'],5560);assert.equal(s.artifact.day,day(fixture.boundary));assert.equal(s.artifact.free_used,3);assert.equal(s.artifact.buy_used,2);assert.equal(s.artifact.total_draws,105);assert.deepEqual(s.artifact.metadata,{keep:27});await shot('cold-next-paid-no-duplicate-free');report.checks.push('Actual stopped/restarted same role and SQL retains rewards,metadata,new-day consumption under earlier world time; re-advancing to same day grants no duplicate free; next actual paid draw is220,5560 gold,buy2,cursor105');
    }
    assert.match(JSON.stringify(await ask(10110,{cmd:'恢复服务器时间'})),/已恢复/);report.clockRestored=true;report.nativeErrors.push(...await page.evaluate(()=>__clockErrors));
    const failures=[];for(const f of report.failedRequests){if(f.error==='net::ERR_ABORTED'&&/\.(m4a|mp3|ogg)$/i.test(new URL(f.url).pathname)){const r=await fetch(f.url);assert.equal(r.status,200);assert.match(r.headers.get('content-type')??'',/^audio\//);assert.ok((await r.arrayBuffer()).byteLength>0);}else failures.push(f);}report.failedRequests=failures;
    assert.ok(report.requests.includes(31402));assert.equal(dbCall(repo=>repo.db.get('PRAGMA integrity_check').integrity_check),'ok');assert.deepEqual(report.errors,[]);assert.deepEqual(report.nativeErrors,[]);assert.deepEqual(report.failedRequests,[]);report.passed=true;
  }catch(e){report.fatal=e.stack||String(e);if(page)await page.screenshot({path:path.join(output,'failure.png')});throw e;}
  finally{if(page&&!report.clockRestored)try{await ask(10110,{cmd:'恢复服务器时间'});report.clockRestored=true;}catch(e){report.clockRestoreError=String(e);}await fs.writeFile(path.join(output,'report.json'),JSON.stringify(report,null,2));await browser.close();}
  console.log(JSON.stringify({passed:true,cold,output,checks:report.checks},null,2));
}
main().catch(e=>{console.error(e);process.exitCode=1;});
