// Original formation editor, refused SQL corruption and same-role cold restart.
'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path');
const {chromium,settings}=require('./browserRuntime.cjs');
async function main(){
  const rt=settings(),cold=process.argv.includes('--cold');assert.equal(rt.origin,'http://127.0.0.1:21170');assert.equal(process.env.WS_PORT,'21171');assert.ok(rt.dbFile.split(path.sep).includes('mingzhao-team-authority'));
  const {Db}=await import('../src/db/db.ts'),{Repo}=await import('../src/db/repo.ts'),{Player}=await import('../src/game/player.ts');
  const {createHero}=await import('../src/game/modules/hero.ts'),{getMingzhaoSave}=await import('../src/game/services/mingzhaoState.ts'),{weekDayOf}=await import('../src/game/services/mingzhaoRules.ts');
  const {ByteReader,decode}=await import('../src/net/codec.ts');
  const output=path.join(rt.outputRoot,'team-browser-'+Date.now()),fixtureFile=path.join(rt.outputRoot,'fixture.json');await fs.mkdir(output,{recursive:true});
  const dbCall=fn=>{const db=new Db(rt.dbFile);try{return fn(new Repo(db));}finally{db.close();}};
  const teams=[{type:46,pos_list:[{pos:1,id:1}]},{type:47,pos_list:[{pos:1,id:2}]}];
  const fixture=cold?JSON.parse(await fs.readFile(fixtureFile,'utf8')):dbCall(repo=>({roles:[false,true].map(broken=>{
    const stamp=Date.now(),account='team_native_'+stamp+'_'+broken,a=repo.findOrCreateAccount({account,zoneId:1});
    const p=new Player(repo,repo.createRole({accountId:a.id,zoneId:1,name:broken?'布阵坏档':'布阵验收',lev:330,career:0,sex:1,realm:0,gold:0}));
    p.set('wallet',{res:{'-3':600}});p.set('hero',{heroes:[createHero(105010,1,1,1),createHero(105020,2,1,1)],next_id:3,max_num:100,buy_count:0});p.set('formation',{pos:{1:1}});
    const first=weekDayOf(Math.floor(stamp/1000))*1000+1;Object.assign(getMingzhaoSave(p),{teams,metadata:{keep:7}});for(let n=0;n<23;n++)getMingzhaoSave(p).floors[first+n]=1;
    p.markDirty('mingzhao');assert.ok(p.flush(true));return{account,rid:p.rid,broken,first};
  })}));
  const raw=role=>dbCall(repo=>repo.db.get('SELECT data FROM role_module WHERE rid=? AND module=?',role.rid,'mingzhao').data);
  const write=(role,value)=>dbCall(repo=>repo.db.run('UPDATE role_module SET data=? WHERE rid=? AND module=?',value,role.rid,'mingzhao'));
  const state=role=>dbCall(repo=>Object.fromEntries(['wallet','bag','mingzhao','formation'].map(key=>[key,repo.loadModule(role.rid,key,null)])));
  const recv=JSON.parse(await fs.readFile(path.join(__dirname,'../data/protocol/recv.json'))),report={passed:false,cold,checks:[],packets:[],errors:[],nativeErrors:[],failedRequests:[]};
  const browser=await chromium.launch({headless:true});let page;
  const wait=async(start,cmd)=>{for(let i=0;i<400;i++){const packet=report.packets.slice(start).find(p=>p.cmd===cmd);if(packet)return packet.data;await page.waitForTimeout(50);}throw Error('Missing '+cmd);};
  const ask=async(cmd,data={})=>{const start=report.packets.length;await page.evaluate(([cmd,data])=>NetMgr.gInst().sendMsg(cmd,data),[cmd,data]);return wait(start,cmd);};
  const mouse=async(view,key)=>{const point=await page.evaluate(([view,key])=>{const button=ViewMgr.gInst().getViewByName(ViewConst[view])[key];if(!button?.stage||!button.visible||!button.touchEnabled)throw Error('Native button unavailable '+view+'/'+key);
    const stage=button.stage,b=button.getTransformedBounds(stage),c=document.querySelector('canvas').getBoundingClientRect(),x=b.x+b.width/2,y=b.y+b.height/2;let hit=stage.$hitTest(x,y);while(hit&&hit!==button)hit=hit.parent;if(hit!==button)throw Error('Native button obscured '+key);
    return{x:c.left+x*c.width/stage.stageWidth,y:c.top+y*c.height/stage.stageHeight};},[view,key]);await page.mouse.click(point.x,point.y);};
  const shot=async name=>{await page.waitForTimeout(500);await page.screenshot({path:path.join(output,name+'.png')});};
  const editor=async()=>{await page.evaluate(()=>SymbolCtrl.gInst().openChanll());await page.waitForFunction(()=>ViewMgr.gInst().getViewByName(ViewConst.symbolChallUi)?.okBtn?.stage);await page.waitForTimeout(500);
    const start=report.packets.length;await mouse('symbolChallUi','okBtn');await wait(start,11157);await page.waitForFunction(()=>ViewMgr.gInst().getViewByName(ViewConst.comEmbattleUi)?.modelItemList?.filter(i=>i.getItemData()).length===1);await page.waitForTimeout(500);
    assert.deepEqual(await page.evaluate(()=>ComEmbattleCtrl.gInst().getSendList()),teams);};
  try{
    for(const role of fixture.roles){
      if(role.broken&&!cold)continue;if(page){report.nativeErrors.push(...await page.evaluate(()=>globalThis.__teamErrors??[]));page.__closing=true;await page.close();}
      page=await browser.newPage({viewport:{width:900,height:1100}});const owner=page;
      page.on('pageerror',e=>report.errors.push(e.stack||e.message));page.on('requestfailed',r=>{const f={url:r.url(),error:r.failure()?.errorText};if(owner.__closing&&f.error==='net::ERR_ABORTED')(report.navigationCancellations??=[]).push(f);else report.failedRequests.push(f);});
      page.on('response',r=>{if(r.status()>=400)report.failedRequests.push({url:r.url(),status:r.status()});});
      page.on('websocket',ws=>{assert.equal(new URL(ws.url()).port,process.env.WS_PORT);ws.on('framereceived',f=>{if(typeof f.payload==='string')return;const b=Buffer.from(f.payload),cmd=b.readUInt16LE(4);if([10006,11150,11151,11152,11156,11157,14002,17021].includes(cmd))report.packets.push({account:role.account,cmd,data:decode(recv[cmd],new ByteReader(b.subarray(6)))});});});
      await page.goto(rt.origin+'/index.html');await page.waitForFunction(()=>globalThis.LoginCtrl?.gLoginCtrl?.m_sltPoy);await page.evaluate(a=>LoginCtrl.gInst().startLogin(a),role.account);await page.waitForFunction(()=>!!LoginCtrl.gInst().m_curSelectServerData);
      const loginStart=report.packets.length;await page.evaluate(()=>LoginCtrl.gInst().connectServer());
      if(role.broken){const r=await wait(loginStart,10006);assert.equal(r.code,0);assert.match(r.msg,/冥沼布阵存档异常/);assert.equal(raw(role),role.badRaw);await shot('cold-team-login-refused');report.checks.push('Same-DB cold login refuses corrupt teams before binding and preserves exact SQL');continue;}
      await page.waitForFunction(()=>!!RoleCtrl.gInst().getRoleInfo()&&HangupCtrl.gInst().m_curStageId>0,null,{timeout:120000});await page.waitForTimeout(1200);
      await page.evaluate(()=>{globalThis.__teamErrors=[];const net=NetMgr.gInst(),dispatch=net.dispatchEvent;net.dispatchEvent=function(){try{return dispatch.apply(this,arguments);}catch(e){__teamErrors.push(e.stack||String(e));throw e;}};ViewMgr.gInst().closeExceptPointView({[ViewConst.mainUpUi]:true});SymbolCtrl.gInst().openSymbolUI();SymbolCtrl.gInst().noTips=true;});
      await page.waitForFunction(()=>ViewMgr.gInst().getViewByName(ViewConst.symbolui)?.cp5?.stage);await page.waitForTimeout(2000);assert.equal((await ask(11152,{floor_id:role.first+23})).res,1);await page.waitForTimeout(600);await editor();
      if(!cold){
        for(const [label,bad] of [['null',null],['object',{}],['string-id',[{type:46,pos_list:[{pos:1,id:'1'}]}]],['duplicate-hero',[teams[0],{type:47,pos_list:[{pos:1,id:1}]}]]]){
          const original=raw(role),corrupt=JSON.stringify({...JSON.parse(original),teams:bad});write(role,corrupt);const before=state(role),start=report.packets.length;
          await page.evaluate(()=>SymbolCtrl.gInst().cs11157());await page.waitForTimeout(700);assert.ok(!report.packets.slice(start).some(p=>p.cmd===11157));
          assert.deepEqual(await page.evaluate(()=>ComEmbattleCtrl.gInst().getSendList()),teams);
          const saveStart=report.packets.length;await mouse('comEmbattleUi','cp10');assert.equal((await wait(saveStart,11156)).res,0);await shot('warm-refused-'+label);
          assert.deepEqual(state(role),before);assert.equal(raw(role),corrupt);assert.ok(!report.packets.slice(start).some(p=>[11151,14002,17021].includes(p.cmd)));write(role,original);
        }
        const before=state(role),start=report.packets.length;await mouse('comEmbattleUi','cp10');assert.equal((await wait(start,11156)).res,1);assert.equal((await wait(start,11151)).is_all_win,0);
        await page.waitForFunction(()=>ViewMgr.gInst().getViewByName(ViewConst.symbolRwUi)?.visible&&!EntityMgr.gInst().getIsFighting(),null,{timeout:180000});await shot('warm-repaired-save-real-defeat');
        const after=state(role);assert.deepEqual(after.mingzhao.teams,teams);assert.equal(after.mingzhao.fightTimes,before.mingzhao.fightTimes);assert.deepEqual(after.wallet,before.wallet);assert.deepEqual(after.formation,before.formation);
        report.checks.push('Original formation query refuses four corrupt SQL shapes; native save mouse refuses without replacing editor, challenge, debit or overwrite; repaired native save persists both teams and genuine defeat grants nothing');
      }else{
        const before=state(role);assert.deepEqual(before.mingzhao.teams,teams);assert.deepEqual(before.mingzhao.metadata,{keep:7});assert.equal(before.wallet.res['-3'],600);await shot('cold-original-saved-two-teams');assert.deepEqual(state(role),before);
        report.checks.push('Same persisted role cold restart renders saved two-team formation, retains600 gold and metadata without modifying saved evidence');
      }
    }
    if(!cold){for(const role of fixture.roles.filter(r=>r.broken)){role.badRaw=JSON.stringify({...JSON.parse(raw(role)),teams:null});write(role,role.badRaw);}await fs.writeFile(fixtureFile,JSON.stringify(fixture,null,2));}
    report.nativeErrors.push(...await page.evaluate(()=>globalThis.__teamErrors??[]));const failures=[];
    for(const f of report.failedRequests){if(f.error==='net::ERR_ABORTED'&&/\.(m4a|mp3|ogg)$/i.test(new URL(f.url).pathname)){const r=await fetch(f.url);assert.equal(r.status,200);assert.match(r.headers.get('content-type')??'',/^audio\//);const bytes=(await r.arrayBuffer()).byteLength;assert.ok(bytes>0);(report.verifiedAudioCancellations??=[]).push({...f,bytes});}else failures.push(f);}report.failedRequests=failures;
    assert.deepEqual(report.errors,[]);assert.deepEqual(report.nativeErrors,[]);assert.deepEqual(report.failedRequests,[]);report.passed=true;
  }catch(e){report.fatal=e.stack||String(e);if(page)await page.screenshot({path:path.join(output,'failure.png')});throw e;}finally{await fs.writeFile(path.join(output,'report.json'),JSON.stringify(report,(_key,value)=>typeof value==='bigint'?value.toString():value,2));await browser.close();}
  console.log(JSON.stringify({passed:true,cold,output,checks:report.checks},null,2));
}
main().catch(e=>{console.error(e);process.exitCode=1;});
