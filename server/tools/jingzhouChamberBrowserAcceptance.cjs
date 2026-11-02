'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path');
const {chromium,settings}=require('./browserRuntime.cjs');
async function main(){
  const rt=settings();assert.ok(rt.dbFile.replaceAll('\\','/').includes('/runtime-verification/jingzhou-chamber/'));
  const {Db}=await import('../src/db/db.ts'),{Repo}=await import('../src/db/repo.ts'),{Player}=await import('../src/game/player.ts');
  const {GameData}=await import('../src/data/configLoader.ts'),{createHero}=await import('../src/game/modules/hero.ts'),{ByteReader,decode}=await import('../src/net/codec.ts');
  const data=new GameData(path.join(__dirname,'../data/config')),stamp=Date.now(),cold=process.argv.includes('--cold'),output=path.join(rt.outputRoot,'chamber-browser-'+stamp),fixtureFile=path.join(rt.outputRoot,'chamber-fixture.json');await fs.mkdir(output,{recursive:true});
  const terms=data.records('activity_data','2').filter(r=>r.activity_id===2701).sort((a,b)=>a.start_time-b.start_time),chosen=[terms[0],terms.at(-1)];
  const dbCall=fn=>{const db=new Db(rt.dbFile);try{return fn(new Repo(db),db);}finally{db.close();}};
  const fixture=cold?JSON.parse(await fs.readFile(fixtureFile,'utf8')):dbCall(repo=>{
    const account='chamber_'+stamp,a=repo.findOrCreateAccount({account,zoneId:1}),p=new Player(repo,repo.createRole({accountId:a.id,zoneId:1,name:'商会原生实测',lev:80,career:0,sex:1,realm:1,gold:0}));
    p.set('wallet',{res:{'-3':10000},metadata:{keep:'chamber'}});p.set('bag',{items:[],next_id:1000,metadata:{keep:'chamber'}});p.set('hero',{heroes:[createHero(105010,1,80,5)],next_id:2,max_num:100,buy_count:0});p.set('formation',{pos:{1:1}});
    const tiers=data.records('welfare_data','4');p.set('olGift',{loginTime:Math.floor(stamp/1000),lastTick:Math.floor(stamp/1000),onlineTime:tiers.reduce((n,r)=>n+r.ol_time,0),claimed:tiers.map(r=>r.id),version:2});assert.equal(p.flush(true),true);return{account,rid:p.rid};
  });
  const state=()=>dbCall(repo=>Object.fromEntries(['wallet','bag','recharge','welfare','jingzhouChamber'].map(k=>[k,repo.loadModule(fixture.rid,k,null)])));
  const credit=s=>({money:s.wallet.res['-59']??0,daily:s.wallet.res['-61']??0,total:s.recharge.total_yuan,six:s.recharge.six_time,hundred:s.recharge.hundred_time,days:s.welfare.chargeDays});
  const report={passed:false,cold,checks:[],errors:[],resources:[],packets:[]},recv=JSON.parse(await fs.readFile(path.join(__dirname,'../data/protocol/recv.json'),'utf8'));
  const browser=await chromium.launch({headless:true}),page=await browser.newPage({viewport:{width:900,height:1100}});
  page.on('pageerror',e=>report.errors.push(e.stack||e.message));page.on('requestfailed',r=>report.resources.push(r.url()));page.on('response',r=>{if(r.status()>=400)report.resources.push(r.url());});
  page.on('websocket',ws=>{assert.equal(new URL(ws.url()).port,process.env.WS_PORT);ws.on('framereceived',f=>{if(typeof f.payload==='string')return;const b=Buffer.from(f.payload),cmd=b.readUInt16LE(4);if([10010,10110,12302,17021,19002,19074,19075].includes(cmd))report.packets.push({cmd,data:decode(recv[cmd],new ByteReader(b.subarray(6)))});});});
  const wait=async(start,cmd)=>{for(let i=0;i<400;i++){const p=report.packets.slice(start).find(v=>v.cmd===cmd);if(p)return p.data;await page.waitForTimeout(50);}throw Error('Missing '+cmd);};
  const send=async(cmd,args={})=>{const start=report.packets.length;await page.evaluate(([cmd,args])=>NetMgr.gInst().sendMsg(cmd,args),[cmd,args]);return wait(start,cmd);};
  const close=async()=>{for(let i=0;i<4;i++){await page.waitForTimeout(100);await page.evaluate(()=>{const v=ViewMgr.gInst().getViewByName(ViewConst.backpackGetAwardTipsUi);if(v?.visible)v.closeGetAwardUi();});}await page.evaluate(()=>ViewMgr.gInst().closeExceptPointView({[ViewConst.mainUpUi]:true}));};
  const setTime=async time=>{assert.match((await send(10110,{cmd:'设服务器时间 '+time})).msg,/已设/);await send(10010);await send(19002);};
  let clockChanged=false;
  try{
    await page.goto(rt.origin+'/index.html');await page.waitForFunction(()=>globalThis.LoginCtrl?.gLoginCtrl?.m_sltPoy);await page.evaluate(account=>LoginCtrl.gInst().startLogin(account),fixture.account);await page.waitForFunction(()=>!!LoginCtrl.gInst().m_curSelectServerData);await page.evaluate(()=>LoginCtrl.gInst().connectServer());await page.waitForFunction(()=>!!RoleCtrl.gInst().getRoleInfo()&&HangupCtrl.gInst().m_curStageId>0,null,{timeout:120000});await close();
    clockChanged=true;
    if(cold){
      await setTime(chosen[1].start_time+3600);assert.deepEqual(state(),fixture.final);
      const info=await send(19074);assert.equal(info.status,1);assert.ok(info.list.every(r=>r.buy_times===1));
      for(const sku of [1601,1602,1603]){const before=state();assert.equal((await send(12302,{type:0,reward_id:sku})).res,0);assert.deepEqual(state(),before);}
      report.checks.push('Actual server stop/start on the same SQLite retains both original periods, exact wallet/bag and all six purchase markers; all three repeats reject');
    }else{
      for(const term of chosen){
        await close();await setTime(term.start_time+3600);assert.equal((await send(19074)).status,1);
        await page.evaluate(()=>SwingGiftCtrl.gInst().openLimitDtUi());await page.waitForFunction(()=>ViewMgr.gInst().getViewByName(ViewConst.limitDtUi)?.dat?.list?.length===3);await page.waitForTimeout(400);
        const labels=await page.evaluate(()=>{const v=ViewMgr.gInst().getViewByName(ViewConst.limitDtUi);return [0,1,2].map(i=>v.cp.getChildByName('item'+i).getChildByName('btn').label);});assert.deepEqual(labels,['10元宝','60元宝','300元宝']);
        await page.screenshot({path:path.join(output,'native-chamber-'+term.id+'.png')});
        for(const m of term.rules.matchAll(/\{([\d,]+)\}/g)){
          const [sku,,price,,awardId]=m[1].split(',').map(Number),index=sku-1601,before=state(),start=report.packets.length;
          const point=await page.evaluate(index=>{const b=ViewMgr.gInst().getViewByName(ViewConst.limitDtUi).cp.getChildByName('item'+index).getChildByName('btn'),r=b.getTransformedBounds(b.stage),c=document.querySelector('canvas').getBoundingClientRect();return{x:c.left+(r.x+r.width/2)*c.width/b.stage.stageWidth,y:c.top+(r.y+r.height/2)*c.height/b.stage.stageHeight};},index);
          await page.mouse.click(point.x,point.y);assert.equal((await wait(start,12302)).res,1,JSON.stringify(report.packets.slice(start)));const popup=await wait(start,17021);await wait(start,19075);
          const expected=Object.values(data.record('activity_data','3',awardId).award).map(d=>({base_id:d.base_id,num:d.num})).sort((a,b)=>a.base_id-b.base_id);
          assert.deepEqual([...popup.list].sort((a,b)=>a.base_id-b.base_id),expected);const after=state();assert.equal(after.wallet.res['-3']-before.wallet.res['-3'],-price*10+expected.filter(r=>r.base_id===2).reduce((n,r)=>n+r.num,0));assert.deepEqual(credit(after),credit(before));
          await page.waitForFunction(index=>{const b=ViewMgr.gInst().getViewByName(ViewConst.limitDtUi).cp.getChildByName('item'+index).getChildByName('btn');return !b.enabled&&b.label==='已购买';},index);
          const done=state();assert.equal((await send(12302,{type:0,reward_id:sku})).res,0);assert.deepEqual(state(),done);
          for(let i=0;i<4;i++){await page.evaluate(()=>{const v=ViewMgr.gInst().getViewByName(ViewConst.backpackGetAwardTipsUi);if(v?.visible)v.closeGetAwardUi();});await page.waitForTimeout(100);}
        }
      }
      fixture.final=state();await fs.writeFile(fixtureFile,JSON.stringify(fixture));report.checks.push('Six real mouse purchases on the original19074 panel: all three SKUs in the first and last configured periods; gold labels, complete rewards and live purchased-button refresh verified','Every original12302 duplicate rejects; product purchases retain cash/VIP charge-day counters');
    }
    await close();await setTime(chosen[1].end_time+1);assert.equal((await send(19074)).status,0);const before=state();assert.equal((await send(12302,{type:0,reward_id:1601})).res,0);assert.deepEqual(state(),before);report.checks.push('Original configured end+1 closes the panel and rejects a purchase without extra effects');
    await page.screenshot({path:path.join(output,cold?'actual-restart.png':'all-claimed.png')});assert.deepEqual(report.errors,[]);assert.deepEqual(report.resources,[]);report.passed=true;
  }catch(e){report.error=e.stack||String(e);process.exitCode=1;await page.screenshot({path:path.join(output,'failure.png')}).catch(()=>{});}
  finally{
    if(clockChanged)try{assert.match((await send(10110,{cmd:'恢复服务器时间'})).msg,/恢复/);report.clockRestored=true;}catch(e){report.clockError=String(e);report.passed=false;process.exitCode=1;}
    await fs.writeFile(path.join(output,'report.json'),JSON.stringify(report,null,2));await browser.close();
  }
  console.log(JSON.stringify({output,passed:report.passed,checks:report.checks,error:report.error,clockError:report.clockError}));
}
main().catch(e=>{console.error(e);process.exitCode=1;});
