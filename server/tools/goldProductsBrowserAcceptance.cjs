'use strict';
const assert = require('node:assert/strict'), fs = require('node:fs/promises'), path = require('node:path');
const {chromium, settings} = require('./browserRuntime.cjs');
async function main() {
  const rt = settings(); assert.ok(rt.dbFile.replaceAll('\\','/').includes('/runtime-verification/gold-products/'));
  const {Db} = await import('../src/db/db.ts'), {Repo} = await import('../src/db/repo.ts'), {Player} = await import('../src/game/player.ts');
  const {GameData} = await import('../src/data/configLoader.ts'), {createHero} = await import('../src/game/modules/hero.ts');
  const {RES_ATTR} = await import('../src/game/services/attrs.ts'), {ByteReader, decode} = await import('../src/net/codec.ts');
  const data = new GameData(path.join(__dirname,'../data/config')), stamp = Date.now(), cold = process.argv.includes('--cold');
  const output = path.join(rt.outputRoot,'gold-products-browser-'+stamp), fixtureFile = path.join(rt.outputRoot,'fixture.json'); await fs.mkdir(output,{recursive:true});
  const dbCall = action => {const db = new Db(rt.dbFile); try{return action(new Repo(db),db);}finally{db.close();}};
  const fixture = cold ? JSON.parse(await fs.readFile(fixtureFile,'utf8')) : dbCall(repo => {
    const account = 'gold_products_'+stamp, a = repo.findOrCreateAccount({account,zoneId:1});
    const p = new Player(repo,repo.createRole({accountId:a.id,zoneId:1,name:'元宝购买验收',lev:220,career:0,sex:1,realm:1,gold:0}));
    p.set('wallet',{res:{[RES_ATTR.gold]:1280},metadata:{keep:'gold-products'}}); p.set('bag',{items:[],next_id:1000,metadata:{keep:'gold-products'}});
    p.set('hero',{heroes:[createHero(105010,1,100,5)],next_id:2,max_num:100,buy_count:0}); p.set('formation',{pos:{1:1}});
    const tiers=data.records('welfare_data','4'); p.set('olGift',{loginTime:Math.floor(stamp/1000),lastTick:Math.floor(stamp/1000),onlineTime:tiers.reduce((n,r)=>n+r.ol_time,0),claimed:tiers.map(r=>r.id),version:2});
    assert.equal(p.flush(true),true); return {account,rid:p.rid};
  });
  const state = () => dbCall(repo=>Object.fromEntries(['wallet','bag','recharge','welfare','jadeMine','mingzhao'].map(k=>[k,repo.loadModule(fixture.rid,k,null)])));
  const credit = s => ({money:s.wallet.res[RES_ATTR.money]??0,daily:s.wallet.res[RES_ATTR.every_day_charge]??0,
    total:s.recharge.total_yuan,six:s.recharge.six_time,hundred:s.recharge.hundred_time,days:s.welfare.chargeDays});
  const report={passed:false,cold,checks:[],errors:[],resources:[],packets:[]};
  const recv=JSON.parse(await fs.readFile(path.join(__dirname,'../data/protocol/recv.json'),'utf8'));
  const browser=await chromium.launch({headless:true}), page=await browser.newPage({viewport:{width:900,height:1000}});
  page.on('pageerror',e=>report.errors.push(e.stack||e.message)); page.on('requestfailed',r=>report.resources.push(r.url()));
  page.on('response',r=>{if(r.status()>=400)report.resources.push(r.url());});
  page.on('websocket',ws=>{assert.equal(new URL(ws.url()).port,process.env.WS_PORT); ws.on('framereceived',f=>{
    if(typeof f.payload==='string')return; const b=Buffer.from(f.payload),cmd=b.readUInt16LE(4);
    if([12302,17021,10110,31002].includes(cmd))report.packets.push({cmd,data:decode(recv[cmd],new ByteReader(b.subarray(6)))});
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
    if(cold){assert.deepEqual(state(),fixture.state);report.checks.push('Actual server restart preserves exact debit, all original rewards, rights and unchanged recharge counters');}
    if(!cold){
      await page.evaluate(()=>RechargeCtrl.gInst().showRechargeView(RechargeConst.tabType.dayGift));
      await page.waitForFunction(()=>ViewMgr.gInst().getViewByName(ViewConst.rechargeHallUi)?.m_pageGroup?.[RechargeConst.tabType.dayGift]?.chargeBtn1?.label==='10元宝');
      const labels=await page.evaluate(()=>{const v=ViewMgr.gInst().getViewByName(ViewConst.rechargeHallUi).m_pageGroup[RechargeConst.tabType.dayGift];return [v.chargeBtn1.label,v.chargeBtn2.label,v.chargeBtn3.label];});
      assert.deepEqual(labels,['10元宝','60元宝','120元宝']);await page.screenshot({path:path.join(output,'daily-gold-prices.png')});
      const before=state(), start=report.packets.length;
      const point=await page.evaluate(()=>{const b=ViewMgr.gInst().getViewByName(ViewConst.rechargeHallUi).m_pageGroup[RechargeConst.tabType.dayGift].chargeBtn1,r=b.getTransformedBounds(b.stage),c=document.querySelector('canvas').getBoundingClientRect();return{x:c.left+(r.x+r.width/2)*c.width/b.stage.stageWidth,y:c.top+(r.y+r.height/2)*c.height/b.stage.stageHeight};});
      await page.mouse.click(point.x,point.y); assert.equal((await wait(start,12302)).res,1);await wait(start,17021);
      assert.equal(state().wallet.res[RES_ATTR.gold]-before.wallet.res[RES_ATTR.gold],10);assert.deepEqual(credit(state()),credit(before));
      report.checks.push('Original daily gift shows 10/60/120 gold and real button click debits10 then grants original20 without paid credit');
      const paidBefore=state();assert.equal((await nativeBuy(1)).res,1);const paidAfter=state();
      assert.equal(paidAfter.wallet.res[RES_ATTR.gold]-paidBefore.wallet.res[RES_ATTR.gold],66);assert.equal(paidAfter.recharge.total_yuan-paidBefore.recharge.total_yuan,6);
      report.checks.push('Standard ordinary6-yuan recharge retains66 gold and6 paid progress through native controller');
      await close();await page.evaluate(()=>RechargeCtrl.gInst().showRechargeView(RechargeConst.tabType.charge));
      await page.waitForFunction(()=>!!ViewMgr.gInst().getViewByName(ViewConst.rechargeHallUi)?.m_pageGroup?.[RechargeConst.tabType.charge]?.viewGroup?.getChildByName('rechargeBtn1'));
      await page.screenshot({path:path.join(output,'ordinary-recharge-preserved.png')});
      for(const id of [1303,1306,71,51]){const before=state();
        if(id===71){
          await close();await page.evaluate(()=>RechargeCtrl.gInst().showRechargeView(RechargeConst.tabType.privilegeShop));
          await page.waitForFunction(()=>ViewMgr.gInst().getViewByName(ViewConst.rechargeHallUi)?.m_pageGroup?.[RechargeConst.tabType.privilegeShop]?.listCollection?.length>=7);
          await page.evaluate(()=>{const v=ViewMgr.gInst().getViewByName(ViewConst.rechargeHallUi).m_pageGroup[RechargeConst.tabType.privilegeShop],i=v.listCollection.source.findIndex(r=>r.id===71);v.list.validateNow();globalThis.__goldPrivCard=v.list.getVirtualElementAt(i);__goldPrivCard.validateNow();const p=v.content.viewport;p.scrollV=Math.min(Math.max(0,__goldPrivCard.y),Math.max(0,p.contentHeight-p.height));});
          await page.waitForFunction(()=>__goldPrivCard.buyBtn.label==='300元宝');
          await page.waitForTimeout(500);
          await page.screenshot({path:path.join(output,'privilege-gold-price.png')});
          const start=report.packets.length, point=await page.evaluate(()=>{const b=__goldPrivCard.buyBtn,r=b.getTransformedBounds(b.stage),c=document.querySelector('canvas').getBoundingClientRect();return{x:c.left+(r.x+r.width/2)*c.width/b.stage.stageWidth,y:c.top+(r.y+r.height/2)*c.height/b.stage.stageHeight};});
          await page.mouse.click(point.x,point.y);assert.equal((await wait(start,12302)).res,1);
        }else assert.equal((await nativeBuy(id,id!==51)).res,1);
        const after=state();
        assert.deepEqual(credit(after),credit(before)); const p=data.record('charge_data','product',id);
        assert.equal(after.wallet.res[RES_ATTR.gold]-before.wallet.res[RES_ATTR.gold],-p.price*10+p.gold+p.gift);
        if(id===1303)assert.equal(after.jadeMine.order.is_adv,1);if(id===1306)assert.equal(after.mingzhao.zlAdv,1);
      }
      report.checks.push('Native controllers purchase both credential rights, paid privilege and growth fund with exact gold costs and all original rewards');
    }
    for(const id of [11,1303,1306,71,51,3601,1001,1101,1702]){const before=state();assert.equal((await ask(id)).res,0);assert.deepEqual(state(),before);}
    report.checks.push('Raw requests reject repeated, insufficient and incomplete products without changing any business state');
    await close();await page.waitForTimeout(1200);await page.screenshot({path:path.join(output,cold?'actual-restart.png':'gold-purchases.png')});
    if(!cold)await fs.writeFile(fixtureFile,JSON.stringify({...fixture,state:state()}));
    assert.deepEqual(report.errors,[]);assert.deepEqual(report.resources,[]);report.passed=true;
  }catch(error){report.error=error.stack||String(error);process.exitCode=1;await page.screenshot({path:path.join(output,'failure.png')}).catch(()=>{});}
  finally{await fs.writeFile(path.join(output,'report.json'),JSON.stringify(report,(_k,v)=>typeof v==='bigint'?String(v):v,2));await browser.close();}
  console.log(JSON.stringify({output,passed:report.passed,checks:report.checks,error:report.error}));
}
main().catch(error=>{console.error(error);process.exitCode=1;});
