// Real Yanshan mouse claim, SQL economic faults, signed boundary and stopped/restarted persistence.
'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path');
const {chromium,settings}=require('./browserRuntime.cjs');
async function main(){
  const rt=settings(),cold=process.argv.includes('--cold');
  assert.equal(rt.origin,'http://127.0.0.1:21280');assert.equal(process.env.WS_PORT,'21281');assert.ok(rt.dbFile.split(path.sep).includes('yanshan-reward-bounds'));
  const {Db}=await import('../src/db/db.ts'),{Repo}=await import('../src/db/repo.ts'),{Player}=await import('../src/game/player.ts');
  const {createHero}=await import('../src/game/modules/hero.ts'),{ByteReader,decode}=await import('../src/net/codec.ts');
  const {nextYanshanReset}=await import('../src/game/services/yanshanRules.ts');
  const output=path.join(rt.outputRoot,'bounds-browser-'+Date.now()),fixtureFile=path.join(rt.outputRoot,'fixture.json');await fs.mkdir(output,{recursive:true});
  const dbCall=fn=>{const db=new Db(rt.dbFile);try{return fn(new Repo(db));}finally{db.close();}};
  const fixture=cold?JSON.parse(await fs.readFile(fixtureFile,'utf8')):dbCall(repo=>{
    const account='yanshan_bounds_'+Date.now(),a=repo.findOrCreateAccount({account,zoneId:1});
    const p=new Player(repo,repo.createRole({accountId:a.id,zoneId:1,name:'炎山数量边界',lev:220,career:0,sex:1,realm:0,gold:0}));
    p.set('hero',{heroes:[createHero(105010,1,220,10)],next_id:2,max_num:100,buy_count:0});p.set('formation',{pos:{1:1}});p.set('wallet',{res:{'-3':600}});
    const keys=[1,2,3,4];p.set('yanshan',{difficulty:0,rounds:{0:{cond:Object.fromEntries(keys.map(b=>[b,[1,1,1]])),stars:Object.fromEntries(keys.map(b=>[b,3])),passed:Object.fromEntries(keys.map(b=>[b,1])),firstGot:Object.fromEntries(keys.map(b=>[b,1])),starClaimed:[],passClaimed:0}},teams:[],perfect:0,notice:0,needReset:0,opened:1,nextReset:nextYanshanReset(Math.floor(Date.now()/1000))});
    p.set('bag',{items:[{id:1000,base_id:1000140,num:2147483147,bind:1}],next_id:1001});assert.ok(p.flush(true));
    const overflowAccount=account+'_overflow',oa=repo.findOrCreateAccount({account:overflowAccount,zoneId:1}),op=new Player(repo,repo.createRole({accountId:oa.id,zoneId:1,name:'炎山超限拒绝',lev:220,career:0,sex:1,realm:0,gold:0}));
    for(const key of ['hero','formation','wallet','yanshan','bag'])op.set(key,structuredClone(p.read(key)));op.peek('bag').items[0].num++;op.markDirty('bag');assert.ok(op.flush(true));
    return{account,rid:p.rid,overflowAccount,overflowRid:op.rid};
  });
  const stateFor=rid=>dbCall(repo=>({modules:repo.db.all("SELECT module,data FROM role_module WHERE rid=? AND module IN ('yanshan','bag','wallet') ORDER BY module",rid).map(row=>({...row})),gold:repo.getRole(rid).gold}));
  const state=()=>stateFor(fixture.rid),read=key=>dbCall(repo=>repo.db.get('SELECT data FROM role_module WHERE rid=? AND module=?',fixture.rid,key).data);
  const write=(key,value)=>dbCall(repo=>repo.db.run('UPDATE role_module SET data=? WHERE rid=? AND module=?',value,fixture.rid,key));
  const amount=()=>dbCall(repo=>repo.loadModule(fixture.rid,'bag',{items:[]}).items.filter(item=>item.base_id===1000140).reduce((sum,item)=>sum+item.num,0));
  const recv=JSON.parse(await fs.readFile(path.join(__dirname,'../data/protocol/recv.json'))),report={passed:false,cold,checks:[],packets:[],errors:[],nativeErrors:[],failedRequests:[]};
  const browser=await chromium.launch({headless:true});let page;
  const wait=async(start,cmd)=>{for(let n=0;n<400;n++){const p=report.packets.slice(start).find(p=>p.cmd===cmd);if(p)return p.data;await page.waitForTimeout(50);}throw Error('Missing '+cmd);};
  const login=async account=>{
    await page.goto(rt.origin+'/index.html');await page.waitForFunction(()=>globalThis.LoginCtrl?.gLoginCtrl?.m_sltPoy);
    await page.evaluate(a=>LoginCtrl.gInst().startLogin(a),account);await page.waitForFunction(()=>!!LoginCtrl.gInst().m_curSelectServerData);await page.evaluate(()=>LoginCtrl.gInst().connectServer());
    await page.waitForFunction(()=>!!RoleCtrl.gInst().getRoleInfo()&&HangupCtrl.gInst().m_curStageId>0,null,{timeout:120000});
    await page.evaluate(()=>{globalThis.__boundsErrors=[];const net=NetMgr.gInst(),dispatch=net.dispatchEvent;net.dispatchEvent=function(){try{return dispatch.apply(this,arguments);}catch(e){__boundsErrors.push(e.stack||String(e));throw e;}};});
  };
  const open=async()=>{
    await page.evaluate(()=>{ViewMgr.gInst().closeExceptPointView({[ViewConst.mainUpUi]:true});YsyjCtrl.gInst().opMain();});
    await page.waitForFunction(()=>ViewMgr.gInst().getViewByName(ViewConst.ysyjui)?.visible&&YsyjCtrl.gInst()._yjDt?.star===12);await page.evaluate(()=>YsyjCtrl.gInst().closeView(ViewConst.ysyjTip));
  };
  const shot=async name=>{await page.waitForTimeout(500);await page.evaluate(()=>ViewMgr.gInst().closeExceptPointView({[ViewConst.mainUpUi]:true,[ViewConst.ysyjui]:true}));await page.screenshot({path:path.join(output,name+'.png')});};
  const click=async()=>{
    await page.waitForTimeout(350);const point=await page.evaluate(()=>{
      const button=ViewMgr.gInst().getViewByName(ViewConst.ysyjui).group.getChildByName('boxGroup0');if(!button?.stage||!button.visible)throw Error('Native box unavailable');
      const stage=button.stage,b=button.getTransformedBounds(stage),c=document.querySelector('canvas').getBoundingClientRect(),x=b.x+b.width/2,y=b.y+b.height/2;
      let hit=stage.$hitTest(x,y);while(hit&&hit!==button)hit=hit.parent;if(hit!==button)throw Error('Native box obscured');return{x:c.left+x*c.width/stage.stageWidth,y:c.top+y*c.height/stage.stageHeight};
    });await page.mouse.click(point.x,point.y);
  };
  try{
    page=await browser.newPage({viewport:{width:900,height:1100}});
    page.on('pageerror',e=>report.errors.push(e.stack||e.message));page.on('requestfailed',r=>report.failedRequests.push({url:r.url(),error:r.failure()?.errorText}));page.on('response',r=>{if(r.status()>=400)report.failedRequests.push({url:r.url(),status:r.status()});});
    page.on('websocket',ws=>{assert.equal(new URL(ws.url()).port,process.env.WS_PORT);ws.on('framereceived',f=>{if(typeof f.payload==='string')return;const b=Buffer.from(f.payload),cmd=b.readUInt16LE(4);if([11330,11336,14002,17000,17021].includes(cmd))report.packets.push({cmd,data:decode(recv[cmd],new ByteReader(b.subarray(6)))});});});
    if(!cold){
      await login(fixture.overflowAccount);await open();const before=stateFor(fixture.overflowRid),start=report.packets.length;
      await click();assert.equal((await wait(start,11336)).res,0);await page.waitForTimeout(350);assert.deepEqual(stateFor(fixture.overflowRid),before);assert.ok(!report.packets.slice(start).some(p=>[11330,14002,17021].includes(p.cmd)));
      await shot('warm-signed-overflow-refused');report.nativeErrors.push(...await page.evaluate(()=>__boundsErrors));report.checks.push('Actual ten-star mouse refuses2147483148 +500, preserving claim, SQL and notifications');
    }
    await login(fixture.account);await open();await shot(cold?'cold-signed-maximum':'warm-exact-boundary-ready');
    if(!cold){
      for(const [key,bad] of [['bag','{broken'],['bag',JSON.stringify({items:[{id:1000,base_id:1000140,num:-1,bind:1}],next_id:1001})],['wallet',JSON.stringify({res:{'-3':-1}})]]){
        const original=read(key);write(key,bad);const before=state(),start=report.packets.length;await click();assert.equal((await wait(start,11336)).res,0);await page.waitForTimeout(350);
        assert.deepEqual(state(),before);assert.equal(read(key),bad);assert.ok(!report.packets.slice(start).some(p=>[11330,14002,17021].includes(p.cmd)));await shot('warm-refused-'+key+(bad==='{broken'?'-json':'-negative'));write(key,original);
      }
      report.checks.push('Healthy warm cache cannot hide actual broken/negative bag or negative wallet SQL; mouse refuses all with exact source and claim retained');
      const start=report.packets.length;await click();assert.equal((await wait(start,11336)).res,1);await wait(start,11330);
      await page.waitForFunction(()=>YsyjCtrl.gInst()._yjDt.rwList.find(r=>r.star===10)?.is_reward===2);assert.equal(amount(),2147483647);assert.deepEqual(JSON.parse(read('yanshan')).rounds[0].starClaimed,[10]);
      const bagPacket=report.packets.slice(start).find(p=>p.cmd===17000&&p.data.items?.some(i=>i.id===1000&&i.quantity===2147483647));assert.ok(bagPacket,'R17000 must encode exact signed maximum');await shot('warm-repaired-exact-maximum-claimed');
      const before=state(),next=report.packets.length;await page.evaluate(()=>YsyjCtrl.gInst().sd11336(10));assert.equal((await wait(next,11336)).res,0);assert.deepEqual(state(),before);
      fixture.expected=before;await fs.writeFile(fixtureFile,JSON.stringify(fixture,null,2));report.checks.push('Restored SQL permits original mouse to grant exactly500 to2147483647; actual R17000 and claimed UI agree, repeat grants nothing');
    }else{
      assert.deepEqual(state(),fixture.expected);assert.equal(amount(),2147483647);assert.equal(await page.evaluate(()=>YsyjCtrl.gInst()._yjDt.rwList.find(r=>r.star===10).is_reward),2);
      const before=state(),start=report.packets.length;await page.evaluate(()=>YsyjCtrl.gInst().sd11336(10));assert.equal((await wait(start,11336)).res,0);assert.deepEqual(state(),before);await shot('cold-exact-maximum-and-claimed');report.checks.push('Same role after actual stopped/restarted server retains exact2147483647,600 gold and claimed UI; repeat refuses without mutation');
    }
    report.nativeErrors.push(...await page.evaluate(()=>__boundsErrors));const failures=[];
    for(const f of report.failedRequests){if(f.error==='net::ERR_ABORTED'&&/\.(m4a|mp3|ogg)$/i.test(new URL(f.url).pathname)){const r=await fetch(f.url);assert.equal(r.status,200);assert.match(r.headers.get('content-type')??'',/^audio\//);assert.ok((await r.arrayBuffer()).byteLength>0);}else failures.push(f);}report.failedRequests=failures;
    assert.equal(dbCall(repo=>repo.db.get('PRAGMA integrity_check').integrity_check),'ok');assert.deepEqual(report.errors,[]);assert.deepEqual(report.nativeErrors,[]);assert.deepEqual(report.failedRequests,[]);report.passed=true;
  }catch(e){report.fatal=e.stack||String(e);if(page)await page.screenshot({path:path.join(output,'failure.png')});throw e;}
  finally{await fs.writeFile(path.join(output,'report.json'),JSON.stringify(report,null,2));await browser.close();}
  console.log(JSON.stringify({passed:true,cold,output,checks:report.checks},null,2));
}
main().catch(e=>{console.error(e);process.exitCode=1;});
