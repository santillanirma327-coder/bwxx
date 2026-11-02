'use strict';
const assert = require('node:assert/strict'), fs = require('node:fs/promises'), path = require('node:path');
const {chromium, settings} = require('./browserRuntime.cjs');
async function main() {
  const rt = settings(); assert.ok(rt.dbFile.replaceAll('\\','/').includes('/runtime-verification/limited-gifts/'));
  const {Db} = await import('../src/db/db.ts'), {Repo} = await import('../src/db/repo.ts'), {Player} = await import('../src/game/player.ts');
  const {GameData} = await import('../src/data/configLoader.ts'), {createHero} = await import('../src/game/modules/hero.ts');
  const {RES_ATTR} = await import('../src/game/services/attrs.ts'), {ByteReader, decode} = await import('../src/net/codec.ts');
  const data = new GameData(path.join(__dirname,'../data/config')), stamp = Date.now(), cold = process.argv.includes('--cold');
  const output = path.join(rt.outputRoot,'limited-gifts-browser-'+stamp), fixtureFile = path.join(rt.outputRoot,'fixture.json'); await fs.mkdir(output,{recursive:true});
  const dbCall = action => {const db = new Db(rt.dbFile); try{return action(new Repo(db),db);}finally{db.close();}};
  const fixture = cold ? JSON.parse(await fs.readFile(fixtureFile,'utf8')) : dbCall(repo => {
    const account = 'limited_gifts_'+stamp, a = repo.findOrCreateAccount({account,zoneId:1});
    const p = new Player(repo,repo.createRole({accountId:a.id,zoneId:1,name:'元宝购买验收',lev:220,career:0,sex:1,realm:1,gold:0}));
    p.set('wallet',{res:{[RES_ATTR.gold]:100000},metadata:{keep:'limited-gifts'}}); p.set('bag',{items:[],next_id:1000,metadata:{keep:'limited-gifts'}});
    p.set('hero',{heroes:[createHero(105010,1,100,10)],next_id:2,max_num:100,buy_count:0}); p.set('formation',{pos:{1:1}});
    const tiers=data.records('welfare_data','4'); p.set('olGift',{loginTime:Math.floor(stamp/1000),lastTick:Math.floor(stamp/1000),onlineTime:tiers.reduce((n,r)=>n+r.ol_time,0),claimed:tiers.map(r=>r.id),version:2});
    assert.equal(p.flush(true),true); return {account,rid:p.rid};
  });
  const state = () => dbCall(repo=>Object.fromEntries(['wallet','bag','recharge','welfare','jadeMine','mingzhao','limitedGifts'].map(k=>[k,repo.loadModule(fixture.rid,k,null)])));
  const credit = s => ({money:s.wallet.res[RES_ATTR.money]??0,daily:s.wallet.res[RES_ATTR.every_day_charge]??0,
    total:s.recharge.total_yuan,six:s.recharge.six_time,hundred:s.recharge.hundred_time,days:s.welfare.chargeDays});
  const report={passed:false,cold,checks:[],errors:[],resources:[],packets:[]};
  const recv=JSON.parse(await fs.readFile(path.join(__dirname,'../data/protocol/recv.json'),'utf8'));
  const browser=await chromium.launch({headless:true}), page=await browser.newPage({viewport:{width:900,height:1000}});
  page.on('pageerror',e=>report.errors.push(e.stack||e.message)); page.on('requestfailed',r=>report.resources.push(r.url()));
  page.on('response',r=>{if(r.status()>=400)report.resources.push(r.url());});
  page.on('websocket',ws=>{assert.equal(new URL(ws.url()).port,process.env.WS_PORT); ws.on('framereceived',f=>{
    if(typeof f.payload==='string')return; const b=Buffer.from(f.payload),cmd=b.readUInt16LE(4);
    if([12302,12305,12307,17021,10110,31002].includes(cmd))report.packets.push({cmd,data:decode(recv[cmd],new ByteReader(b.subarray(6)))});
  });});
  const wait=async(start,cmd)=>{for(let i=0;i<400;i++){const p=report.packets.slice(start).find(p=>p.cmd===cmd);if(p)return p.data;await page.waitForTimeout(50);}throw Error('Missing '+cmd);};
  const ask=async(id)=>{const start=report.packets.length;await page.evaluate(id=>NetMgr.gInst().sendMsg(12302,{type:0,reward_id:id}),id);return wait(start,12302);};
  const close=async()=>{
    for(let i=0;i<4;i++){await page.waitForTimeout(150);await page.evaluate(()=>{const v=ViewMgr.gInst().getViewByName(ViewConst.backpackGetAwardTipsUi);if(v?.visible)v.closeGetAwardUi();});}
    await page.evaluate(()=>ViewMgr.gInst().closeExceptPointView({[ViewConst.mainUpUi]:true}));
  };
  const nativeBuy=async(id,expectPopup=true)=>{await close();const start=report.packets.length;await page.evaluate(id=>RechargeCtrl.gInst().rechargeMoney(id),id);const reply=await wait(start,12302);if(reply.res===1&&expectPopup)await wait(start,17021);return reply;};
  try {
    await page.goto(rt.origin+'/index.html'); await page.waitForFunction(()=>globalThis.LoginCtrl?.gLoginCtrl?.m_sltPoy);
    await page.evaluate(account=>LoginCtrl.gInst().startLogin(account),fixture.account); await page.waitForFunction(()=>!!LoginCtrl.gInst().m_curSelectServerData);
    await page.evaluate(()=>LoginCtrl.gInst().connectServer()); await page.waitForFunction(()=>!!RoleCtrl.gInst().getRoleInfo()&&HangupCtrl.gInst().m_curStageId>0,null,{timeout:120000});
    await close(); await page.waitForTimeout(1500);
    const offers=data.records('charge_time_limit_gift_data','1');assert.equal(offers.length,17);
    const click=async(where,id)=>{const point=await page.evaluate(({where,id})=>{const b=where==='entry'?ViewMgr.gInst().getViewByName(ViewConst.rechargeHallUi).limitedGiftButton:LimitedGiftClient.buttons[id],r=b.getTransformedBounds(b.stage),c=document.querySelector('canvas').getBoundingClientRect();return{x:c.left+(r.x+r.width/2)*c.width/b.stage.stageWidth,y:c.top+(r.y+r.height/2)*c.height/b.stage.stageHeight};},{where,id});await page.mouse.click(point.x,point.y);};
    const open=async()=>{await close();await page.evaluate(()=>RechargeCtrl.gInst().showRechargeView(RechargeConst.tabType.charge));await page.waitForFunction(()=>!!ViewMgr.gInst().getViewByName(ViewConst.rechargeHallUi)?.limitedGiftButton?.visible);await page.waitForTimeout(500);report.entry=await page.evaluate(()=>{const v=ViewMgr.gInst().getViewByName(ViewConst.rechargeHallUi),b=v.limitedGiftButton;b.validateNow();const bounds=b.getTransformedBounds(b.stage),c=document.querySelector('canvas').getBoundingClientRect();return {bounds:{x:bounds.x,y:bounds.y,width:bounds.width,height:bounds.height},stage:{width:b.stage.stageWidth,height:b.stage.stageHeight},canvas:{x:c.left,y:c.top,width:c.width,height:c.height},label:b.label,labelDisplay:b.labelDisplay?.text,children:b.numChildren,x:b.x,y:b.y,parent:b.parent===v,panel:!!LimitedGiftClient.panel,rows:LimitedGiftClient.list.length};});await page.screenshot({path:path.join(output,'entry-before-click.png')});await click('entry');await page.waitForFunction(()=>!!LimitedGiftClient.panel?.parent&&Object.keys(LimitedGiftClient.buttons).length===17);await page.waitForTimeout(300);};
    const assertReward=(row,popup)=>assert.deepEqual([...popup.list].sort((a,b)=>a.base_id-b.base_id),Object.values(row.award).map(d=>({base_id:d.base_id,num:d.num})).sort((a,b)=>a.base_id-b.base_id));
    if(cold){assert.deepEqual(state(),fixture.state);report.checks.push('Actual same-database restart preserves all17 exact deadlines, one-time claims, rewards and unchanged cash credit');}
    const originalDeadlines=Object.fromEntries(Object.entries(state().limitedGifts.offers).map(([id,o])=>[id,o.expiresAt]));
    if(!cold){
      await open();assert.equal(await page.evaluate(()=>LimitedGiftClient.buttons[1001].label),'300元宝');assert.equal(await page.evaluate(()=>LimitedGiftClient.buttons[1111].label),'6480元宝');
      await page.screenshot({path:path.join(output,'limited-gold-offers.png')});await page.evaluate(()=>{const s=LimitedGiftClient.panel.limitedScroll;s.viewport.scrollV=LimitedGiftClient.buttons[1101].parent.y;});await page.waitForTimeout(300);await page.screenshot({path:path.join(output,'limited-level-rewards.png')});await page.evaluate(()=>LimitedGiftClient.panel.limitedScroll.viewport.scrollV=0);await page.waitForTimeout(300);
      const before=state(),start=report.packets.length;await click('offer',1001);assert.equal((await wait(start,12302)).res,1);assertReward(offers.find(r=>r.charge_id===1001),await wait(start,17021));assert.equal((await wait(start,12307)).left_num,0);assert.deepEqual(credit(state()),credit(before));
      report.checks.push('Native recharge-hall entry opens17 configured offers; real300-gold button click grants the exact five-star gift and consumes one claim');
      for(const row of offers.filter(r=>r.charge_id!==1001)){const before=state(),start=report.packets.length;assert.equal((await nativeBuy(row.charge_id)).res,1);assertReward(row,await wait(start,17021));const after=state();assert.deepEqual(credit(after),credit(before));const gold=Object.values(row.award).filter(d=>d.base_id===2).reduce((n,d)=>n+d.num,0);assert.equal(after.wallet.res[RES_ATTR.gold]-before.wallet.res[RES_ATTR.gold],gold-row.price*10);}
      report.checks.push('Every one of17 real SKUs grants its complete configured popup, persists its marker and uses upfront gold without any paid progress');
    }
    for(const row of offers){const before=state();assert.equal((await ask(row.charge_id)).res,0);assert.deepEqual(state(),before);}
    report.checks.push('All17 duplicate raw purchase requests reject without changing balances, rights or activation deadlines');
    await open();assert.equal(await page.evaluate(()=>Object.values(LimitedGiftClient.buttons).every(b=>!b.enabled&&b.label==='已购买')),true);
    await page.screenshot({path:path.join(output,cold?'limited-actual-restart.png':'limited-all-purchased.png')});
    assert.deepEqual(Object.fromEntries(Object.entries(state().limitedGifts.offers).map(([id,o])=>[id,o.expiresAt])),originalDeadlines);
    report.checks.push('Native panel shows all17 purchased and repeated queries retain the original server deadlines');
    if(!cold)await fs.writeFile(fixtureFile,JSON.stringify({...fixture,state:state()}));
    assert.deepEqual(report.errors,[]);assert.deepEqual(report.resources,[]);report.passed=true;
  }catch(error){report.error=error.stack||String(error);process.exitCode=1;await page.screenshot({path:path.join(output,'failure.png')}).catch(()=>{});}
  finally{await fs.writeFile(path.join(output,'report.json'),JSON.stringify(report,(_k,v)=>typeof v==='bigint'?String(v):v,2));await browser.close();}
  console.log(JSON.stringify({output,passed:report.passed,checks:report.checks,error:report.error}));
}
main().catch(error=>{console.error(error);process.exitCode=1;});
