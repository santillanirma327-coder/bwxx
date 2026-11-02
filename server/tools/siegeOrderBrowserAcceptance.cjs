'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path');
const {chromium,settings}=require('./browserRuntime.cjs');
async function main(){
  const rt=settings();assert.ok(rt.dbFile.replaceAll('\\','/').includes('/runtime-verification/siege-order/'));
  const {Db}=await import('../src/db/db.ts'),{Repo}=await import('../src/db/repo.ts'),{Player}=await import('../src/game/player.ts');
  const {GameData}=await import('../src/data/configLoader.ts'),{createHero}=await import('../src/game/modules/hero.ts');
  const {getSiegeSave}=await import('../src/game/services/siegeState.ts'),{RES_ATTR}=await import('../src/game/services/attrs.ts');
  const {ByteReader,decode}=await import('../src/net/codec.ts');
  const data=new GameData(path.join(__dirname,'../data/config')),stamp=Date.now(),cold=process.argv.includes('--cold');
  const output=path.join(rt.outputRoot,'siege-order-browser-'+stamp),fixtureFile=path.join(rt.outputRoot,'fixture.json');await fs.mkdir(output,{recursive:true});
  const dbCall=fn=>{const db=new Db(rt.dbFile);try{return fn(new Repo(db),db);}finally{db.close();}};
  let fixture;
  if(cold)fixture=JSON.parse(await fs.readFile(fixtureFile,'utf8'));
  else fixture={profiles:dbCall(repo=>['free','advanced','low'].map(kind=>{
    const account='siege_order_'+kind+'_'+stamp,lev=kind==='low'?79:80,a=repo.findOrCreateAccount({account,zoneId:1});
    const p=new Player(repo,repo.createRole({accountId:a.id,zoneId:1,name:'霸业核验'+kind,lev,career:0,sex:1,realm:1,gold:0}));
    p.set('wallet',{res:{[RES_ATTR.gold]:6000},metadata:{keep:'siege-order'}});p.set('bag',{items:[],next_id:1000});
    p.set('hero',{heroes:[createHero(105010,1,lev,5)],next_id:2,max_num:100,buy_count:0});p.set('formation',{pos:{1:1}});
    const s=getSiegeSave(p,Math.floor(stamp/1000));s.order.is_adv=kind==='advanced'?1:0;s.order.metadata={keep:kind};p.markDirty('siege');
    const tiers=data.records('welfare_data','4');p.set('olGift',{loginTime:Math.floor(stamp/1000),lastTick:Math.floor(stamp/1000),onlineTime:tiers.reduce((n,r)=>n+r.ol_time,0),claimed:tiers.map(r=>r.id),version:2});
    assert.equal(p.flush(true),true);return{kind,account,rid:p.rid};
  }))};
  let active=fixture.profiles[0];
  const state=()=>dbCall(repo=>Object.fromEntries(['siege','wallet','bag','recharge','welfare'].map(k=>[k,repo.loadModule(active.rid,k,null)])));
  const report={passed:false,cold,checks:[],errors:[],resources:[],packets:[]},recv=JSON.parse(await fs.readFile(path.join(__dirname,'../data/protocol/recv.json'),'utf8'));
  const browser=await chromium.launch({headless:true}),page=await browser.newPage({viewport:{width:900,height:1100}});
  page.on('pageerror',e=>report.errors.push(e.stack||e.message));page.on('requestfailed',r=>report.resources.push(r.url()));page.on('response',r=>{if(r.status()>=400)report.resources.push(r.url());});
  page.on('websocket',ws=>{assert.equal(new URL(ws.url()).port,process.env.WS_PORT);ws.on('framereceived',f=>{if(typeof f.payload==='string')return;const b=Buffer.from(f.payload),cmd=b.readUInt16LE(4);if([12302,31881,31882,31883,31886,31889,17021,31901].includes(cmd))report.packets.push({cmd,data:decode(recv[cmd],new ByteReader(b.subarray(6)))});});});
  const wait=async(start,cmd)=>{for(let i=0;i<400;i++){const p=report.packets.slice(start).find(v=>v.cmd===cmd);if(p)return p.data;await page.waitForTimeout(50);}throw Error('Missing '+cmd);};
  const send=async(cmd,args)=>{const start=report.packets.length;await page.evaluate(([cmd,args])=>NetMgr.gInst().sendMsg(cmd,args),[cmd,args]);return wait(start,cmd);};
  const close=async()=>{for(let i=0;i<4;i++){await page.waitForTimeout(150);await page.evaluate(()=>{const v=ViewMgr.gInst().getViewByName(ViewConst.backpackGetAwardTipsUi);if(v?.visible)v.closeGetAwardUi();});}await page.evaluate(()=>ViewMgr.gInst().closeExceptPointView({[ViewConst.mainUpUi]:true}));};
  const install=()=>page.evaluate(()=>{globalThis.__siegePage=()=>{const visit=v=>{if(v instanceof SiegeZlUi)return v;for(let i=0;i<(v?.numChildren||0);i++){const hit=visit(v.getChildAt(i));if(hit)return hit;}};return visit(ViewMgr.gInst().getViewByName(ViewConst.siegeZlSysUi));};});
  const click=async(target)=>{const point=await page.evaluate(target=>{const v=__siegePage(),b=target==='buy'?v.cp6:target==='confirm'?ViewMgr.gInst().getViewByName(ViewConst.sZLBuyLvUi).okBtn:v.cp13.getElementAt(0).getBtn,r=b.getTransformedBounds(b.stage),c=document.querySelector('canvas').getBoundingClientRect();return{x:c.left+(r.x+r.width/2)*c.width/b.stage.stageWidth,y:c.top+(r.y+r.height/2)*c.height/b.stage.stageHeight};},target);await page.mouse.click(point.x,point.y);};
  const open=async()=>{await close();await page.evaluate(()=>SiegeCtrl.gInst().opSiegeZlSysUi());await page.waitForFunction(()=>__siegePage()?.cp13?.numElements>0);await page.waitForTimeout(1200);};
  try{
    for(const profile of fixture.profiles){
      active=profile;await page.goto(rt.origin+'/index.html');await page.waitForFunction(()=>globalThis.LoginCtrl?.gLoginCtrl?.m_sltPoy);
      await page.evaluate(account=>LoginCtrl.gInst().startLogin(account),profile.account);await page.waitForFunction(()=>!!LoginCtrl.gInst().m_curSelectServerData);await page.evaluate(()=>LoginCtrl.gInst().connectServer());
      await page.waitForFunction(()=>!!RoleCtrl.gInst().getRoleInfo()&&HangupCtrl.gInst().m_curStageId>0,null,{timeout:120000});await close();await install();
      await send(31901,{type:0});const before=state(),info=await send(31881,{});await send(31882,{});assert.deepEqual(state(),before,'pass queries do not write after native main initialization');
      assert.equal(info.status,profile.kind==='low'?0:1);
      if(profile.kind==='low'){assert.equal((await send(31886,{num:1})).res,0);assert.deepEqual(state(),before);report.checks.push('Level79 cannot buy pass levels through original protocol');continue;}
      if(cold){assert.deepEqual(state().siege.order,profile.state.siege.order);assert.deepEqual(state().wallet,profile.state.wallet);assert.deepEqual(state().bag,profile.state.bag);assert.equal((await send(31889,{lev:1})).res,0);assert.equal((await send(12302,{type:0,reward_id:1305})).res,0);await open();await page.screenshot({path:path.join(output,'actual-restart-'+profile.kind+'.png')});continue;}
      await open();assert.equal(await page.evaluate(()=>__siegePage().cp5.text),'战令等级：1');await click('buy');
      await page.waitForFunction(()=>ViewMgr.gInst().getViewByName(ViewConst.sZLBuyLvUi)?.costLabel?.text==='600');await page.waitForTimeout(1200);
      await page.screenshot({path:path.join(output,'native-buy-'+profile.kind+'.png')});const start=report.packets.length;await click('confirm');assert.equal((await wait(start,31886)).res,1);
      assert.equal(state().wallet.res[RES_ATTR.gold],5400);assert.equal(state().siege.order.lev,2);
      await page.waitForFunction(()=>__siegePage()?.cp5?.text==='战令等级：2',null,{timeout:6000});
      await page.waitForTimeout(1200);const claimStart=report.packets.length;await click('claim');assert.equal((await wait(claimStart,31889)).res,1);
      const advanced=profile.kind==='advanced';await wait(claimStart,31883);
      const after=state();assert.deepEqual(after.siege.order.claimed_lev,[1]);assert.deepEqual(after.siege.order.claimed_adv,advanced?[1]:[]);assert.equal(after.wallet.res[RES_ATTR.gold],5400+(advanced?20:0));assert.equal(after.wallet.res[RES_ATTR.military_exploit],50);
      assert.deepEqual(after.siege.order.metadata,{keep:profile.kind});assert.deepEqual(after.wallet.metadata,{keep:'siege-order'});
      assert.equal((await send(31889,{lev:1})).res,0);assert.equal((await send(12302,{type:0,reward_id:1305})).res,0);assert.deepEqual(state(),after);
      profile.state=state();await open();await page.screenshot({path:path.join(output,'native-claimed-'+profile.kind+'.png')});
      report.checks.push('Real mouse600-gold buy updates native level, '+profile.kind+' reward mouse claim, exact wallet and duplicate protection');
      // Warm-cache corruption must remain intact even though the valid order was already queried.
      dbCall((_repo,db)=>db.run('UPDATE role_module SET data=? WHERE rid=? AND module=?','{broken',profile.rid,'siege'));
      assert.equal((await send(31881,{})).status,0);assert.equal((await send(31886,{num:1})).res,0);
      dbCall((_repo,db)=>{assert.equal(db.get('SELECT data FROM role_module WHERE rid=? AND module=?',profile.rid,'siege').data,'{broken');db.run('UPDATE role_module SET data=? WHERE rid=? AND module=?',JSON.stringify(profile.state.siege),profile.rid,'siege');});
      report.checks.push('Warm native session rejects corrupt durable siege without replacing it');
    }
    if(!cold)await fs.writeFile(fixtureFile,JSON.stringify(fixture));
    if(cold)report.checks.push('Actual same-database restart preserves paid levels, both earned claim lanes and exact wallets');
    assert.deepEqual(report.errors,[]);assert.deepEqual(report.resources,[]);report.passed=true;
  }catch(error){report.error=error.stack||String(error);process.exitCode=1;report.view=await page.evaluate(()=>{const v=globalThis.__siegePage?.(),c=SiegeCtrl.gInst();return{found:!!v,rows:c.gLvAwrdLs()?.length,level:c.gZLInfoDt(),list:v?.cp13?{numElements:v.cp13.numElements,numChildren:v.cp13.numChildren,length:v.cp13.dataProvider?.length,width:v.cp13.width,height:v.cp13.height,scroll:v.cp13.scrollV}:null};}).catch(()=>null);await page.screenshot({path:path.join(output,'failure.png')}).catch(()=>{});}
  finally{await fs.writeFile(path.join(output,'report.json'),JSON.stringify(report,(_k,v)=>typeof v==='bigint'?String(v):v,2));await browser.close();}
  console.log(JSON.stringify({output,passed:report.passed,checks:report.checks,error:report.error}));
}
main().catch(error=>{console.error(error);process.exitCode=1;});
