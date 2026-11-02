'use strict';
const assert = require('node:assert/strict'), fs = require('node:fs/promises'), path = require('node:path');
const {chromium, settings} = require('./browserRuntime.cjs');
async function main() {
  const rt = settings(); assert.ok(rt.dbFile.replaceAll('\\','/').includes('/runtime-verification/luoyang-gifts/'));
  const {Db} = await import('../src/db/db.ts'), {Repo} = await import('../src/db/repo.ts'), {Player} = await import('../src/game/player.ts');
  const {GameData} = await import('../src/data/configLoader.ts'), {createHero} = await import('../src/game/modules/hero.ts');
  const {RES_ATTR} = await import('../src/game/services/attrs.ts'), {ByteReader, decode} = await import('../src/net/codec.ts');
  const data = new GameData(path.join(__dirname,'../data/config')), stamp = Date.now(), cold = process.argv.includes('--cold');
  const output = path.join(rt.outputRoot,'luoyang-gifts-browser-'+stamp), fixtureFile = path.join(rt.outputRoot,'fixture.json'); await fs.mkdir(output,{recursive:true});
  const dbCall = action => {const db = new Db(rt.dbFile); try{return action(new Repo(db),db);}finally{db.close();}};
  let fixture;
  const catalog=data.records('luoyang_data','luoyang_basic');assert.equal(catalog.length,16);
  if(cold)fixture=JSON.parse(await fs.readFile(fixtureFile,'utf8'));
  else{fixture={profiles:dbCall(repo=>catalog.map(row=>{
    const c=row.condition,level=Number(c.lev??(c.lev_greater?Number(c.lev_greater)+1:29)),cash=Number(c.charge_sum[0]),account='caravan_'+row.charge_id+'_'+stamp,a=repo.findOrCreateAccount({account,zoneId:1});
    const p=new Player(repo,repo.createRole({accountId:a.id,zoneId:1,name:'洛阳'+row.charge_id,lev:level,career:0,sex:1,realm:1,gold:0}));
    p.set('wallet',{res:{[RES_ATTR.gold]:100000,[RES_ATTR.money]:cash},metadata:{keep:'caravan'}});p.set('bag',{items:[],next_id:1000,metadata:{keep:'caravan'}});
    p.set('hero',{heroes:[createHero(105010,1,level,5)],next_id:2,max_num:100,buy_count:0});p.set('formation',{pos:{1:1}});
    p.set('recharge',{total_yuan:cash,reward_his:[],is_reward_dfc:0,six_time:0,hundred_time:0,gift_bought:[],privilege:{},task_taken:[],vip_gift_bought:[]});
    if(c.dungon_tower_pass){const tower=data.records('dungeon_data','baseConfig').find(r=>r.type===1&&r.pass===Number(c.dungon_tower_pass));p.set('dungeon',{his:{[tower.id]:{dungeon_id:tower.id,count:1,first_time:Math.floor(stamp/1000),is_pass_award:0}}});}
    const tiers=data.records('welfare_data','4');p.set('olGift',{loginTime:Math.floor(stamp/1000),lastTick:Math.floor(stamp/1000),onlineTime:tiers.reduce((n,r)=>n+r.ol_time,0),claimed:tiers.map(r=>r.id),version:2});assert.equal(p.flush(true),true);
    return {account,rid:p.rid,sku:row.charge_id,giftId:row.gift_id};
  }))};}
  let active=fixture.profiles[0];
  const state = () => dbCall(repo=>Object.fromEntries(['wallet','bag','recharge','welfare','jadeMine','mingzhao','luoyangGifts'].map(k=>[k,repo.loadModule(active.rid,k,null)])));
  const credit = s => ({money:s.wallet.res[RES_ATTR.money]??0,daily:s.wallet.res[RES_ATTR.every_day_charge]??0,
    total:s.recharge.total_yuan,six:s.recharge.six_time,hundred:s.recharge.hundred_time,days:s.welfare.chargeDays});
  const report={passed:false,cold,checks:[],errors:[],resources:[],packets:[]};
  const recv=JSON.parse(await fs.readFile(path.join(__dirname,'../data/protocol/recv.json'),'utf8'));
  const browser=await chromium.launch({headless:true}), page=await browser.newPage({viewport:{width:900,height:1000}});
  page.on('pageerror',e=>report.errors.push(e.stack||e.message)); page.on('requestfailed',r=>report.resources.push(r.url()));
  page.on('response',r=>{if(r.status()>=400)report.resources.push(r.url());});
  page.on('websocket',ws=>{assert.equal(new URL(ws.url()).port,process.env.WS_PORT); ws.on('framereceived',f=>{
    if(typeof f.payload==='string')return; const b=Buffer.from(f.payload),cmd=b.readUInt16LE(4);
    if([12302,31601,31602,17021,10110,31002].includes(cmd))report.packets.push({cmd,data:decode(recv[cmd],new ByteReader(b.subarray(6)))});
  });});
  const wait=async(start,cmd)=>{for(let i=0;i<400;i++){const p=report.packets.slice(start).find(p=>p.cmd===cmd);if(p)return p.data;await page.waitForTimeout(50);}throw Error('Missing '+cmd);};
  const ask=async(id)=>{const start=report.packets.length;await page.evaluate(id=>NetMgr.gInst().sendMsg(12302,{type:0,reward_id:id}),id);return wait(start,12302);};
  const close=async()=>{
    for(let i=0;i<4;i++){await page.waitForTimeout(150);await page.evaluate(()=>{const v=ViewMgr.gInst().getViewByName(ViewConst.backpackGetAwardTipsUi);if(v?.visible)v.closeGetAwardUi();});}
    await page.evaluate(()=>ViewMgr.gInst().closeExceptPointView({[ViewConst.mainUpUi]:true}));
  };
  const nativeBuy=async(id,expectPopup=true)=>{await close();const start=report.packets.length;await page.evaluate(id=>RechargeCtrl.gInst().rechargeMoney(id),id);const reply=await wait(start,12302);if(reply.res===1&&expectPopup)await wait(start,17021);return reply;};
  const login=async(profile)=>{active=profile;await page.goto(rt.origin+'/index.html');await page.waitForFunction(()=>globalThis.LoginCtrl?.gLoginCtrl?.m_sltPoy);await page.evaluate(account=>LoginCtrl.gInst().startLogin(account),profile.account);await page.waitForFunction(()=>!!LoginCtrl.gInst().m_curSelectServerData);await page.evaluate(()=>LoginCtrl.gInst().connectServer());await page.waitForFunction(()=>!!RoleCtrl.gInst().getRoleInfo()&&HangupCtrl.gInst().m_curStageId>0,null,{timeout:120000});await close();await page.waitForTimeout(300);};
  const open=async(profile)=>{await page.waitForFunction(id=>SongliGifCtrl.gInst().gGifList?.gift_id===id,profile.giftId);await page.evaluate(()=>SongliGifCtrl.gInst().openSongliGifUi());await page.waitForFunction(()=>ViewMgr.gInst().getViewByName(ViewConst.songliGitUi)?.cpb?.label?.endsWith('元宝'));await page.waitForTimeout(300);};
  try {
    for(const profile of fixture.profiles){
      await login(profile);const row=catalog.find(r=>r.charge_id===profile.sku);
      if(cold){assert.deepEqual(state(),profile.state);const before=state();assert.equal((await ask(profile.sku)).res,0);assert.deepEqual(state(),before);continue;}
      await open(profile);const label=await page.evaluate(()=>ViewMgr.gInst().getViewByName(ViewConst.songliGitUi).cpb.label);assert.equal(label,row.price*10+'元宝');
      if(profile.sku===1702||profile.sku===1717)await page.screenshot({path:path.join(output,'native-caravan-'+profile.sku+'.png')});
      const before=state(),start=report.packets.length,point=await page.evaluate(()=>{const b=ViewMgr.gInst().getViewByName(ViewConst.songliGitUi).cpb,r=b.getTransformedBounds(b.stage),c=document.querySelector('canvas').getBoundingClientRect();return{x:c.left+(r.x+r.width/2)*c.width/b.stage.stageWidth,y:c.top+(r.y+r.height/2)*c.height/b.stage.stageHeight};});
      await page.mouse.click(point.x,point.y);assert.equal((await wait(start,12302)).res,1);const popup=await wait(start,17021);
      assert.deepEqual([...popup.list].sort((a,b)=>a.base_id-b.base_id),Object.values(row.award).map(d=>({base_id:d.base_id,num:d.num})).sort((a,b)=>a.base_id-b.base_id));
      const after=state(),gold=Object.values(row.award).filter(d=>d.base_id===2).reduce((n,d)=>n+d.num,0);assert.equal(after.wallet.res[RES_ATTR.gold]-before.wallet.res[RES_ATTR.gold],gold-row.price*10);assert.deepEqual(credit(after),credit(before));assert.equal(after.luoyangGifts.offers[profile.sku].bought,1);
      const claimed=state();assert.equal((await ask(profile.sku)).res,0);assert.deepEqual(state(),claimed);profile.state=state();
    }
    report.checks.push(cold?'Actual server stop/restart restores all16 separate roles, exact deadlines, rewards and purchase markers':'Real native31601 panel mouse-click purchases all16 SKUs under their own configured level/tower/cash conditions, with exact gold costs and complete rewards');
    report.checks.push(cold?'All16 post-restart raw repeats reject without a second debit or grant':'All16 original price labels use gold and all16 cash/VIP/day counters remain unchanged after product purchases');
    report.checks.push('All16 duplicate purchases reject with business state unchanged; no19074/2701 activity substitution is used');
    if(!cold)await fs.writeFile(fixtureFile,JSON.stringify(fixture));
    await close();await page.waitForTimeout(800);await page.screenshot({path:path.join(output,cold?'actual-caravan-restart.png':'all-caravan-claimed.png')});
    assert.deepEqual(report.errors,[]);assert.deepEqual(report.resources,[]);report.passed=true;
  }catch(error){report.error=error.stack||String(error);process.exitCode=1;await page.screenshot({path:path.join(output,'failure.png')}).catch(()=>{});}
  finally{await fs.writeFile(path.join(output,'report.json'),JSON.stringify(report,(_k,v)=>typeof v==='bigint'?String(v):v,2));await browser.close();}
  console.log(JSON.stringify({output,passed:report.passed,checks:report.checks,error:report.error}));
}
main().catch(error=>{console.error(error);process.exitCode=1;});
