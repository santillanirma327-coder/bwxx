'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path');
const {chromium,settings}=require('./browserRuntime.cjs');
async function main(){
  const rt=settings();assert.ok(rt.dbFile.replaceAll('\\','/').includes('/runtime-verification/maze-order/'));
  const {Db}=await import('../src/db/db.ts'),{Repo}=await import('../src/db/repo.ts'),{Player}=await import('../src/game/player.ts');
  const {GameData}=await import('../src/data/configLoader.ts'),{createHero}=await import('../src/game/modules/hero.ts');
  const {RES_ATTR}=await import('../src/game/services/attrs.ts'),{ByteReader,decode}=await import('../src/net/codec.ts');
  const data=new GameData(path.join(__dirname,'../data/config')),stamp=Date.now(),cold=process.argv.includes('--cold'),output=path.join(rt.outputRoot,'maze-order-browser-'+stamp),fixtureFile=path.join(rt.outputRoot,'fixture.json');await fs.mkdir(output,{recursive:true});
  const dbCall=fn=>{const db=new Db(rt.dbFile);try{return fn(new Repo(db),db);}finally{db.close();}};
  let fixture;
  if(cold)fixture=JSON.parse(await fs.readFile(fixtureFile,'utf8'));
  else fixture={profiles:dbCall(repo=>[1,2,3].map(term=>{
    const account='maze_order_'+term+'_'+stamp,a=repo.findOrCreateAccount({account,zoneId:1}),p=new Player(repo,repo.createRole({accountId:a.id,zoneId:1,name:'秘境凭证'+term,lev:75,career:0,sex:1,realm:1,gold:0}));
    p.set('wallet',{res:{[RES_ATTR.gold]:1980},metadata:{keep:'maze-order'}});p.set('bag',{items:[],next_id:1000});p.set('hero',{heroes:[createHero(105010,1,75,5)],next_id:2,max_num:100,buy_count:0});p.set('formation',{pos:{1:1}});
    if(term>1)p.set('maze',{reset_time:0,zl:{term_id:term,end_time:Math.floor(stamp/1000)+45*86400,exp:0,awards:[],is_adv:0,adv_awards:[]}});
    const tiers=data.records('welfare_data','4');p.set('olGift',{loginTime:Math.floor(stamp/1000),lastTick:Math.floor(stamp/1000),onlineTime:tiers.reduce((n,r)=>n+r.ol_time,0),claimed:tiers.map(r=>r.id),version:2});assert.equal(p.flush(true),true);return{account,rid:p.rid,term};
  }))};
  let active=fixture.profiles[0];const state=()=>dbCall(repo=>Object.fromEntries(['maze','wallet','bag','recharge','welfare'].map(k=>[k,repo.loadModule(active.rid,k,null)])));
  const credit=s=>({money:s.wallet.res[RES_ATTR.money]??0,daily:s.wallet.res[RES_ATTR.every_day_charge]??0,recharge:s.recharge,days:s.welfare.chargeDays,cards:s.welfare.cards});
  const report={passed:false,cold,checks:[],errors:[],resources:[],packets:[]},recv=JSON.parse(await fs.readFile(path.join(__dirname,'../data/protocol/recv.json'),'utf8'));
  const browser=await chromium.launch({headless:true}),page=await browser.newPage({viewport:{width:900,height:1000}});
  page.on('pageerror',e=>report.errors.push(e.stack||e.message));page.on('requestfailed',r=>report.resources.push(r.url()));page.on('response',r=>{if(r.status()>=400)report.resources.push(r.url());});
  page.on('websocket',ws=>{assert.equal(new URL(ws.url()).port,process.env.WS_PORT);ws.on('framereceived',f=>{if(typeof f.payload==='string')return;const b=Buffer.from(f.payload),cmd=b.readUInt16LE(4);if([12302,20230,20231,20232,17021].includes(cmd))report.packets.push({cmd,data:decode(recv[cmd],new ByteReader(b.subarray(6)))});});});
  const wait=async(start,cmd)=>{for(let i=0;i<400;i++){const p=report.packets.slice(start).find(v=>v.cmd===cmd);if(p)return p.data;await page.waitForTimeout(50);}throw Error('Missing '+cmd);};
  const send=async(cmd,args)=>{const start=report.packets.length;await page.evaluate(([cmd,args])=>NetMgr.gInst().sendMsg(cmd,args),[cmd,args]);return wait(start,cmd);};
  const close=async()=>{for(let i=0;i<4;i++){await page.waitForTimeout(150);await page.evaluate(()=>{const v=ViewMgr.gInst().getViewByName(ViewConst.backpackGetAwardTipsUi);if(v?.visible)v.closeGetAwardUi();});}await page.evaluate(()=>ViewMgr.gInst().closeExceptPointView({[ViewConst.mainUpUi]:true}));};
  const click=async(target)=>{const point=await page.evaluate(target=>{const v=ViewMgr.gInst().getViewByName(target==='buy'?ViewConst.mazeZlAdvUi:ViewConst.mazeZlUi),b=target==='buy'?v.cp9:target==='activate'?v.cp2:v.cp4.getElementAt(0).cp4,r=b.getTransformedBounds(b.stage),c=document.querySelector('canvas').getBoundingClientRect();return{x:c.left+(r.x+r.width/2)*c.width/b.stage.stageWidth,y:c.top+(r.y+r.height/2)*c.height/b.stage.stageHeight};},target);await page.mouse.click(point.x,point.y);};
  const open=async()=>{await close();await page.evaluate(()=>MzCtrl.gInst().opZlUi());await page.waitForFunction(()=>ViewMgr.gInst().getViewByName(ViewConst.mazeZlUi)?.visible&&ViewMgr.gInst().getViewByName(ViewConst.mazeZlUi)?.cp4?.numElements>0);await page.waitForTimeout(400);};
  try{
    for(const profile of fixture.profiles){
      active=profile;await page.goto(rt.origin+'/index.html');await page.waitForFunction(()=>globalThis.LoginCtrl?.gLoginCtrl?.m_sltPoy);await page.evaluate(account=>LoginCtrl.gInst().startLogin(account),profile.account);await page.waitForFunction(()=>!!LoginCtrl.gInst().m_curSelectServerData);await page.evaluate(()=>LoginCtrl.gInst().connectServer());await page.waitForFunction(()=>!!RoleCtrl.gInst().getRoleInfo()&&HangupCtrl.gInst().m_curStageId>0,null,{timeout:120000});await close();
      const info=await send(20230,{});assert.equal(info.id,profile.term);assert.equal(info.status,1);
      if(cold){const current=state();assert.deepEqual(current.maze.zl,profile.state.maze.zl);assert.deepEqual(current.wallet,profile.state.wallet);assert.deepEqual(current.bag,profile.state.bag);assert.deepEqual(credit(current),credit(profile.state));assert.equal((await send(12302,{type:0,reward_id:1304})).res,0);assert.equal((await send(20232,{exp:0})).res,0);continue;}
      await open();await click('activate');await page.waitForFunction(()=>ViewMgr.gInst().getViewByName(ViewConst.mazeZlAdvUi)?.visible&&ViewMgr.gInst().getViewByName(ViewConst.mazeZlAdvUi)?.cp9?.labelDisplay?.text==='1980元宝');await page.waitForTimeout(400);
      assert.equal(await page.evaluate(()=>MzCtrl.gInst().advUiDt.desc),'解锁秘境战令进阶奖励，立即获得1980元宝和限定气泡；达到对应经验后领取本期进阶奖励。');
      await page.waitForTimeout(1200);
      if(profile.term===1)await page.screenshot({path:path.join(output,'native-maze-activation.png')});
      const before=state(),start=report.packets.length;await click('buy');assert.equal((await wait(start,12302)).res,1);assert.deepEqual((await wait(start,17021)).list.sort((a,b)=>a.base_id-b.base_id),[{base_id:2,num:1980},{base_id:20000013,num:1}]);
      const bought=state();assert.equal(bought.wallet.res[RES_ATTR.gold],1980);assert.equal(bought.maze.zl.is_adv,1);assert.equal(bought.maze.zl.end_time,before.maze.zl.end_time);assert.deepEqual(credit(bought),credit(before));
      await open();if(profile.term===1)await page.screenshot({path:path.join(output,'native-maze-advanced.png')});const claimStart=report.packets.length;await click('claim');assert.equal((await wait(claimStart,20232)).res,1);const popup=await wait(claimStart,17021),row=data.records('maze_order_data','order_award').find(r=>r.term_id===profile.term&&r.value===0),merged=new Map();for(const d of [...Object.values(row.award),...Object.values(row.award2)])merged.set(d.base_id,(merged.get(d.base_id)||0)+d.num);
      assert.deepEqual(popup.list.sort((a,b)=>a.base_id-b.base_id),[...merged].map(([base_id,num])=>({base_id,num})).sort((a,b)=>a.base_id-b.base_id));assert.deepEqual(state().maze.zl.awards,[0]);assert.deepEqual(state().maze.zl.adv_awards,[0]);assert.deepEqual(credit(state()),credit(before));
      const after=state();assert.equal((await send(12302,{type:0,reward_id:1304})).res,0);assert.equal((await send(20232,{exp:0})).res,0);assert.deepEqual(state().maze.zl,after.maze.zl);assert.deepEqual(state().wallet,after.wallet);profile.state=state();
    }
    report.checks.push(cold?'Actual same-database server restart preserves all3 terms, original deadlines, gold, bubble and both claimed lanes':'Real native activation and reward mouse clicks purchase1304 in all3 terms for1980 gold and deliver original single rebate and bubble');
    report.checks.push(cold?'Cold duplicate purchase and reward requests reject for each term without a second debit or reward':'Native price shows1980元宝 and both free/advanced rewards match exact term configuration with unchanged recharge counters');
    if(!cold)await fs.writeFile(fixtureFile,JSON.stringify(fixture));await open();await page.waitForTimeout(1200);await page.screenshot({path:path.join(output,cold?'actual-maze-order-restart.png':'maze-order-claimed.png')});assert.deepEqual(report.errors,[]);assert.deepEqual(report.resources,[]);report.passed=true;
  }catch(error){report.error=error.stack||String(error);process.exitCode=1;await page.screenshot({path:path.join(output,'failure.png')}).catch(()=>{});}
  finally{await fs.writeFile(path.join(output,'report.json'),JSON.stringify(report,(_k,v)=>typeof v==='bigint'?String(v):v,2));await browser.close();}
  console.log(JSON.stringify({output,passed:report.passed,checks:report.checks,error:report.error}));
}
main().catch(error=>{console.error(error);process.exitCode=1;});
