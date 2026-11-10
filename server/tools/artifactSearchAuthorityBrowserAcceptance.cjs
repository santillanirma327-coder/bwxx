// Original free/compass/paid mouse draws, durable source rejection and actual same-role cold recovery.
'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path');
const {chromium,settings}=require('./browserRuntime.cjs');
async function main(){
  const rt=settings(),cold=process.argv.includes('--cold');assert.equal(rt.origin,'http://127.0.0.1:21300');assert.equal(process.env.WS_PORT,'21301');assert.ok(rt.dbFile.split(path.sep).includes('artifact-search-authority'));
  const {Db}=await import('../src/db/db.ts'),{Repo}=await import('../src/db/repo.ts'),{Player}=await import('../src/game/player.ts');
  const {getArtifactSave}=await import('../src/game/modules/artifact.ts'),{createHero}=await import('../src/game/modules/hero.ts'),{ByteReader,decode}=await import('../src/net/codec.ts');
  const output=path.join(rt.outputRoot,'search-browser-'+Date.now()),fixtureFile=path.join(rt.outputRoot,'fixture.json');await fs.mkdir(output,{recursive:true});
  const dbCall=fn=>{const db=new Db(rt.dbFile);try{return fn(new Repo(db));}finally{db.close();}};
  const fixture=cold?JSON.parse(await fs.readFile(fixtureFile,'utf8')):dbCall(repo=>{
    const account='artifact_search_'+Date.now(),a=repo.findOrCreateAccount({account,zoneId:1}),p=new Player(repo,repo.createRole({accountId:a.id,zoneId:1,name:'神器次数保护',lev:160,career:0,sex:1,realm:0,gold:0}));
    p.set('hero',{heroes:[createHero(105010,1,100,6)],next_id:2,max_num:100,buy_count:0});p.set('formation',{pos:{1:1}});p.set('wallet',{res:{'-3':6000}});p.set('bag',{items:[{id:1000,base_id:1000240,num:1,bind:1}],next_id:1001});getArtifactSave(p);assert.ok(p.flush(true));return{account,rid:p.rid};
  });
  const state=()=>dbCall(repo=>Object.fromEntries(['artifact','bag','wallet'].map(key=>[key,repo.loadModule(fixture.rid,key,null)])));
  const raw=()=>dbCall(repo=>repo.db.get("SELECT data FROM role_module WHERE rid=? AND module='artifact'",fixture.rid).data),write=value=>dbCall(repo=>repo.db.run("UPDATE role_module SET data=? WHERE rid=? AND module='artifact'",value,fixture.rid));
  const recv=JSON.parse(await fs.readFile(path.join(__dirname,'../data/protocol/recv.json'))),report={passed:false,cold,checks:[],packets:[],requests:[],errors:[],nativeErrors:[],failedRequests:[]};
  const browser=await chromium.launch({headless:true});let page;
  const wait=async(start,cmd)=>{for(let n=0;n<400;n++){const p=report.packets.slice(start).find(p=>p.cmd===cmd);if(p)return p.data;await page.waitForTimeout(50);}throw Error('Missing '+cmd);};
  const shot=async name=>{await page.waitForTimeout(600);await page.screenshot({path:path.join(output,name+'.png')});};
  const mouse=async(view,key)=>{
    await page.waitForTimeout(350);const point=await page.evaluate(({view,key})=>{const button=ViewMgr.gInst().getViewByName(ViewConst[view])?.[key];if(!button?.stage||!button.visible)throw Error('Native button unavailable '+view+'/'+key);
      const stage=button.stage,b=button.getTransformedBounds(stage),c=document.querySelector('canvas').getBoundingClientRect(),x=b.x+b.width/2,y=b.y+b.height/2;
      let hit=stage.$hitTest(x,y);while(hit&&hit!==button)hit=hit.parent;if(hit!==button)throw Error('Native button obscured '+view+'/'+key);return{x:c.left+x*c.width/stage.stageWidth,y:c.top+y*c.height/stage.stageHeight};
    },{view,key});await page.mouse.click(point.x,point.y);
  };
  const connect=async()=>{await page.goto(rt.origin+'/index.html');await page.waitForFunction(()=>globalThis.LoginCtrl?.gLoginCtrl?.m_sltPoy);await page.evaluate(a=>LoginCtrl.gInst().startLogin(a),fixture.account);await page.waitForFunction(()=>!!LoginCtrl.gInst().m_curSelectServerData);await page.evaluate(()=>LoginCtrl.gInst().connectServer());};
  const open=async()=>{
    await page.evaluate(()=>{ViewMgr.gInst().closeExceptPointView({[ViewConst.mainUpUi]:true});GACtrl.gInst().showLtUi();GACtrl.gInst().send31401();});
    await page.waitForFunction(()=>ViewMgr.gInst().getViewByName(ViewConst.gALtUi)?.visible&&GACtrl.gInst().scmd31401Data&&ViewMgr.gInst().getViewByName(ViewConst.gALtUi)?.numLab?.text);
    await page.waitForTimeout(700);
  };
  const closeRewards=async()=>{
    await page.waitForTimeout(1700);await page.evaluate(()=>{const views=ViewMgr.gInst();if(views.viewIsVisible(ViewConst.gALtRslt))views.getViewByName(ViewConst.gALtRslt).closeGetAwardUi();});
    await page.waitForTimeout(350);await page.evaluate(()=>{const views=ViewMgr.gInst();if(views.viewIsVisible(ViewConst.backpackGetAwardTipsUi))views.getViewByName(ViewConst.backpackGetAwardTipsUi).closeGetAwardUi();});
    await page.waitForFunction(()=>!ViewMgr.gInst().viewIsVisible(ViewConst.backpackGetAwardTipsUi)&&!ViewMgr.gInst().viewIsVisible(ViewConst.gALtRslt));
  };
  const draw=async(kind,expected=1)=>{
    const start=report.packets.length;await mouse('gALtUi',kind==='free'?'freeBtn1':'onceBtn1');
    if(kind==='gold'){await page.waitForFunction(()=>ViewMgr.gInst().getViewByName(ViewConst.recruitTipsUi)?.confirmBtn?.stage);await mouse('recruitTipsUi','confirmBtn');}
    const response=await wait(start,31402);assert.equal(response.res,expected);
    if(expected){assert.equal(response.times,1);assert.ok(response.item_list.length>0);await closeRewards();}
    return response;
  };
  try{
    page=await browser.newPage({viewport:{width:900,height:1100}});
    page.on('pageerror',e=>report.errors.push(e.stack||e.message));page.on('requestfailed',r=>report.failedRequests.push({url:r.url(),error:r.failure()?.errorText}));page.on('response',r=>{if(r.status()>=400)report.failedRequests.push({url:r.url(),status:r.status()});});
    page.on('websocket',ws=>{assert.equal(new URL(ws.url()).port,process.env.WS_PORT);ws.on('framesent',f=>{if(typeof f.payload!=='string')report.requests.push(Buffer.from(f.payload).readUInt16LE(4));});ws.on('framereceived',f=>{if(typeof f.payload==='string')return;const b=Buffer.from(f.payload),cmd=b.readUInt16LE(4);if([10006,31401,31402,17021].includes(cmd))report.packets.push({cmd,data:decode(recv[cmd],new ByteReader(b.subarray(6)))});});});
    await connect();await page.waitForFunction(()=>!!RoleCtrl.gInst().getRoleInfo()&&HangupCtrl.gInst().m_curStageId>0,null,{timeout:120000});
    await page.evaluate(()=>{globalThis.__searchErrors=[];const net=NetMgr.gInst(),dispatch=net.dispatchEvent;net.dispatchEvent=function(){try{return dispatch.apply(this,arguments);}catch(e){__searchErrors.push(e.stack||String(e));throw e;}};});
    await open();await shot(cold?'cold-search-quota':'warm-three-free');
    if(!cold){
      const original=raw(),initial=JSON.parse(original);assert.equal(await page.evaluate(()=>GACtrl.gInst().scmd31401Data.left_free_times),3);
      for(const [label,bad] of [['spent',JSON.stringify({...initial,free_used:3,buy_used:10})],['json','{broken'],['negative-free',JSON.stringify({...initial,free_used:-1})],['cursor',JSON.stringify({...initial,total_draws:'bad'})]]){
        write(bad);const before=state(),query=report.packets.length;await page.evaluate(()=>GACtrl.gInst().send31401());await page.waitForTimeout(500);assert.ok(!report.packets.slice(query).some(p=>p.cmd===31401));assert.deepEqual(state(),before);
        const start=report.packets.length;await draw('free',0);await page.waitForTimeout(350);assert.deepEqual(state(),before);assert.equal(raw(),bad);assert.ok(!report.packets.slice(start).some(p=>p.cmd===17021));await shot('warm-refused-'+label);write(original);
      }
      report.checks.push('Original query refuses spent SQL/broken JSON/negative free/corrupt cursor behind warm cache; real free mouse refuses all without debit, reward or source overwrite');
      for(let n=1;n<=3;n++){const r=await draw('free');assert.equal(r.left_free_times,3-n);const s=state();assert.equal(s.artifact.free_used,n);assert.equal(s.artifact.total_draws,n);assert.equal(s.wallet.res['-3'],6000);}
      const beforeCompass=state();await draw('compass');let s=state();assert.equal(s.artifact.total_draws,4);assert.equal(s.artifact.buy_used,0);assert.equal(s.wallet.res['-3'],6000);assert.equal(s.bag.items.filter(i=>i.base_id===1000240).reduce((n,i)=>n+i.num,0),0);assert.equal(beforeCompass.bag.items.filter(i=>i.base_id===1000240).reduce((n,i)=>n+i.num,0),1);
      await draw('gold');s=state();assert.equal(s.artifact.free_used,3);assert.equal(s.artifact.buy_used,1);assert.equal(s.artifact.total_draws,5);assert.equal(s.wallet.res['-3'],5780);await page.waitForFunction(()=>RoleCtrl.gInst().getRoleInfo().gold===5780&&GACtrl.gInst().scmd31401Data.left_buy_times===9);await shot('warm-free-compass-paid-durable');
      fixture.expected=s;await fs.writeFile(fixtureFile,JSON.stringify(fixture,null,2));report.checks.push('Repair same warm client: three real free clicks, one actual compass click and original220 gold confirmation persist quota3/1,cursor5,compass0 and5780 gold; client counters agree');
    }else{
      // Existing login migration canonicalizes legacy physical resource63 into wallet -77.
      const expected=structuredClone(fixture.expected),stones=expected.bag.items.filter(i=>i.base_id===63).reduce((n,i)=>n+i.num,0);
      expected.bag.items=expected.bag.items.filter(i=>i.base_id!==63);if(stones)expected.wallet.res['-77']=(expected.wallet.res['-77']??0)+stones;
      assert.deepEqual(state(),expected);assert.equal(await page.evaluate(()=>GACtrl.gInst().scmd31401Data.left_free_times),0);assert.equal(await page.evaluate(()=>GACtrl.gInst().scmd31401Data.left_buy_times),9);
      await draw('gold');const s=state();assert.equal(s.artifact.free_used,3);assert.equal(s.artifact.buy_used,2);assert.equal(s.artifact.total_draws,6);assert.equal(s.wallet.res['-3'],5560);await page.waitForFunction(()=>RoleCtrl.gInst().getRoleInfo().gold===5560&&GACtrl.gInst().scmd31401Data.left_buy_times===8);await shot('cold-next-paid-quota');report.checks.push('Actual stopped/restarted same-role client retains all rewards and quota; next original paid mouse is exactly220,5560 gold and cursor6/buy2');
      report.nativeErrors.push(...await page.evaluate(()=>__searchErrors));const saved=raw();write('{broken');const bad=state(),next=report.packets.length;await connect();const denied=await wait(next,10006);assert.equal(denied.code,0);assert.match(denied.msg,/神器/);assert.equal(raw(),'{broken');assert.deepEqual(state(),bad);await shot('cold-broken-search-login-refused');write(saved);report.checks.push('Original reconnect refuses broken artifact SQL before binding and keeps exact damaged source');
    }
    if(!cold)report.nativeErrors.push(...await page.evaluate(()=>__searchErrors));const failures=[];
    for(const f of report.failedRequests){if(f.error==='net::ERR_ABORTED'&&/\.(m4a|mp3|ogg)$/i.test(new URL(f.url).pathname)){const r=await fetch(f.url);assert.equal(r.status,200);assert.match(r.headers.get('content-type')??'',/^audio\//);assert.ok((await r.arrayBuffer()).byteLength>0);}else failures.push(f);}report.failedRequests=failures;
    assert.ok(report.requests.includes(31402));assert.equal(dbCall(repo=>repo.db.get('PRAGMA integrity_check').integrity_check),'ok');assert.deepEqual(report.errors,[]);assert.deepEqual(report.nativeErrors,[]);assert.deepEqual(report.failedRequests,[]);report.passed=true;
  }catch(e){report.fatal=e.stack||String(e);if(page)await page.screenshot({path:path.join(output,'failure.png')});throw e;}
  finally{await fs.writeFile(path.join(output,'report.json'),JSON.stringify(report,null,2));await browser.close();}
  console.log(JSON.stringify({passed:true,cold,output,checks:report.checks},null,2));
}
main().catch(e=>{console.error(e);process.exitCode=1;});
