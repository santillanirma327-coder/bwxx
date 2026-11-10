// Native reward button, fresh SQL faults, repaired reward, then real same-database server restart.
'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path');
const {chromium,settings}=require('./browserRuntime.cjs');
async function main(){
  const rt=settings(),cold=process.argv.includes('--cold');
  assert.equal(rt.origin,'http://127.0.0.1:21270');assert.equal(process.env.WS_PORT,'21271');
  assert.ok(rt.dbFile.split(path.sep).includes('yanshan-state-authority'));
  const {Db}=await import('../src/db/db.ts'),{Repo}=await import('../src/db/repo.ts'),{Player}=await import('../src/game/player.ts');
  const {createHero}=await import('../src/game/modules/hero.ts'),{ByteReader,decode}=await import('../src/net/codec.ts');
  const {nextYanshanReset}=await import('../src/game/services/yanshanRules.ts');
  const output=path.join(rt.outputRoot,'authority-browser-'+Date.now()),fixtureFile=path.join(rt.outputRoot,'fixture.json');await fs.mkdir(output,{recursive:true});
  const dbCall=fn=>{const db=new Db(rt.dbFile);try{return fn(new Repo(db));}finally{db.close();}};
  const fixture=cold?JSON.parse(await fs.readFile(fixtureFile,'utf8')):dbCall(repo=>{
    const account='yanshan_source_'+Date.now(),a=repo.findOrCreateAccount({account,zoneId:1});
    const p=new Player(repo,repo.createRole({accountId:a.id,zoneId:1,name:'炎山来源',lev:220,career:0,sex:1,realm:0,gold:0}));
    p.set('hero',{heroes:[createHero(105010,1,220,10)],next_id:2,max_num:100,buy_count:0});p.set('formation',{pos:{1:1}});
    const keys=[1,2,3,4];p.set('yanshan',{difficulty:0,rounds:{0:{cond:Object.fromEntries(keys.map(b=>[b,[1,1,1]])),
      stars:Object.fromEntries(keys.map(b=>[b,3])),passed:Object.fromEntries(keys.map(b=>[b,1])),firstGot:Object.fromEntries(keys.map(b=>[b,1])),starClaimed:[],passClaimed:0}},
      teams:[],perfect:0,notice:0,needReset:0,opened:1,nextReset:nextYanshanReset(Math.floor(Date.now()/1000))});
    p.set('bag',{items:[],next_id:1000});assert.ok(p.flush(true));return{account,rid:p.rid};
  });
  const raw=()=>dbCall(repo=>repo.db.get("SELECT data FROM role_module WHERE rid=? AND module='yanshan'",fixture.rid).data);
  const write=value=>dbCall(repo=>repo.db.run("UPDATE role_module SET data=? WHERE rid=? AND module='yanshan'",value,fixture.rid));
  const state=()=>dbCall(repo=>({modules:repo.db.all("SELECT module,data FROM role_module WHERE rid=? AND module IN ('yanshan','bag','wallet') ORDER BY module",fixture.rid).map(row=>({...row})),gold:repo.getRole(fixture.rid).gold}));
  const scraps=()=>dbCall(repo=>(repo.loadModule(fixture.rid,'bag',{items:[]}).items.filter(item=>item.base_id===1000140).reduce((sum,item)=>sum+item.num,0)));
  const recv=JSON.parse(await fs.readFile(path.join(__dirname,'../data/protocol/recv.json')));
  const report={passed:false,cold,checks:[],packets:[],errors:[],nativeErrors:[],failedRequests:[]};
  const browser=await chromium.launch({headless:true});let page;
  const wait=async(start,cmd)=>{for(let n=0;n<400;n++){const p=report.packets.slice(start).find(p=>p.cmd===cmd);if(p)return p.data;await page.waitForTimeout(50);}throw Error('Missing '+cmd);};
  const open=async()=>{
    await page.evaluate(()=>{ViewMgr.gInst().closeExceptPointView({[ViewConst.mainUpUi]:true});YsyjCtrl.gInst().opMain();});
    await page.waitForFunction(()=>ViewMgr.gInst().getViewByName(ViewConst.ysyjui)?.visible&&YsyjCtrl.gInst()._yjDt?.star===12);
    await page.evaluate(()=>YsyjCtrl.gInst().closeView(ViewConst.ysyjTip));
  };
  const shot=async name=>{await page.waitForTimeout(500);await page.evaluate(()=>ViewMgr.gInst().closeExceptPointView({[ViewConst.mainUpUi]:true,[ViewConst.ysyjui]:true}));await page.screenshot({path:path.join(output,name+'.png')});};
  const clickBox=async()=>{
    await page.waitForTimeout(350);
    const point=await page.evaluate(()=>{
      // The original UI hides awardBox0 and displays its animated boxGroup0 when claimable.
      const button=ViewMgr.gInst().getViewByName(ViewConst.ysyjui).group.getChildByName('boxGroup0');
      if(!button?.stage||!button.visible)throw Error('Native ten-star box unavailable');
      const stage=button.stage,b=button.getTransformedBounds(stage),c=document.querySelector('canvas').getBoundingClientRect(),x=b.x+b.width/2,y=b.y+b.height/2;
      let hit=stage.$hitTest(x,y);while(hit&&hit!==button)hit=hit.parent;if(hit!==button)throw Error('Native box obscured');
      return{x:c.left+x*c.width/stage.stageWidth,y:c.top+y*c.height/stage.stageHeight};
    });await page.mouse.click(point.x,point.y);
  };
  const connect=async()=>{
    await page.goto(rt.origin+'/index.html');await page.waitForFunction(()=>globalThis.LoginCtrl?.gLoginCtrl?.m_sltPoy);
    await page.evaluate(a=>LoginCtrl.gInst().startLogin(a),fixture.account);await page.waitForFunction(()=>!!LoginCtrl.gInst().m_curSelectServerData);
    await page.evaluate(()=>LoginCtrl.gInst().connectServer());
  };
  try{
    page=await browser.newPage({viewport:{width:900,height:1100}});
    page.on('pageerror',e=>report.errors.push(e.stack||e.message));page.on('requestfailed',r=>report.failedRequests.push({url:r.url(),error:r.failure()?.errorText}));
    page.on('response',r=>{if(r.status()>=400)report.failedRequests.push({url:r.url(),status:r.status()});});
    page.on('websocket',ws=>{assert.equal(new URL(ws.url()).port,process.env.WS_PORT);ws.on('framereceived',f=>{
      if(typeof f.payload==='string')return;const b=Buffer.from(f.payload),cmd=b.readUInt16LE(4);
      if([10006,11330,11336,14002,17021].includes(cmd))report.packets.push({cmd,data:decode(recv[cmd],new ByteReader(b.subarray(6)))});
      if(cmd===11337)report.errors.push('Unexpected nonexistent R11337');
    });});
    await connect();await page.waitForFunction(()=>!!RoleCtrl.gInst().getRoleInfo()&&HangupCtrl.gInst().m_curStageId>0,null,{timeout:120000});
    await page.evaluate(()=>{globalThis.__sourceErrors=[];const net=NetMgr.gInst(),dispatch=net.dispatchEvent;net.dispatchEvent=function(){try{return dispatch.apply(this,arguments);}catch(e){__sourceErrors.push(e.stack||String(e));throw e;}};});
    await open();await shot(cold?'cold-claimed-ten-star':'warm-twelve-star-ready');
    if(!cold){
      const original=raw();assert.equal(scraps(),0);
      const badSources=[['claimed',JSON.stringify({...JSON.parse(original),rounds:{0:{...JSON.parse(original).rounds[0],starClaimed:[10]}}})],
        ['malformed-json','{broken'],['negative-star',JSON.stringify({...JSON.parse(original),rounds:{0:{...JSON.parse(original).rounds[0],stars:{1:-1}}}})]];
      for(const [label,bad] of badSources){
        write(bad);const before=state(),start=report.packets.length;await clickBox();assert.equal((await wait(start,11336)).res,0);await page.waitForTimeout(350);
        assert.deepEqual(state(),before);assert.equal(raw(),bad);assert.equal(scraps(),0);
        assert.ok(!report.packets.slice(start).some(p=>[11330,14002,17021].includes(p.cmd)));await shot('warm-refused-'+label);write(original);
      }
      report.checks.push('Actual native ten-star mouse click refuses newer SQL claim, broken JSON and negative SQL stars with exact source/bag/wallet retained and no success effect');
      let start=report.packets.length;await clickBox();assert.equal((await wait(start,11336)).res,1);await wait(start,11330);
      await page.waitForFunction(()=>YsyjCtrl.gInst()._yjDt.rwList.find(r=>r.star===10)?.is_reward===2);
      assert.equal(scraps(),500);assert.deepEqual(JSON.parse(raw()).rounds[0].starClaimed,[10]);await shot('warm-repaired-exact-five-hundred');
      const before=state();start=report.packets.length;await page.evaluate(()=>YsyjCtrl.gInst().sd11336(10));assert.equal((await wait(start,11336)).res,0);assert.deepEqual(state(),before);
      fixture.expected=before;await fs.writeFile(fixtureFile,JSON.stringify(fixture,null,2));
      report.checks.push('Restoring SQL allows the same warm native button to grant exactly500 once; original controller duplicate request refuses');
    }else{
      assert.deepEqual(state(),fixture.expected);assert.equal(scraps(),500);
      assert.equal(await page.evaluate(()=>YsyjCtrl.gInst()._yjDt.rwList.find(r=>r.star===10).is_reward),2);
      const before=state(),start=report.packets.length;await page.evaluate(()=>YsyjCtrl.gInst().sd11336(10));assert.equal((await wait(start,11336)).res,0);assert.deepEqual(state(),before);
      report.checks.push('Actual server stop/restart, same database and role retain claimed UI and exactly500; duplicate request still refuses');
      report.nativeErrors.push(...await page.evaluate(()=>__sourceErrors));
      const saved=raw();write('{broken');const bad=state(),next=report.packets.length;await connect();const denied=await wait(next,10006);
      assert.equal(denied.code,0);assert.match(denied.msg,/炎山/);assert.equal(raw(),'{broken');assert.deepEqual(state(),bad);await page.screenshot({path:path.join(output,'cold-broken-source-login-refused.png')});write(saved);
      report.checks.push('Original reconnect refuses broken Yanshan SQL before binding and retains exact source');
    }
    if(!cold)report.nativeErrors.push(...await page.evaluate(()=>__sourceErrors));
    const failures=[];for(const f of report.failedRequests){
      if(f.error==='net::ERR_ABORTED'&&/\.(m4a|mp3|ogg)$/i.test(new URL(f.url).pathname)){const r=await fetch(f.url);assert.equal(r.status,200);assert.match(r.headers.get('content-type')??'',/^audio\//);assert.ok((await r.arrayBuffer()).byteLength>0);}else failures.push(f);
    }report.failedRequests=failures;
    assert.deepEqual(report.errors,[]);assert.deepEqual(report.nativeErrors,[]);assert.deepEqual(report.failedRequests,[]);report.passed=true;
  }catch(e){report.fatal=e.stack||String(e);if(page)await page.screenshot({path:path.join(output,'failure.png')});throw e;}
  finally{await fs.writeFile(path.join(output,'report.json'),JSON.stringify(report,null,2));await browser.close();}
  console.log(JSON.stringify({passed:true,cold,output,checks:report.checks},null,2));
}
main().catch(e=>{console.error(e);process.exitCode=1;});
