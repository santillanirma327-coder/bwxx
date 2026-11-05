// Real SQL permanent progress and milestone history refusal, native claim, same-role cold persistence.
'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path');
const {chromium,settings}=require('./browserRuntime.cjs');
async function main(){
  const rt=settings(),cold=process.argv.includes('--cold');assert.equal(rt.origin,'http://127.0.0.1:21220');assert.equal(process.env.WS_PORT,'21221');assert.ok(rt.dbFile.split(path.sep).includes('hard-tower-progress-authority'));
  const {Db}=await import('../src/db/db.ts'),{Repo}=await import('../src/db/repo.ts'),{Player}=await import('../src/game/player.ts');
  const {createHero}=await import('../src/game/modules/hero.ts'),{ByteReader,decode}=await import('../src/net/codec.ts');
  const output=path.join(rt.outputRoot,'progress-browser-'+Date.now()),fixtureFile=path.join(rt.outputRoot,'fixture.json');await fs.mkdir(output,{recursive:true});
  const dbCall=fn=>{const db=new Db(rt.dbFile);try{return fn(new Repo(db));}finally{db.close();}};
  const fixture=cold?JSON.parse(await fs.readFile(fixtureFile,'utf8')):dbCall(repo=>{
    const account='hard_progress_'+Date.now(),a=repo.findOrCreateAccount({account,zoneId:1}),p=new Player(repo,repo.createRole({accountId:a.id,zoneId:1,name:'困难通关源',lev:200,career:0,sex:1,realm:0,gold:0}));
    p.set('wallet',{res:{'-3':600}});p.set('hero',{heroes:[createHero(105010,1,160,10)],next_id:2,max_num:100,buy_count:0});p.set('formation',{pos:{1:1}});
    p.set('rgman',{hard_pass:20,day:new Date(Date.now()+28800000).toISOString().slice(0,10),free_used:2,buy:0,buy_used:0,draws:[10],emb:{44:{1:1}},metadata:{keep:7}});assert.ok(p.flush(true));return{account,rid:p.rid};
  });
  const state=()=>dbCall(repo=>Object.fromEntries(['wallet','rgman','bag'].map(key=>[key,repo.loadModule(fixture.rid,key,null)])));
  const raw=()=>dbCall(repo=>repo.db.get('SELECT data FROM role_module WHERE rid=? AND module=?',fixture.rid,'rgman').data);
  const write=value=>dbCall(repo=>repo.db.run('UPDATE role_module SET data=? WHERE rid=? AND module=?',value,fixture.rid,'rgman'));
  const recv=JSON.parse(await fs.readFile(path.join(__dirname,'../data/protocol/recv.json'))),report={passed:false,cold,checks:[],packets:[],errors:[],nativeErrors:[],failedRequests:[]};
  const browser=await chromium.launch({headless:true});let page;
  const wait=async(start,cmd)=>{for(let n=0;n<400;n++){const p=report.packets.slice(start).find(p=>p.cmd===cmd);if(p)return p.data;await page.waitForTimeout(50);}throw Error('Missing '+cmd);};
  const mouse=async(view,key)=>{const point=await page.evaluate(([view,key])=>{const button=view==='claim'?(()=>{const list=ViewMgr.gInst().getViewByName(ViewConst.ggzjPassAwardUi).guildList;for(let n=0;n<list.numChildren;n++){const row=list.getChildAt(n);if(row.info?.id===20)return row.getBtn;}throw Error('Missing milestone20 renderer');})():ViewMgr.gInst().getViewByName(ViewConst[view])[key];if(!button?.stage||!button.visible||!button.touchEnabled)throw Error('Native button unavailable '+view+'/'+key);
    const stage=button.stage,b=button.getTransformedBounds(stage),c=document.querySelector('canvas').getBoundingClientRect(),x=b.x+b.width/2,y=b.y+b.height/2;let hit=stage.$hitTest(x,y);while(hit&&hit!==button)hit=hit.parent;if(hit!==button)throw Error('Native button obscured '+key);
    return{x:c.left+x*c.width/stage.stageWidth,y:c.top+y*c.height/stage.stageHeight};},[view,key]);await page.mouse.click(point.x,point.y);};
  const shot=async name=>{await page.waitForTimeout(1200);await page.evaluate(()=>ViewMgr.gInst().closeExceptPointView({[ViewConst.mainUpUi]:true,[ViewConst.runningManUi]:true,[ViewConst.ggzjPassAwardUi]:true}));await page.screenshot({path:path.join(output,name+'.png')});};
  const panel=()=>page.evaluate(()=>{const v=ViewMgr.gInst().getViewByName(ViewConst.runningManUi);return{hard:v._isHard,free:v.cp5.text,buy:v.cp6.text,info:{fTime:v._zjInfo.fTime,bTime:v._zjInfo.bTime,buyLeft:v._zjInfo.buyLeft,gold:v._zjInfo.gold}};});
  try{
    page=await browser.newPage({viewport:{width:900,height:1100}});
    page.on('pageerror',e=>report.errors.push(e.stack||e.message));page.on('requestfailed',r=>report.failedRequests.push({url:r.url(),error:r.failure()?.errorText}));page.on('response',r=>{if(r.status()>=400)report.failedRequests.push({url:r.url(),status:r.status()});});
    page.on('websocket',ws=>{assert.equal(new URL(ws.url()).port,process.env.WS_PORT);ws.on('framereceived',f=>{if(typeof f.payload==='string')return;const b=Buffer.from(f.payload),cmd=b.readUInt16LE(4);if([10006,11301,11306,11307,11308,17021].includes(cmd))report.packets.push({cmd,data:decode(recv[cmd],new ByteReader(b.subarray(6)))});});});
    await page.goto(rt.origin+'/index.html');await page.waitForFunction(()=>globalThis.LoginCtrl?.gLoginCtrl?.m_sltPoy);await page.evaluate(a=>LoginCtrl.gInst().startLogin(a),fixture.account);await page.waitForFunction(()=>!!LoginCtrl.gInst().m_curSelectServerData);await page.evaluate(()=>LoginCtrl.gInst().connectServer());
    await page.waitForFunction(()=>!!RoleCtrl.gInst().getRoleInfo()&&HangupCtrl.gInst().m_curStageId>0,null,{timeout:120000});await page.waitForTimeout(1200);
    await page.evaluate(()=>{globalThis.__purchaseErrors=[];const net=NetMgr.gInst(),dispatch=net.dispatchEvent;net.dispatchEvent=function(){try{return dispatch.apply(this,arguments);}catch(e){__purchaseErrors.push(e.stack||String(e));throw e;}};ViewMgr.gInst().closeExceptPointView({[ViewConst.mainUpUi]:true});DailyDungeonCtrl.gInst().openRunManUi(0,true,1);});
    await page.waitForFunction(()=>ViewMgr.gInst().getViewByName(ViewConst.runningManUi)?._zjInfo?.type===1);await shot(cold?'cold-paid-counter':'warm-first-purchase-ready');
    const openClaims=async()=>{await mouse('runningManUi','previewAwardBtn');await page.waitForFunction(()=>ViewMgr.gInst().getViewByName(ViewConst.ggzjPassAwardUi)?.guildList?.numChildren>0);await page.waitForTimeout(450);};
    const material=()=>state().bag?.items?.filter(row=>row.base_id===1000151).reduce((sum,row)=>sum+row.num,0)??0;
    if(!cold){
      await openClaims();const original=raw();
      for(const [label,patch] of [['string-floor',{hard_pass:'20'}],['duplicate-history',{draws:[10,10]}],['null-history',{draws:null}],['future-claim',{draws:[30]}],['newer-floor',{hard_pass:21}],['newer-history',{draws:[10,20]}]]){
        const bad=JSON.stringify({...JSON.parse(original),...patch});write(bad);const before=state(),start=report.packets.length;
        await mouse('claim','getBtn');const r=await wait(start,11308);assert.equal(r.res,0);assert.match(r.msg,/困难塔通关/);await page.waitForTimeout(300);
        assert.deepEqual(state(),before);assert.equal(raw(),bad);assert.ok(!report.packets.slice(start).some(p=>p.cmd===17021));await shot('warm-refused-'+label);write(original);
      }
      const start=report.packets.length;await mouse('claim','getBtn');assert.equal((await wait(start,11308)).res,1);await page.waitForTimeout(400);assert.equal(material(),500);assert.deepEqual(state().rgman.draws,[10,20]);await shot('warm-repaired-claim-exact500');
      await page.evaluate(()=>ViewMgr.gInst().closeView(ViewConst.ggzjPassAwardUi));await page.waitForTimeout(450);const paidStart=report.packets.length;
      await mouse('runningManUi','addGroup');await page.waitForFunction(()=>ViewMgr.gInst().viewIsVisible(ViewConst.aletNormalUi));await page.waitForTimeout(450);await mouse('aletNormalUi','okBtn');assert.equal((await wait(paidStart,11307)).res,1);await wait(paidStart,11301);await shot('warm-claim-and-purchase-persisted');
      const paid=state();assert.equal(paid.wallet.res['-3'],580);assert.equal(paid.rgman.buy,1);assert.deepEqual(paid.rgman.metadata,{keep:7});assert.equal(material(),500);fixture.expected=paid;await fs.writeFile(fixtureFile,JSON.stringify(fixture,null,2));
      report.checks.push('Original milestone get mouse refuses corrupt layer/claims and stale cache behind newer SQL layer or claims, without reward or overwrite; repair grants exactly500 materials once; original plus purchase charges20 with permanent history retained');
    }else{
      const before=state();assert.deepEqual(before,fixture.expected);assert.equal(material(),500);assert.deepEqual(before.rgman.draws,[10,20]);await openClaims();
      assert.equal(await page.evaluate(()=>RgManCtrl.gInst()._ggzjInfo.passList.find(row=>row.id===20).status),3);await shot('cold-milestone20-already-claimed');
      const start=report.packets.length;await page.evaluate(()=>RgManCtrl.gInst().cs11308(1,20));assert.equal((await wait(start,11308)).res,0);assert.deepEqual(state(),before);assert.equal(material(),500);
      report.nativeErrors.push(...await page.evaluate(()=>__purchaseErrors));
      const saved=raw(),bad=JSON.stringify({...JSON.parse(saved),hard_pass:'20'});write(bad);const sql=state(),loginStart=report.packets.length;
      await page.goto(rt.origin+'/index.html');await page.waitForFunction(()=>globalThis.LoginCtrl?.gLoginCtrl?.m_sltPoy);await page.evaluate(a=>LoginCtrl.gInst().startLogin(a),fixture.account);await page.waitForFunction(()=>!!LoginCtrl.gInst().m_curSelectServerData);await page.evaluate(()=>{globalThis.__purchaseErrors=[];LoginCtrl.gInst().connectServer();});const denied=await wait(loginStart,10006);assert.equal(denied.code,0);assert.match(denied.msg,/困难塔通关/);assert.equal(raw(),bad);assert.deepEqual(state(),sql);await shot('cold-corrupt-progress-login-refused');write(saved);
      report.checks.push('Same-role cold keeps580 gold,500 materials and claimed10/20; original claim retry cannot grant twice, bad progress login refuses before binding and retains exactSQL');
    }
    report.nativeErrors.push(...await page.evaluate(()=>__purchaseErrors));const failures=[];
    for(const f of report.failedRequests){if(f.error==='net::ERR_ABORTED'&&/\.(m4a|mp3|ogg)$/i.test(new URL(f.url).pathname)){const r=await fetch(f.url);assert.equal(r.status,200);assert.match(r.headers.get('content-type')??'',/^audio\//);assert.ok((await r.arrayBuffer()).byteLength>0);}else failures.push(f);}report.failedRequests=failures;
    assert.deepEqual(report.errors,[]);assert.deepEqual(report.nativeErrors,[]);assert.deepEqual(report.failedRequests,[]);report.passed=true;
  }catch(e){report.fatal=e.stack||String(e);if(page){report.panel=await panel().catch(()=>null);await page.screenshot({path:path.join(output,'failure.png')});}throw e;}finally{await fs.writeFile(path.join(output,'report.json'),JSON.stringify(report,(_key,value)=>typeof value==='bigint'?value.toString():value,2));await browser.close();}
  console.log(JSON.stringify({passed:true,cold,output,checks:report.checks},null,2));
}
main().catch(e=>{console.error(e);process.exitCode=1;});
