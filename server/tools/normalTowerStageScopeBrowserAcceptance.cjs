// Normal tower stage scope refusal, real sweep/claim mouse, same-role cold persistence.
'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path');
const {chromium,settings}=require('./browserRuntime.cjs');
async function main(){
  const rt=settings(),cold=process.argv.includes('--cold');assert.equal(rt.origin,'http://127.0.0.1:21260');assert.equal(process.env.WS_PORT,'21261');assert.ok(rt.dbFile.split(path.sep).includes('normal-tower-stage-scope'));
  const {Db}=await import('../src/db/db.ts'),{Repo}=await import('../src/db/repo.ts'),{Player}=await import('../src/game/player.ts');
  const {createHero}=await import('../src/game/modules/hero.ts'),{ByteReader,decode}=await import('../src/net/codec.ts');
  const output=path.join(rt.outputRoot,'scope-browser-'+Date.now()),fixtureFile=path.join(rt.outputRoot,'fixture.json');await fs.mkdir(output,{recursive:true});
  const dbCall=fn=>{const db=new Db(rt.dbFile);try{return fn(new Repo(db));}finally{db.close();}};
  const fixture=cold?JSON.parse(await fs.readFile(fixtureFile,'utf8')):dbCall(repo=>{
    const account='normal_scope_'+Date.now(),a=repo.findOrCreateAccount({account,zoneId:1}),p=new Player(repo,repo.createRole({accountId:a.id,zoneId:1,name:'普通关卡界',lev:200,career:0,sex:1,realm:0,gold:0}));
    p.set('wallet',{res:{'-3':600}});p.set('hero',{heroes:[createHero(105010,1,160,10)],next_id:2,max_num:100,buy_count:0});p.set('formation',{pos:{1:1}});
    const his=Object.fromEntries([...Array.from({length:20},(_,n)=>1010001+n),1020001,1080001].map(id=>[id,{count:1,first_time:1,is_pass_award:0}]));p.set('dungeon',{his,day:new Date(Date.now()+28800000).toISOString().slice(0,10),todayPass:{},buyCount:{},firstAward:[],endlessAward:[],trial:{best:0,start:1,next:1,status:1,passed:[]},metadata:{keep:7}});assert.ok(p.flush(true));return{account,rid:p.rid};
  });
  const state=()=>dbCall(repo=>Object.fromEntries(['wallet','dungeon','bag'].map(key=>[key,repo.loadModule(fixture.rid,key,null)])));
  const recv=JSON.parse(await fs.readFile(path.join(__dirname,'../data/protocol/recv.json'))),report={passed:false,cold,checks:[],packets:[],errors:[],nativeErrors:[],failedRequests:[]};
  const browser=await chromium.launch({headless:true});let page;
  const wait=async(start,cmd)=>{for(let n=0;n<400;n++){const p=report.packets.slice(start).find(p=>p.cmd===cmd);if(p)return p.data;await page.waitForTimeout(50);}throw Error('Missing '+cmd);};
  const mouse=async(view,key)=>{const point=await page.evaluate(([view,key])=>{const button=view==='claim'?(()=>{const list=ViewMgr.gInst().getViewByName(ViewConst.ggzjPassAwardUi).guildList;for(let n=0;n<list.numChildren;n++){const row=list.getChildAt(n);if(row.info?.id===1010020)return row.getBtn;}throw Error('Missing milestone20 renderer');})():ViewMgr.gInst().getViewByName(ViewConst[view])[key];if(!button?.stage||!button.visible||!button.touchEnabled)throw Error('Native button unavailable '+view+'/'+key);
    const stage=button.stage,b=button.getTransformedBounds(stage),c=document.querySelector('canvas').getBoundingClientRect(),x=b.x+b.width/2,y=b.y+b.height/2;let hit=stage.$hitTest(x,y);while(hit&&hit!==button)hit=hit.parent;if(hit!==button)throw Error('Native button obscured '+key);
    return{x:c.left+x*c.width/stage.stageWidth,y:c.top+y*c.height/stage.stageHeight};},[view,key]);await page.mouse.click(point.x,point.y);};
  const shot=async name=>{await page.waitForTimeout(1200);await page.evaluate(()=>ViewMgr.gInst().closeExceptPointView({[ViewConst.mainUpUi]:true,[ViewConst.runningManUi]:true,[ViewConst.ggzjPassAwardUi]:true}));await page.screenshot({path:path.join(output,name+'.png')});};
  const panel=()=>page.evaluate(()=>{const v=ViewMgr.gInst().getViewByName(ViewConst.runningManUi);return{hard:v._isHard,free:v.cp5.text,buy:v.cp6.text,info:{fTime:v._zjInfo.fTime,bTime:v._zjInfo.bTime,buyLeft:v._zjInfo.buyLeft,gold:v._zjInfo.gold}};});
  try{
    page=await browser.newPage({viewport:{width:900,height:1100}});
    page.on('pageerror',e=>report.errors.push(e.stack||e.message));page.on('requestfailed',r=>report.failedRequests.push({url:r.url(),error:r.failure()?.errorText}));page.on('response',r=>{if(r.status()>=400)report.failedRequests.push({url:r.url(),status:r.status()});});
    page.on('websocket',ws=>{assert.equal(new URL(ws.url()).port,process.env.WS_PORT);ws.on('framereceived',f=>{if(typeof f.payload==='string')return;const b=Buffer.from(f.payload),cmd=b.readUInt16LE(4);if([10006,11301,11302,11303,11306,11307,11308,17021].includes(cmd))report.packets.push({cmd,data:decode(recv[cmd],new ByteReader(b.subarray(6)))});});});
    await page.goto(rt.origin+'/index.html');await page.waitForFunction(()=>globalThis.LoginCtrl?.gLoginCtrl?.m_sltPoy);await page.evaluate(a=>LoginCtrl.gInst().startLogin(a),fixture.account);await page.waitForFunction(()=>!!LoginCtrl.gInst().m_curSelectServerData);await page.evaluate(()=>LoginCtrl.gInst().connectServer());
    await page.waitForFunction(()=>!!RoleCtrl.gInst().getRoleInfo()&&HangupCtrl.gInst().m_curStageId>0,null,{timeout:120000});await page.waitForTimeout(1200);
    await page.evaluate(()=>{globalThis.__purchaseErrors=[];const net=NetMgr.gInst(),dispatch=net.dispatchEvent;net.dispatchEvent=function(){try{return dispatch.apply(this,arguments);}catch(e){__purchaseErrors.push(e.stack||String(e));throw e;}};ViewMgr.gInst().closeExceptPointView({[ViewConst.mainUpUi]:true});DailyDungeonCtrl.gInst().openRunManUi(0,true,0);});
    await page.waitForFunction(()=>ViewMgr.gInst().getViewByName(ViewConst.runningManUi)?._zjInfo?.type===0);await shot(cold?'cold-normal-counter':'warm-normal-counter');
    const openClaims=async()=>{await mouse('runningManUi','previewAwardBtn');await page.waitForFunction(()=>ViewMgr.gInst().getViewByName(ViewConst.ggzjPassAwardUi)?.guildList?.numChildren>0);await page.waitForTimeout(450);};
    if(cold)assert.deepEqual(state(),fixture.expected);
    for(const cmd of [11302,11303,11306,11308])for(const id of [1020001,1080001]){
      const before=state(),ui=await panel(),start=report.packets.length;await page.evaluate(([cmd,id])=>RgManCtrl.gInst()['cs'+cmd](0,id),[cmd,id]);assert.equal((await wait(start,cmd)).res,0);await page.waitForTimeout(200);assert.deepEqual(state(),before);assert.deepEqual(await panel(),ui);assert.ok(!report.packets.slice(start).some(p=>p.cmd===17021));
    }
    await shot(cold?'cold-cross-mode-refused':'warm-cross-mode-refused');
    const before=state(),start=report.packets.length;await page.evaluate(()=>{const c=RgManCtrl.gInst();c.clickFight(c._cmGgzjInfo.list.find(row=>row.id===1010020));});
    await page.waitForFunction(()=>ViewMgr.gInst().getViewByName(ViewConst.ggzjChallengeUi)?.sweepGroup?.stage&&ViewMgr.gInst().getViewByName(ViewConst.ggzjChallengeUi).sweepGroup.visible);await page.waitForTimeout(450);await page.screenshot({path:path.join(output,cold?'cold-real-normal-sweep-detail.png':'warm-real-normal-sweep-detail.png')});
    await mouse('ggzjChallengeUi','sweepGroup');assert.equal((await wait(start,11306)).res,1);await wait(start,11301);await page.waitForTimeout(400);
    const after=state();assert.equal(after.dungeon.his['1010020'].count,before.dungeon.his['1010020'].count+1);assert.equal(after.dungeon.todayPass['1'],(before.dungeon.todayPass['1']??0)+1);assert.deepEqual(after.dungeon.his['1020001'],before.dungeon.his['1020001']);assert.deepEqual(after.dungeon.his['1080001'],before.dungeon.his['1080001']);assert.equal(after.dungeon.todayPass['2'],before.dungeon.todayPass['2']);assert.equal(after.dungeon.todayPass['8'],before.dungeon.todayPass['8']);assert.ok(after.wallet.res['-2']>(before.wallet.res['-2']??0));assert.equal(after.wallet.res['-3'],600);
    await page.evaluate(()=>ViewMgr.gInst().closeView(ViewConst.ggzjChallengeUi));await page.waitForTimeout(450);await shot(cold?'cold-normal-sweep-durable':'warm-normal-sweep-durable');await openClaims();
    if(!cold){
      const claimStart=report.packets.length;await mouse('claim','getBtn');assert.equal((await wait(claimStart,11308)).res,1);await page.waitForTimeout(400);assert.equal(state().dungeon.his['1010020'].is_pass_award,1);await shot('warm-normal-milestone-real-claim');fixture.expected=state();await fs.writeFile(fixtureFile,JSON.stringify(fixture,null,2));
    }else{
      assert.equal(await page.evaluate(()=>RgManCtrl.gInst()._cmGgzjInfo.passList.find(row=>row.id===1010020).status),3);await shot('cold-normal-milestone-retained');const before=state(),start=report.packets.length;await page.evaluate(()=>RgManCtrl.gInst().cs11308(0,1010020));assert.equal((await wait(start,11308)).res,0);assert.deepEqual(state(),before);
    }
    report.checks.push('Original normal controller refuses daily/country IDs across preview/record/sweep/claim, retaining SQL and actual panel counts; real normal detail sweep mouse consumes only type1 quota; real milestone mouse claim and same-role cold history remain shared and durable');
    report.nativeErrors.push(...await page.evaluate(()=>__purchaseErrors));const failures=[];
    for(const f of report.failedRequests){if(f.error==='net::ERR_ABORTED'&&/\.(m4a|mp3|ogg)$/i.test(new URL(f.url).pathname)){const r=await fetch(f.url);assert.equal(r.status,200);assert.match(r.headers.get('content-type')??'',/^audio\//);assert.ok((await r.arrayBuffer()).byteLength>0);}else failures.push(f);}report.failedRequests=failures;
    assert.deepEqual(report.errors,[]);assert.deepEqual(report.nativeErrors,[]);assert.deepEqual(report.failedRequests,[]);report.passed=true;
  }catch(e){report.fatal=e.stack||String(e);if(page){report.panel=await panel().catch(()=>null);await page.screenshot({path:path.join(output,'failure.png')});}throw e;}finally{await fs.writeFile(path.join(output,'report.json'),JSON.stringify(report,(_key,value)=>typeof value==='bigint'?value.toString():value,2));await browser.close();}
  console.log(JSON.stringify({passed:true,cold,output,checks:report.checks},null,2));
}
main().catch(e=>{console.error(e);process.exitCode=1;});
