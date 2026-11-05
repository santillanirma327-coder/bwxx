// Original hard tower panel, explicit world midnight and same-role restart.
'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path');
const {chromium,settings}=require('./browserRuntime.cjs');
async function main(){
  const rt=settings(),cold=process.argv.includes('--cold');assert.equal(rt.origin,'http://127.0.0.1:21190');assert.equal(process.env.WS_PORT,'21191');assert.ok(rt.dbFile.split(path.sep).includes('hard-tower-world-clock'));
  const {Db}=await import('../src/db/db.ts'),{Repo}=await import('../src/db/repo.ts'),{Player}=await import('../src/game/player.ts');
  const {createHero}=await import('../src/game/modules/hero.ts');
  const {ByteReader,decode}=await import('../src/net/codec.ts');
  const output=path.join(rt.outputRoot,'hard-clock-browser-'+Date.now()),fixtureFile=path.join(rt.outputRoot,'fixture.json');await fs.mkdir(output,{recursive:true});
  const dbCall=fn=>{const db=new Db(rt.dbFile);try{return fn(new Repo(db));}finally{db.close();}};
  const boundary=Math.floor((Math.floor(Date.now()/1000)+28800)/86400)*86400-28800+86400;
  const day=seconds=>new Date((seconds+28800)*1000).toISOString().slice(0,10);
  const fixture=cold?JSON.parse(await fs.readFile(fixtureFile,'utf8')):dbCall(repo=>{
    const stamp=Date.now(),account='hard_clock_'+stamp,a=repo.findOrCreateAccount({account,zoneId:1});
    const p=new Player(repo,repo.createRole({accountId:a.id,zoneId:1,name:'困难日界',lev:200,career:0,sex:1,realm:0,gold:0}));
    p.set('wallet',{res:{'-3':600}});p.set('hero',{heroes:[createHero(105010,1,160,10)],next_id:2,max_num:100,buy_count:0});p.set('formation',{pos:{1:1}});
    p.set('rgman',{hard_pass:20,day:day(boundary-1),free_used:2,buy:3,buy_used:3,draws:[20],emb:{44:{1:1}},metadata:{keep:7}});assert.ok(p.flush(true));return{account,rid:p.rid,boundary};
  });
  const state=()=>dbCall(repo=>Object.fromEntries(['wallet','rgman'].map(key=>[key,repo.loadModule(fixture.rid,key,null)])));
  const recv=JSON.parse(await fs.readFile(path.join(__dirname,'../data/protocol/recv.json'))),report={passed:false,cold,checks:[],packets:[],errors:[],nativeErrors:[],failedRequests:[]};
  const browser=await chromium.launch({headless:true});let page;
  const wait=async(start,cmd)=>{for(let i=0;i<400;i++){const packet=report.packets.slice(start).find(p=>p.cmd===cmd);if(packet)return packet.data;await page.waitForTimeout(50);}throw Error('Missing '+cmd);};
  const ask=async(cmd,data={})=>{const start=report.packets.length;await page.evaluate(([cmd,data])=>NetMgr.gInst().sendMsg(cmd,data),[cmd,data]);return wait(start,cmd);};
  const shot=async name=>{await page.waitForTimeout(1200);await page.evaluate(()=>{ViewMgr.gInst().closeExceptPointView({[ViewConst.mainUpUi]:true,[ViewConst.runningManUi]:true});const view=ViewMgr.gInst().getViewByName(ViewConst.runningManUi);if(view._isHard!==1||view._zjInfo.type!==1)throw Error('Unrelated dungeon notification replaced hard tower mode');});await page.screenshot({path:path.join(output,name+'.png')});};
  const native=async(cmd,fn)=>{const start=report.packets.length;await page.evaluate(fn);return wait(start,cmd);};
  const clock=async seconds=>{const response=await ask(10110,{cmd:'设服务器时间 '+seconds});assert.match(JSON.stringify(response),/已设为/);};
  const panel=async()=>{const r=await native(11301,()=>RgManCtrl.gInst().cs11301(1));assert.equal(r.is_hard,1);return r;};
  try{
      page=await browser.newPage({viewport:{width:900,height:1100}});const owner=page;
      page.on('pageerror',e=>report.errors.push(e.stack||e.message));page.on('requestfailed',r=>{const f={url:r.url(),error:r.failure()?.errorText};if(owner.__closing&&f.error==='net::ERR_ABORTED')(report.navigationCancellations??=[]).push(f);else report.failedRequests.push(f);});
      page.on('response',r=>{if(r.status()>=400)report.failedRequests.push({url:r.url(),status:r.status()});});
      page.on('websocket',ws=>{assert.equal(new URL(ws.url()).port,process.env.WS_PORT);ws.on('framereceived',f=>{if(typeof f.payload==='string')return;const b=Buffer.from(f.payload),cmd=b.readUInt16LE(4);if([10110,11301,11307,15001,17021].includes(cmd))report.packets.push({account:fixture.account,cmd,data:decode(recv[cmd],new ByteReader(b.subarray(6)))});});});
      await page.goto(rt.origin+'/index.html');await page.waitForFunction(()=>globalThis.LoginCtrl?.gLoginCtrl?.m_sltPoy);await page.evaluate(a=>LoginCtrl.gInst().startLogin(a),fixture.account);await page.waitForFunction(()=>!!LoginCtrl.gInst().m_curSelectServerData);
      await page.evaluate(()=>LoginCtrl.gInst().connectServer());
      await page.waitForFunction(()=>!!RoleCtrl.gInst().getRoleInfo()&&HangupCtrl.gInst().m_curStageId>0,null,{timeout:120000});await page.waitForTimeout(1200);
      await page.evaluate(()=>{globalThis.__teamErrors=[];const net=NetMgr.gInst(),dispatch=net.dispatchEvent;net.dispatchEvent=function(){try{return dispatch.apply(this,arguments);}catch(e){__teamErrors.push(e.stack||String(e));throw e;}};ViewMgr.gInst().closeExceptPointView({[ViewConst.mainUpUi]:true});});
      await clock(fixture.boundary-120);
      await page.evaluate(()=>DailyDungeonCtrl.gInst().openRunManUi(0,true,1));
      await page.waitForFunction(()=>ViewMgr.gInst().viewIsVisible(ViewConst.sCampCopyUi)||ViewMgr.gInst().viewIsVisible(ViewConst.runningManUi));
      await page.waitForFunction(()=>ViewMgr.gInst().getViewByName(ViewConst.runningManUi)?._zjInfo?.type===1);await page.waitForTimeout(600);
      if(!cold){
        const before=await panel();assert.equal(before.free_complete_times,0);assert.equal(before.day_buy_complete_times,3);assert.equal((await native(11307,()=>RgManCtrl.gInst().cs11307(1))).res,0);await shot('warm-before-shanghai-midnight-exhausted');
        await clock(fixture.boundary+2);const reset=await panel();assert.equal(reset.free_complete_times,2);assert.equal(reset.day_buy_complete_times,0);await shot('warm-after-shanghai-midnight');
        assert.equal((await native(11307,()=>RgManCtrl.gInst().cs11307(1))).res,1);const paid=state();assert.equal(paid.wallet.res['-3'],580);assert.equal(paid.rgman.buy,1);assert.equal(paid.rgman.day,day(fixture.boundary));
        await clock(fixture.boundary-3600);const back=await panel();assert.equal(back.free_complete_times,2);assert.equal(back.day_buy_complete_times,1);assert.deepEqual(state(),paid);await shot('warm-clock-rollback-keeps-paid-count');
        assert.equal(paid.rgman.hard_pass,20);assert.deepEqual(paid.rgman.draws,[20]);assert.deepEqual(paid.rgman.emb,{44:{1:1}});assert.deepEqual(paid.rgman.metadata,{keep:7});
        fixture.expected=paid;await fs.writeFile(fixtureFile,JSON.stringify(fixture,null,2));report.checks.push('Original hard tower panel stays exhausted before explicit Shanghai midnight, resets once at world midnight, charges first20-gold tier through original controller, and retains paid count/progress/claim/formation under rollback');
      }else{
        const before=state();assert.deepEqual(before,fixture.expected);const r=await panel();assert.equal(r.free_complete_times,2);assert.equal(r.day_buy_complete_times,1);assert.deepEqual(state(),before);await shot('cold-original-hard-tower-counter');
        report.checks.push('Same role and SQLite cold restart retains580 gold/current day/two free sweeps/one paid count and permanent progress; earlier world clock cannot reset these values');
      }
      assert.match(JSON.stringify(await ask(10110,{cmd:'恢复服务器时间'})),/已恢复/);report.clockRestored=true;
    report.nativeErrors.push(...await page.evaluate(()=>globalThis.__teamErrors??[]));const failures=[];
    for(const f of report.failedRequests){if(f.error==='net::ERR_ABORTED'&&/\.(m4a|mp3|ogg)$/i.test(new URL(f.url).pathname)){const r=await fetch(f.url);assert.equal(r.status,200);assert.match(r.headers.get('content-type')??'',/^audio\//);const bytes=(await r.arrayBuffer()).byteLength;assert.ok(bytes>0);(report.verifiedAudioCancellations??=[]).push({...f,bytes});}else failures.push(f);}report.failedRequests=failures;
    assert.deepEqual(report.errors,[]);assert.deepEqual(report.nativeErrors,[]);assert.deepEqual(report.failedRequests,[]);report.passed=true;
  }catch(e){report.fatal=e.stack||String(e);if(page)await page.screenshot({path:path.join(output,'failure.png')});throw e;}finally{if(page&&!report.clockRestored)try{await ask(10110,{cmd:'恢复服务器时间'});report.clockRestored=true;}catch(e){report.clockRestoreError=String(e);}await fs.writeFile(path.join(output,'report.json'),JSON.stringify(report,(_key,value)=>typeof value==='bigint'?value.toString():value,2));await browser.close();}
  console.log(JSON.stringify({passed:true,cold,output,checks:report.checks},null,2));
}
main().catch(e=>{console.error(e);process.exitCode=1;});
