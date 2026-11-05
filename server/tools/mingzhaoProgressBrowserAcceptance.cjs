// Native next-floor mouse, durable permanent progress and same-role restart.
'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path');
const {chromium,settings}=require('./browserRuntime.cjs');
async function main(){
  const rt=settings(),cold=process.argv.includes('--cold');assert.equal(rt.origin,'http://127.0.0.1:21160');assert.equal(process.env.WS_PORT,'21161');assert.ok(rt.dbFile.split(path.sep).includes('mingzhao-progress-authority'));
  const {Db}=await import('../src/db/db.ts'),{Repo}=await import('../src/db/repo.ts'),{Player}=await import('../src/game/player.ts');
  const {createHero}=await import('../src/game/modules/hero.ts'),{getMingzhaoSave}=await import('../src/game/services/mingzhaoState.ts'),{weekDayOf}=await import('../src/game/services/mingzhaoRules.ts');
  const {ByteReader,decode}=await import('../src/net/codec.ts');
  const output=path.join(rt.outputRoot,'progress-browser-'+Date.now()),fixtureFile=path.join(rt.outputRoot,'fixture.json');await fs.mkdir(output,{recursive:true});
  const dbCall=fn=>{const db=new Db(rt.dbFile);try{return fn(new Repo(db));}finally{db.close();}};
  const fixture=cold?JSON.parse(await fs.readFile(fixtureFile,'utf8')):dbCall(repo=>({roles:[false,true].map(broken=>{
    const stamp=Date.now(),account='progress_native_'+stamp+'_'+broken,a=repo.findOrCreateAccount({account,zoneId:1});
    const p=new Player(repo,repo.createRole({accountId:a.id,zoneId:1,name:broken?'通关坏档':'通关验收',lev:330,career:0,sex:1,realm:0,gold:0}));
    p.set('wallet',{res:{'-3':600}});p.set('hero',{heroes:[createHero(105010,1,160,10)],next_id:2,max_num:100,buy_count:0});p.set('formation',{pos:{1:1}});
    const first=weekDayOf(Math.floor(stamp/1000))*1000+1;Object.assign(getMingzhaoSave(p),{floors:{[first]:1},totalPass:1,metadata:{keep:7}});p.markDirty('mingzhao');assert.ok(p.flush(true));return{account,rid:p.rid,broken,first};
  })}));
  const raw=role=>dbCall(repo=>repo.db.get('SELECT data FROM role_module WHERE rid=? AND module=?',role.rid,'mingzhao').data);
  const write=(role,value)=>dbCall(repo=>repo.db.run('UPDATE role_module SET data=? WHERE rid=? AND module=?',value,role.rid,'mingzhao'));
  const state=role=>dbCall(repo=>Object.fromEntries(['wallet','bag','mingzhao'].map(key=>[key,repo.loadModule(role.rid,key,null)])));
  const recv=JSON.parse(await fs.readFile(path.join(__dirname,'../data/protocol/recv.json'))),report={passed:false,cold,checks:[],packets:[],errors:[],nativeErrors:[],failedRequests:[]};
  const browser=await chromium.launch({headless:true});let page;
  const wait=async(start,cmd)=>{for(let i=0;i<400;i++){const packet=report.packets.slice(start).find(p=>p.cmd===cmd);if(packet)return packet.data;await page.waitForTimeout(50);}throw Error('Missing '+cmd);};
  const ask=async(cmd,data={})=>{const start=report.packets.length;await page.evaluate(([cmd,data])=>NetMgr.gInst().sendMsg(cmd,data),[cmd,data]);return wait(start,cmd);};
  const next=async(expected,name)=>{const point=await page.evaluate(()=>{const button=ViewMgr.gInst().getViewByName(ViewConst.symbolui).cp5;if(!button?.stage||!button.visible||!button.touchEnabled)throw Error('Native next arrow missing');
    const stage=button.stage,b=button.getTransformedBounds(stage),c=document.querySelector('canvas').getBoundingClientRect(),x=b.x+b.width/2,y=b.y+b.height/2;let hit=stage.$hitTest(x,y);while(hit&&hit!==button)hit=hit.parent;if(hit!==button)throw Error('Native next arrow obscured');
    return{x:c.left+x*c.width/stage.stageWidth,y:c.top+y*c.height/stage.stageHeight};});const start=report.packets.length;await page.mouse.click(point.x,point.y);const response=await wait(start,11152);assert.equal(response.res,expected);await page.waitForTimeout(600);await page.screenshot({path:path.join(output,name+'.png')});return response;};
  try{
    for(const role of fixture.roles){
      if(role.broken&&!cold)continue;if(page){report.nativeErrors.push(...await page.evaluate(()=>globalThis.__progressErrors??[]));page.__closing=true;await page.close();}
      page=await browser.newPage({viewport:{width:900,height:1100}});const owner=page;
      page.on('pageerror',e=>report.errors.push(e.stack||e.message));page.on('requestfailed',r=>{const f={url:r.url(),error:r.failure()?.errorText};if(owner.__closing&&f.error==='net::ERR_ABORTED')(report.navigationCancellations??=[]).push(f);else report.failedRequests.push(f);});
      page.on('response',r=>{if(r.status()>=400)report.failedRequests.push({url:r.url(),status:r.status()});});
      page.on('websocket',ws=>{assert.equal(new URL(ws.url()).port,process.env.WS_PORT);ws.on('framereceived',f=>{if(typeof f.payload==='string')return;const b=Buffer.from(f.payload),cmd=b.readUInt16LE(4);if([10006,11150,11152,11153,17021].includes(cmd))report.packets.push({account:role.account,cmd,data:decode(recv[cmd],new ByteReader(b.subarray(6)))});});});
      await page.goto(rt.origin+'/index.html');await page.waitForFunction(()=>globalThis.LoginCtrl?.gLoginCtrl?.m_sltPoy);await page.evaluate(a=>LoginCtrl.gInst().startLogin(a),role.account);await page.waitForFunction(()=>!!LoginCtrl.gInst().m_curSelectServerData);
      const loginStart=report.packets.length;await page.evaluate(()=>LoginCtrl.gInst().connectServer());
      if(role.broken){const r=await wait(loginStart,10006);assert.equal(r.code,0);assert.match(r.msg,/冥沼通关存档异常/);assert.equal(raw(role),role.badRaw);await page.waitForTimeout(800);await page.screenshot({path:path.join(output,'cold-progress-login-refused.png')});report.checks.push('Same-DB stopped-server cold login refuses bad permanent floors before binding and preserves exact SQL');continue;}
      await page.waitForFunction(()=>!!RoleCtrl.gInst().getRoleInfo()&&HangupCtrl.gInst().m_curStageId>0,null,{timeout:120000});await page.waitForTimeout(1200);
      await page.evaluate(()=>{globalThis.__progressErrors=[];const net=NetMgr.gInst(),dispatch=net.dispatchEvent;net.dispatchEvent=function(){try{return dispatch.apply(this,arguments);}catch(e){__progressErrors.push(e.stack||String(e));throw e;}};ViewMgr.gInst().closeExceptPointView({[ViewConst.mainUpUi]:true});SymbolCtrl.gInst().openSymbolUI();});
      await page.waitForFunction(()=>ViewMgr.gInst().getViewByName(ViewConst.symbolui)?.cp5?.stage);await page.waitForTimeout(1200);
      if(!cold){
        for(const [label,patch] of [['bad-floors',{floors:[]}],['new-clear',{floors:{[role.first]:1,[role.first+1]:1},totalPass:2}],['bad-total',{totalPass:'1'}],['bad-time',{scoreTime:'bad'}]]){
          const original=raw(role),corrupt=JSON.stringify({...JSON.parse(original),...patch});write(role,corrupt);const before=state(role),start=report.packets.length;
          await next(0,'warm-refused-'+label);assert.deepEqual(state(role),before);assert.equal(raw(role),corrupt);assert.ok(!report.packets.slice(start).some(p=>[11150,17021].includes(p.cmd)));write(role,original);
        }
        const detail=await next(1,'warm-repaired-native-next');assert.equal(detail.floor_id,role.first+2);assert.equal(state(role).mingzhao.floors[role.first],1);assert.equal(state(role).mingzhao.totalPass,1);
        const before=state(role);assert.equal((await ask(11153)).res,1);assert.equal(state(role).wallet.res['-3'],before.wallet.res['-3']-50);
        report.checks.push('Original next-floor mouse refuses bad SQL and newer permanent clears without overwrite or rewards; repaired next succeeds and exact50-gold purchase persists with original permanent progress');
      }else{
        const before=state(role);assert.equal(before.wallet.res['-3'],550);assert.equal(before.mingzhao.floors[role.first],1);assert.equal(before.mingzhao.totalPass,1);assert.deepEqual(before.mingzhao.metadata,{keep:7});
        // Finish automatic entry detail requests before selecting the previous cleared floor.
        await page.waitForTimeout(1800);const r=await ask(11152,{floor_id:role.first});assert.equal(r.is_pass,1);
        await page.waitForFunction(first=>{const v=ViewMgr.gInst().getViewByName(ViewConst.symbolui);return v?.cp18?.visible&&v.nowMisson===first;},role.first);
        await page.waitForTimeout(500);await page.screenshot({path:path.join(output,'cold-original-permanent-clear.png')});
        assert.equal((await next(1,'cold-native-next')).floor_id,role.first+1);assert.deepEqual(state(role),before);report.checks.push('Same persisted role cold restart retains550 gold/permanent clear/total and metadata; actual cleared indicator renders and native next navigation adds no clears or rewards');
      }
    }
    if(!cold){for(const role of fixture.roles.filter(r=>r.broken)){role.badRaw=JSON.stringify({...JSON.parse(raw(role)),floors:[]});write(role,role.badRaw);}await fs.writeFile(fixtureFile,JSON.stringify(fixture,null,2));}
    report.nativeErrors.push(...await page.evaluate(()=>globalThis.__progressErrors??[]));const failures=[];
    for(const f of report.failedRequests){if(f.error==='net::ERR_ABORTED'&&/\.(m4a|mp3|ogg)$/i.test(new URL(f.url).pathname)){const r=await fetch(f.url);assert.equal(r.status,200);assert.match(r.headers.get('content-type')??'',/^audio\//);const bytes=(await r.arrayBuffer()).byteLength;assert.ok(bytes>0);(report.verifiedAudioCancellations??=[]).push({...f,bytes});}else failures.push(f);}report.failedRequests=failures;
    assert.deepEqual(report.errors,[]);assert.deepEqual(report.nativeErrors,[]);assert.deepEqual(report.failedRequests,[]);report.passed=true;
  }catch(e){report.fatal=e.stack||String(e);if(page)await page.screenshot({path:path.join(output,'failure.png')});throw e;}finally{await fs.writeFile(path.join(output,'report.json'),JSON.stringify(report,(_key,value)=>typeof value==='bigint'?value.toString():value,2));await browser.close();}
  console.log(JSON.stringify({passed:true,cold,output,checks:report.checks},null,2));
}
main().catch(e=>{console.error(e);process.exitCode=1;});
