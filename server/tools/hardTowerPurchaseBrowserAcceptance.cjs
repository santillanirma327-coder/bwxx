// Hard tower purchase buttons and paid sweeps through real canvas mouse controls.
'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path');
const {chromium,settings}=require('./browserRuntime.cjs');
async function main(){
  const rt=settings(),cold=process.argv.includes('--cold');assert.equal(rt.origin,'http://127.0.0.1:21200');assert.equal(process.env.WS_PORT,'21201');assert.ok(rt.dbFile.split(path.sep).includes('hard-tower-purchase'));
  const {Db}=await import('../src/db/db.ts'),{Repo}=await import('../src/db/repo.ts'),{Player}=await import('../src/game/player.ts');
  const {createHero}=await import('../src/game/modules/hero.ts'),{ByteReader,decode}=await import('../src/net/codec.ts');
  const output=path.join(rt.outputRoot,'purchase-browser-'+Date.now()),fixtureFile=path.join(rt.outputRoot,'fixture.json');await fs.mkdir(output,{recursive:true});
  const dbCall=fn=>{const db=new Db(rt.dbFile);try{return fn(new Repo(db));}finally{db.close();}};
  const fixture=cold?JSON.parse(await fs.readFile(fixtureFile,'utf8')):dbCall(repo=>{
    const account='hard_purchase_'+Date.now(),a=repo.findOrCreateAccount({account,zoneId:1}),p=new Player(repo,repo.createRole({accountId:a.id,zoneId:1,name:'困难购次',lev:200,career:0,sex:1,realm:0,gold:0}));
    p.set('wallet',{res:{'-3':600}});p.set('hero',{heroes:[createHero(105010,1,160,10)],next_id:2,max_num:100,buy_count:0});p.set('formation',{pos:{1:1}});
    p.set('rgman',{hard_pass:20,day:new Date(Date.now()+28800000).toISOString().slice(0,10),free_used:2,buy:0,buy_used:0,draws:[20],emb:{44:{1:1}},metadata:{keep:7}});assert.ok(p.flush(true));return{account,rid:p.rid};
  });
  const state=()=>dbCall(repo=>Object.fromEntries(['wallet','rgman','bag'].map(key=>[key,repo.loadModule(fixture.rid,key,null)])));
  const recv=JSON.parse(await fs.readFile(path.join(__dirname,'../data/protocol/recv.json'))),report={passed:false,cold,checks:[],packets:[],errors:[],nativeErrors:[],failedRequests:[]};
  const browser=await chromium.launch({headless:true});let page;
  const wait=async(start,cmd)=>{for(let n=0;n<400;n++){const p=report.packets.slice(start).find(p=>p.cmd===cmd);if(p)return p.data;await page.waitForTimeout(50);}throw Error('Missing '+cmd);};
  const mouse=async(view,key)=>{const point=await page.evaluate(([view,key])=>{const button=ViewMgr.gInst().getViewByName(ViewConst[view])[key];if(!button?.stage||!button.visible||!button.touchEnabled)throw Error('Native button unavailable '+view+'/'+key);
    const stage=button.stage,b=button.getTransformedBounds(stage),c=document.querySelector('canvas').getBoundingClientRect(),x=b.x+b.width/2,y=b.y+b.height/2;let hit=stage.$hitTest(x,y);while(hit&&hit!==button)hit=hit.parent;if(hit!==button)throw Error('Native button obscured '+key);
    return{x:c.left+x*c.width/stage.stageWidth,y:c.top+y*c.height/stage.stageHeight};},[view,key]);await page.mouse.click(point.x,point.y);};
  const shot=async name=>{await page.waitForTimeout(1200);await page.evaluate(()=>ViewMgr.gInst().closeExceptPointView({[ViewConst.mainUpUi]:true,[ViewConst.runningManUi]:true}));await page.screenshot({path:path.join(output,name+'.png')});};
  const panel=()=>page.evaluate(()=>{const v=ViewMgr.gInst().getViewByName(ViewConst.runningManUi);return{hard:v._isHard,free:v.cp5.text,buy:v.cp6.text,info:{fTime:v._zjInfo.fTime,bTime:v._zjInfo.bTime,buyLeft:v._zjInfo.buyLeft,gold:v._zjInfo.gold}};});
  const paidSweep=async()=>{
    await page.evaluate(()=>{const c=RgManCtrl.gInst();c.clickFight(c._ggzjInfo.list.find(row=>row.id===20));});
    await page.waitForFunction(()=>ViewMgr.gInst().getViewByName(ViewConst.ggzjChallengeUi)?.sweepGroup?.stage&&ViewMgr.gInst().getViewByName(ViewConst.ggzjChallengeUi).sweepGroup.visible);
    await page.waitForTimeout(400);assert.equal(await page.evaluate(()=>ViewMgr.gInst().getViewByName(ViewConst.ggzjChallengeUi).sweepMoneyImg.visible),false);await page.screenshot({path:path.join(output,cold?'cold-owned-sweep-detail.png':'warm-owned-sweep-detail.png')});const before=state(),start=report.packets.length;await mouse('ggzjChallengeUi','sweepGroup');assert.equal((await wait(start,11306)).res,1);await wait(start,11301);await page.waitForTimeout(500);
    assert.ok(!report.packets.slice(start).some(p=>p.cmd===11307));assert.ok(!await page.evaluate(()=>ViewMgr.gInst().viewIsVisible(ViewConst.aletNormalUi)));
    const after=state();assert.equal(after.wallet.res['-3'],before.wallet.res['-3']);assert.equal(after.rgman.buy_used,before.rgman.buy_used+1);assert.equal(after.rgman.buy,3);await shot(cold?'cold-paid-sweep-no-double-charge':'warm-paid-sweep-no-double-charge');
    return after;
  };
  try{
    page=await browser.newPage({viewport:{width:900,height:1100}});
    page.on('pageerror',e=>report.errors.push(e.stack||e.message));page.on('requestfailed',r=>report.failedRequests.push({url:r.url(),error:r.failure()?.errorText}));page.on('response',r=>{if(r.status()>=400)report.failedRequests.push({url:r.url(),status:r.status()});});
    page.on('websocket',ws=>{assert.equal(new URL(ws.url()).port,process.env.WS_PORT);ws.on('framereceived',f=>{if(typeof f.payload==='string')return;const b=Buffer.from(f.payload),cmd=b.readUInt16LE(4);if([11301,11306,11307,17021].includes(cmd))report.packets.push({cmd,data:decode(recv[cmd],new ByteReader(b.subarray(6)))});});});
    await page.goto(rt.origin+'/index.html');await page.waitForFunction(()=>globalThis.LoginCtrl?.gLoginCtrl?.m_sltPoy);await page.evaluate(a=>LoginCtrl.gInst().startLogin(a),fixture.account);await page.waitForFunction(()=>!!LoginCtrl.gInst().m_curSelectServerData);await page.evaluate(()=>LoginCtrl.gInst().connectServer());
    await page.waitForFunction(()=>!!RoleCtrl.gInst().getRoleInfo()&&HangupCtrl.gInst().m_curStageId>0,null,{timeout:120000});await page.waitForTimeout(1200);
    await page.evaluate(()=>{globalThis.__purchaseErrors=[];const net=NetMgr.gInst(),dispatch=net.dispatchEvent;net.dispatchEvent=function(){try{return dispatch.apply(this,arguments);}catch(e){__purchaseErrors.push(e.stack||String(e));throw e;}};ViewMgr.gInst().closeExceptPointView({[ViewConst.mainUpUi]:true});DailyDungeonCtrl.gInst().openRunManUi(0,true,1);});
    await page.waitForFunction(()=>ViewMgr.gInst().getViewByName(ViewConst.runningManUi)?._zjInfo?.type===1);await shot(cold?'cold-paid-counter':'warm-first-purchase-ready');
    if(!cold){
      for(const [index,cost] of [[1,20],[2,30],[3,50]]){
        const before=state(),start=report.packets.length;await mouse('runningManUi','addGroup');
        await page.waitForFunction(()=>ViewMgr.gInst().viewIsVisible(ViewConst.aletNormalUi),null,{timeout:5000});
        assert.equal(await page.evaluate(()=>ViewMgr.gInst().getViewByName(ViewConst.runningManUi)._zjInfo.gold),cost);
        await page.screenshot({path:path.join(output,'warm-confirm-tier-'+index+'.png')});
        await mouse('aletNormalUi','okBtn');assert.equal((await wait(start,11307)).res,1);await wait(start,11301);await shot('warm-bought-tier-'+index);
        const after=state();assert.equal(after.wallet.res['-3'],before.wallet.res['-3']-cost);assert.equal(after.rgman.buy,index);assert.equal(after.rgman.buy_used,0);
        const ui=await panel();assert.equal(ui.hard,1);assert.equal(ui.info.buyLeft,3-index);assert.equal(ui.info.bTime,index);assert.ok(ui.buy.endsWith(String(3-index)));assert.ok(ui.free.endsWith(String(index)));
      }
      const before=state(),start=report.packets.length;await mouse('runningManUi','addGroup');await page.waitForTimeout(700);assert.ok(!report.packets.slice(start).some(p=>p.cmd===11307));assert.deepEqual(state(),before);assert.ok(!await page.evaluate(()=>ViewMgr.gInst().viewIsVisible(ViewConst.aletNormalUi)));
      fixture.expected=await paidSweep();await fs.writeFile(fixtureFile,JSON.stringify(fixture,null,2));report.checks.push('Real plus and confirmation mouse buys tiers20/30/50 exactly once; remaining purchasable quota3 to0 differs from purchased unused sweeps0 to3; fourth click refuses without debit; real paid sweep consumes one owned quota without another purchase or gold charge');
    }else{
      const before=state();assert.deepEqual(before,fixture.expected);const ui=await panel();assert.equal(ui.info.buyLeft,0);assert.equal(ui.info.bTime,2);assert.ok(ui.free.endsWith('2'));assert.ok(ui.buy.endsWith('0'));assert.deepEqual(state(),before);await paidSweep();report.checks.push('Same role cold restart keeps500 gold, two paid unused sweeps and zero further purchases; real mouse consumes another owned sweep without charging gold');
    }
    report.nativeErrors.push(...await page.evaluate(()=>__purchaseErrors));const failures=[];
    for(const f of report.failedRequests){if(f.error==='net::ERR_ABORTED'&&/\.(m4a|mp3|ogg)$/i.test(new URL(f.url).pathname)){const r=await fetch(f.url);assert.equal(r.status,200);assert.match(r.headers.get('content-type')??'',/^audio\//);assert.ok((await r.arrayBuffer()).byteLength>0);}else failures.push(f);}report.failedRequests=failures;
    assert.deepEqual(report.errors,[]);assert.deepEqual(report.nativeErrors,[]);assert.deepEqual(report.failedRequests,[]);report.passed=true;
  }catch(e){report.fatal=e.stack||String(e);if(page){report.panel=await panel().catch(()=>null);await page.screenshot({path:path.join(output,'failure.png')});}throw e;}finally{await fs.writeFile(path.join(output,'report.json'),JSON.stringify(report,(_key,value)=>typeof value==='bigint'?value.toString():value,2));await browser.close();}
  console.log(JSON.stringify({passed:true,cold,output,checks:report.checks},null,2));
}
main().catch(e=>{console.error(e);process.exitCode=1;});
