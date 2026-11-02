'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path');
const {chromium,settings}=require('./browserRuntime.cjs');
async function main(){
  const rt=settings();assert.ok(rt.dbFile.replaceAll('\\','/').includes('/runtime-verification/siege-task-sources/'));
  const {Db}=await import('../src/db/db.ts'),{Repo}=await import('../src/db/repo.ts'),{Player}=await import('../src/game/player.ts');
  const {GameData}=await import('../src/data/configLoader.ts'),{createHero}=await import('../src/game/modules/hero.ts');
  const {getSiegeSave}=await import('../src/game/services/siegeState.ts'),{ByteReader,decode}=await import('../src/net/codec.ts');
  const data=new GameData(path.join(__dirname,'../data/config')),stamp=Date.now(),cold=process.argv.includes('--cold');
  const output=path.join(rt.outputRoot,'task-browser-'+stamp),fixtureFile=path.join(rt.outputRoot,'task-fixture.json');await fs.mkdir(output,{recursive:true});
  const dbCall=fn=>{const db=new Db(rt.dbFile);try{return fn(new Repo(db),db);}finally{db.close();}};
  const fixture=cold?JSON.parse(await fs.readFile(fixtureFile,'utf8')):dbCall(repo=>{
    const account='siege_task_'+stamp,a=repo.findOrCreateAccount({account,zoneId:1});
    const p=new Player(repo,repo.createRole({accountId:a.id,zoneId:1,name:'霸业任务实测',lev:160,career:0,sex:1,realm:1,gold:0}));
    p.set('wallet',{res:{'-3':6000,'-89':100000},metadata:{keep:'task-source'}});p.set('bag',{items:[],next_id:1000});
    p.set('hero',{heroes:[createHero(105010,1,160,10)],next_id:2,max_num:100,buy_count:0});p.set('formation',{pos:{1:1}});
    const s=getSiegeSave(p,Math.floor(stamp/1000));s.order.lev=4;s.order.metadata={keep:'task-source'};p.markDirty('siege');
    const tiers=data.records('welfare_data','4');p.set('olGift',{loginTime:Math.floor(stamp/1000),lastTick:Math.floor(stamp/1000),onlineTime:tiers.reduce((n,r)=>n+r.ol_time,0),claimed:tiers.map(r=>r.id),version:2});
    assert.equal(p.flush(true),true);return{account,rid:p.rid};
  });
  const state=()=>dbCall(repo=>Object.fromEntries(['siege','wallet','bag','shop'].map(k=>[k,repo.loadModule(fixture.rid,k,null)])));
  const report={passed:false,cold,checks:[],errors:[],resources:[],packets:[]},recv=JSON.parse(await fs.readFile(path.join(__dirname,'../data/protocol/recv.json'),'utf8'));
  const browser=await chromium.launch({headless:true}),page=await browser.newPage({viewport:{width:900,height:1100}});
  page.on('pageerror',e=>report.errors.push(e.stack||e.message));page.on('requestfailed',r=>report.resources.push(r.url()));page.on('response',r=>{if(r.status()>=400)report.resources.push(r.url());});
  page.on('websocket',ws=>{assert.equal(new URL(ws.url()).port,process.env.WS_PORT);ws.on('framereceived',f=>{if(typeof f.payload==='string')return;const b=Buffer.from(f.payload),cmd=b.readUInt16LE(4);if([10110,12100,12101,31881,31882,31883,31889,31890,31891,31892,31901,31911,31914,19412].includes(cmd))report.packets.push({cmd,data:decode(recv[cmd],new ByteReader(b.subarray(6)))});});});
  const wait=async(start,cmd)=>{for(let i=0;i<400;i++){const p=report.packets.slice(start).find(v=>v.cmd===cmd);if(p)return p.data;await page.waitForTimeout(50);}throw Error('Missing '+cmd);};
  const send=async(cmd,args={})=>{const start=report.packets.length;await page.evaluate(([cmd,args])=>NetMgr.gInst().sendMsg(cmd,args),[cmd,args]);return wait(start,cmd);};
  const close=async()=>{for(let i=0;i<4;i++){await page.waitForTimeout(150);await page.evaluate(()=>{const v=ViewMgr.gInst().getViewByName(ViewConst.backpackGetAwardTipsUi);if(v?.visible)v.closeGetAwardUi();});}await page.evaluate(()=>ViewMgr.gInst().closeExceptPointView({[ViewConst.mainUpUi]:true}));};
  const install=()=>page.evaluate(()=>{
    globalThis.__find=(root,predicate)=>{if(!root)return;const seen=new Set(),visit=v=>{if(!v||seen.has(v))return;seen.add(v);if(predicate(v))return v;for(let i=0;i<(v.numChildren||0);i++){const hit=visit(v.getChildAt(i));if(hit)return hit;}};return visit(root);};
    globalThis.__task=()=>__find(ViewMgr.gInst().getViewByName(ViewConst.siegeZlSysUi),v=>v instanceof SiegeSLUi);
    globalThis.__reward=()=>__find(ViewMgr.gInst().getViewByName(ViewConst.siegeZlSysUi),v=>v instanceof SiegeZlUi);
    globalThis.__shop=()=>__find(ViewMgr.gInst().getViewByName(ViewConst.shopKfUi),v=>v instanceof ShopListItem&&v.info?.id===1601001);
  });
  const click=async(selector,arg)=>{const point=await page.evaluate(([selector,arg])=>{let b;if(selector==='shop')b=__shop().priceGroup1;else if(selector==='confirm')b=ViewMgr.gInst().getViewByName(ViewConst.shopBatchBuyUi).okBtn;else if(selector==='reward')b=__reward().cp13.getElementAt(0).getBtn;else b=__find(__task(),v=>v instanceof SiegeSLRd&&v.data?.task_id===arg).lqBtn;const r=b.getTransformedBounds(b.stage),c=document.querySelector('canvas').getBoundingClientRect();return{x:c.left+(r.x+r.width/2)*c.width/b.stage.stageWidth,y:c.top+(r.y+r.height/2)*c.height/b.stage.stageHeight};},[selector,arg]);await page.mouse.click(point.x,point.y);};
  const tasks=async(tab)=>{await close();await page.evaluate(()=>SiegeCtrl.gInst().opSiegeZlSysUi());await page.waitForFunction(()=>ViewMgr.gInst().getViewByName(ViewConst.siegeZlSysUi)?.m_pageGroup?.length>0);await page.evaluate(()=>ViewMgr.gInst().getViewByName(ViewConst.siegeZlSysUi).selectTab(1));await page.waitForFunction(()=>__task()?.cp4?.dataProvider?.length>0);await page.evaluate(tab=>__task().clickTab(tab),tab);await page.waitForTimeout(1200);};
  const claim=async(tab,id,cmd)=>{
    await tasks(tab);await page.evaluate(id=>{const v=__task(),list=v.cp4,rows=list.dataProvider.source,index=rows.findIndex(x=>x.task_id===id);if(index<0)throw Error('Task missing '+id);list.scrollV=index*135;},id);await page.waitForTimeout(600);
    await page.waitForFunction(id=>!!__find(__task(),v=>v instanceof SiegeSLRd&&v.data?.task_id===id)?.lqBtn?.visible,id);
    await page.screenshot({path:path.join(output,'native-task-'+id+'.png')});const start=report.packets.length;await click('task',id);const reply=await wait(start,cmd);assert.equal(reply.id,id);assert.equal(reply.res,1,JSON.stringify(report.packets.slice(start)));await page.waitForTimeout(450);
  };
  let clockChanged=false;
  try{
    await page.goto(rt.origin+'/index.html');await page.waitForFunction(()=>globalThis.LoginCtrl?.gLoginCtrl?.m_sltPoy);await page.evaluate(account=>LoginCtrl.gInst().startLogin(account),fixture.account);
    await page.waitForFunction(()=>!!LoginCtrl.gInst().m_curSelectServerData);await page.evaluate(()=>LoginCtrl.gInst().connectServer());await page.waitForFunction(()=>!!RoleCtrl.gInst().getRoleInfo()&&HangupCtrl.gInst().m_curStageId>0,null,{timeout:120000});await close();await install();
    clockChanged=true;assert.match((await send(10110,{cmd:'设服务器时间 '+Date.parse('2026-11-03T12:00:00+08:00')/1000})).msg,/已设/);
    const base=await send(31901,{type:0});await send(31881);await send(31882);
    if(cold){
      const current=state();for(const k of ['wallet','bag','shop'])assert.deepEqual(current[k],fixture.state[k]);assert.deepEqual(current.siege.order,fixture.state.siege.order);
      for(const [cmd,id] of [[31890,2],[31890,4],[31891,1001],[31891,1004],[31892,1304]])assert.equal((await send(cmd,{id})).res,0);
      const before=state();assert.equal((await send(12101,{type:1601,id:1601001,num:1,use_type:0})).total_buy_count,3);assert.deepEqual(state(),before);
      await tasks(1);await page.waitForTimeout(3000);await page.screenshot({path:path.join(output,'actual-restart-tasks.png')});report.checks.push('Actual same-database restart preserves exact merit debit/gain, formation progress, five claimed tasks and weekly shop quota; all repeats reject');
    }else{
      const formation=pos=>({list:[{type:41,city_id:0,pos_list:pos?[{pos,id:1}]:[]}]});
      for(let i=0;i<20;i++)assert.equal((await send(31911,formation(0))).res,1);assert.equal((await send(31892,{id:1301})).res,0);
      for(let pos=1;pos<=5;pos++){assert.equal((await send(31911,formation(pos))).res,1);assert.equal((await send(31911,formation(pos))).res,1);}
      for(let i=0;i<3;i++)assert.equal((await send(31914,{type:41,city_id:base.my_realm})).res,1);
      assert.equal(state().siege.order.week.embattle,5);assert.equal(state().siege.order.week.combat_week??0,0);
      report.checks.push('Original formation/dispatch protocol counts five real edits once, ignores20 empty saves, retries and same-city dispatch');
      assert.equal((await send(19412,{id:540101})).res,1);
      await close();await page.evaluate(()=>SiegeCtrl.gInst().opSiegeZlSysUi());await page.waitForFunction(()=>__reward()?.cp13?.numElements>0);await page.waitForTimeout(1200);const rewardStart=report.packets.length;await click('reward');assert.equal((await wait(rewardStart,31889)).res,1);
      for(const lev of [2,3,4])assert.equal((await send(31889,{lev})).res,1);
      assert.equal(state().wallet.res['-89'],100600);assert.equal(state().siege.order.daily.gain_military_exploit,600);
      await claim(0,2,31890);await claim(0,4,31890);await claim(1,1001,31891);
      report.checks.push('Real native mouse reward and daily/formation task claims use correct commands, exact600 earned merit and persistent experience');
      await close();await send(12100,{type:1601});await page.evaluate(()=>ShopCtrl.gInst().openShopKfUi(ShopConst.kfTabType.siege));await page.waitForFunction(()=>!!__shop()?.priceGroup1?.visible);await page.waitForTimeout(1200);
      for(let i=0;i<3;i++){
        await click('shop');await page.waitForFunction(()=>ViewMgr.gInst().getViewByName(ViewConst.shopBatchBuyUi)?.shopData?.id===1601001);await page.waitForTimeout(600);
        if(i===0)await page.screenshot({path:path.join(output,'native-merit-shop.png')});const start=report.packets.length;await click('confirm');assert.equal((await wait(start,12101)).total_buy_count,i+1);
        for(let j=0;j<4;j++){await page.waitForTimeout(180);await page.evaluate(()=>{const v=ViewMgr.gInst().getViewByName(ViewConst.backpackGetAwardTipsUi);if(v?.visible)v.closeGetAwardUi();});}
      }
      assert.equal(state().wallet.res['-89'],85600);assert.equal(state().bag.items.find(x=>x.base_id===8001002).num,30);assert.equal(state().siege.order.week.loss_military_exploit,15000);
      await claim(1,1004,31891);await claim(2,1304,31892);report.checks.push('Real native shop mouse buys3 exact SKU grants30 items for15000 merit; native five-day and season spend tasks claim correct experience');
      const s=state();assert.deepEqual(s.siege.order.claimed_daily.sort(),[2,4]);assert.deepEqual(s.siege.order.claimed_week.sort(),[1001,1004]);assert.deepEqual(s.siege.order.claimed_month,[1304]);
      assert.equal(s.siege.order.lev,6);assert.equal(s.siege.order.exp,350);assert.deepEqual(s.wallet.metadata,{keep:'task-source'});
      fixture.state=s;await fs.writeFile(fixtureFile,JSON.stringify(fixture));await tasks(2);await page.waitForTimeout(3000);await page.screenshot({path:path.join(output,'native-season-claimed.png')});
    }
    assert.deepEqual(report.errors,[]);assert.deepEqual(report.resources,[]);report.passed=true;
  }catch(error){report.error=error.stack||String(error);process.exitCode=1;await page.screenshot({path:path.join(output,'failure.png')}).catch(()=>{});}
  finally{
    if(clockChanged)try{assert.match((await send(10110,{cmd:'恢复服务器时间'})).msg,/恢复/);report.clockRestored=true;}catch(error){report.clockError=String(error);report.passed=false;process.exitCode=1;}
    await fs.writeFile(path.join(output,'report.json'),JSON.stringify(report,(_k,v)=>typeof v==='bigint'?String(v):v,2));await browser.close();
  }
  console.log(JSON.stringify({output,passed:report.passed,checks:report.checks,error:report.error,clockError:report.clockError}));
}
main().catch(error=>{console.error(error);process.exitCode=1;});
