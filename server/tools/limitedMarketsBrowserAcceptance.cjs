'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path');
const {chromium,settings}=require('./browserRuntime.cjs');
async function main(){
  const rt=settings();assert.ok(rt.dbFile.replaceAll('\\','/').includes('/runtime-verification/limited-markets/'));
  const {Db}=await import('../src/db/db.ts'),{Repo}=await import('../src/db/repo.ts'),{Player}=await import('../src/game/player.ts');
  const {GameData}=await import('../src/data/configLoader.ts'),{createHero}=await import('../src/game/modules/hero.ts'),{ByteReader,decode}=await import('../src/net/codec.ts');
  const data=new GameData(path.join(__dirname,'../data/config')),stamp=Date.now(),cold=process.argv.includes('--cold'),output=path.join(rt.outputRoot,'markets-browser-'+stamp),fixtureFile=path.join(rt.outputRoot,'markets-fixture.json');await fs.mkdir(output,{recursive:true});
  const terms=data.records('activity_data','2').filter(r=>[8,39].includes(r.type)).sort((a,b)=>a.start_time-b.start_time),chosen=[1001001,1030009,1031013,1033012,1087013,1087012].map(id=>terms.find(t=>t.id===id));
  const dbCall=fn=>{const db=new Db(rt.dbFile);try{return fn(new Repo(db),db);}finally{db.close();}};
  const fixture=cold?JSON.parse(await fs.readFile(fixtureFile,'utf8')):dbCall(repo=>{
    const account='markets_'+stamp,a=repo.findOrCreateAccount({account,zoneId:1}),p=new Player(repo,repo.createRole({accountId:a.id,zoneId:1,name:'商会原生实测',lev:140,career:0,sex:1,realm:1,gold:0}));
    p.set('wallet',{res:{'-3':1000000},metadata:{keep:'markets'}});p.set('bag',{items:[],next_id:1000,metadata:{keep:'markets'}});p.set('hero',{heroes:[createHero(105010,1,80,5)],next_id:2,max_num:100,buy_count:0});p.set('formation',{pos:{1:1}});
    const tiers=data.records('welfare_data','4');p.set('olGift',{loginTime:Math.floor(stamp/1000),lastTick:Math.floor(stamp/1000),onlineTime:tiers.reduce((n,r)=>n+r.ol_time,0),claimed:tiers.map(r=>r.id),version:2});assert.equal(p.flush(true),true);return{account,rid:p.rid};
  });
  const state=()=>dbCall(repo=>Object.fromEntries(['wallet','bag','recharge','welfare','limitedMarkets'].map(k=>[k,repo.loadModule(fixture.rid,k,null)])));
  const credit=s=>({money:s.wallet.res['-59']??0,daily:s.wallet.res['-61']??0,total:s.recharge.total_yuan,six:s.recharge.six_time,hundred:s.recharge.hundred_time,days:s.welfare.chargeDays});
  const report={passed:false,cold,checks:[],errors:[],resources:[],packets:[]},recv=JSON.parse(await fs.readFile(path.join(__dirname,'../data/protocol/recv.json'),'utf8'));
  const browser=await chromium.launch({headless:true}),page=await browser.newPage({viewport:{width:900,height:1100}});
  page.on('pageerror',e=>report.errors.push(e.stack||e.message));page.on('requestfailed',r=>report.resources.push(r.url()));page.on('response',r=>{if(r.status()>=400)report.resources.push(r.url());});
  page.on('websocket',ws=>{assert.equal(new URL(ws.url()).port,process.env.WS_PORT);ws.on('framereceived',f=>{if(typeof f.payload==='string')return;const b=Buffer.from(f.payload),cmd=b.readUInt16LE(4);if([10010,10110,12302,17021,19002,19031,19032,19301,19302].includes(cmd))report.packets.push({cmd,data:decode(recv[cmd],new ByteReader(b.subarray(6)))});});});
  const wait=async(start,cmd)=>{for(let i=0;i<400;i++){const p=report.packets.slice(start).find(v=>v.cmd===cmd);if(p)return p.data;await page.waitForTimeout(50);}throw Error('Missing '+cmd);};
  const send=async(cmd,args={})=>{const start=report.packets.length;await page.evaluate(([cmd,args])=>NetMgr.gInst().sendMsg(cmd,args),[cmd,args]);return wait(start,cmd);};
  const close=async()=>{for(let i=0;i<4;i++){await page.waitForTimeout(100);await page.evaluate(()=>{const v=ViewMgr.gInst().getViewByName(ViewConst.backpackGetAwardTipsUi);if(v?.visible)v.closeGetAwardUi();});}await page.evaluate(()=>ViewMgr.gInst().closeExceptPointView({[ViewConst.mainUpUi]:true}));};
  const setTime=async time=>{assert.match((await send(10110,{cmd:'设服务器时间 '+time})).msg,/已设/);await send(10010);await send(19002);};
  const parse=term=>[...term.rules.matchAll(/\{([\d,]+)\}/g)].map(m=>{const a=m[1].split(',').map(Number);return{sku:a[0],limit:a[1],award:a.at(-1)};});
  const getQuery=t=>t.type===8?19031:19301;
  const open=async term=>{
    await close();await setTime(term.start_time+3600);const info=await send(getQuery(term),{activity_id:term.activity_id});assert.equal(info.status,1);assert.equal(info.unique_id,term.id);
    await page.evaluate(([entrance,type])=>{
      if(entrance===2)MidAutumnActivityCtrl.gInst().selectTab(type===8?MidAutumnActivityConst.tabType.tab_type7:MidAutumnActivityConst.tabType.tab_type17);
      else SwingGiftCtrl.gInst().selectTab(type===8?SwingGiftConst.tabType.tab_type8:SwingGiftConst.tabType.tab_type17);
    },[Number(term.entrance)||1,term.type]);
    await page.waitForFunction(([entrance,type,id])=>{const v=ViewMgr.gInst().getViewByName(entrance===2?ViewConst.midAutumnActivityUi:ViewConst.swingGiftMainUi),tab=entrance===2?(type===8?MidAutumnActivityConst.tabType.tab_type7:MidAutumnActivityConst.tabType.tab_type17):(type===8?SwingGiftConst.tabType.tab_type8:SwingGiftConst.tabType.tab_type17),p=v?.m_pageGroup?.[tab];return p?.type===id&&p.shopList?.dataProvider?.length>0;},[Number(term.entrance)||1,term.type,term.activity_id]);
    await page.evaluate(([entrance,type])=>{const v=ViewMgr.gInst().getViewByName(entrance===2?ViewConst.midAutumnActivityUi:ViewConst.swingGiftMainUi),tab=entrance===2?(type===8?MidAutumnActivityConst.tabType.tab_type7:MidAutumnActivityConst.tabType.tab_type17):(type===8?SwingGiftConst.tabType.tab_type8:SwingGiftConst.tabType.tab_type17);globalThis.__marketPage=v.m_pageGroup[tab];},[Number(term.entrance)||1,term.type]);
    return info;
  };
  let clockChanged=false;
  try{
    await page.goto(rt.origin+'/index.html');await page.waitForFunction(()=>globalThis.LoginCtrl?.gLoginCtrl?.m_sltPoy);await page.evaluate(account=>LoginCtrl.gInst().startLogin(account),fixture.account);await page.waitForFunction(()=>!!LoginCtrl.gInst().m_curSelectServerData);await page.evaluate(()=>LoginCtrl.gInst().connectServer());await page.waitForFunction(()=>!!RoleCtrl.gInst().getRoleInfo()&&HangupCtrl.gInst().m_curStageId>0,null,{timeout:120000});await close();clockChanged=true;
    if(cold){
      await setTime(chosen.at(-1).start_time+3600);assert.deepEqual(state(),fixture.final);
      for(const term of chosen.slice(-2)){
        const info=await open(term);for(const o of parse(term)){const row=info.good_list.find(r=>r.charge_id===o.sku),bought=fixture.final.limitedMarkets.terms[term.id]?.bought[o.sku]??0;assert.equal(row.left_times,o.limit-bought);}
        await page.screenshot({path:path.join(output,'cold-native-'+term.id+'.png')});
      }
      report.checks.push('Actual server stop/start on the same SQLite preserves all27 mouse purchases and exact wallet/bag/credit; both original native pages restore quota');
    }else{
      const bought=new Set();fixture.purchases=[];
      for(const term of chosen){
        const info=await open(term);await page.waitForTimeout(400);
        for(const o of parse(term).filter(o=>!bought.has(o.sku))){
          const price=data.record('charge_data','product',o.sku).price;
          await page.evaluate(sku=>{const p=__marketPage,i=p.shopList.dataProvider.source.findIndex(r=>r.charge_id===sku);p.shopList.validateNow();globalThis.__marketCard=p.shopList.getVirtualElementAt(i);__marketCard.validateNow();const v=p.content.viewport;v.scrollV=Math.min(Math.max(0,__marketCard.y),Math.max(0,v.contentHeight-v.height));},o.sku);
          await page.waitForFunction(label=>__marketCard.buyBtn.label===label,price*10+'元宝');await page.waitForTimeout(350);
          const before=state(),start=report.packets.length,point=await page.evaluate(()=>{const b=__marketCard.buyBtn,r=b.getTransformedBounds(b.stage),c=document.querySelector('canvas').getBoundingClientRect();return{x:c.left+(r.x+r.width/2)*c.width/b.stage.stageWidth,y:c.top+(r.y+r.height/2)*c.height/b.stage.stageHeight};});
          assert.ok(point.y>0&&point.y<1100&&point.x>0&&point.x<900,'native visible button '+o.sku);
          await page.screenshot({path:path.join(output,'native-sku-'+o.sku+'.png')});await page.mouse.click(point.x,point.y);assert.equal((await wait(start,12302)).res,1);const popup=await wait(start,17021);assert.deepEqual(await wait(start,getQuery(term)+1),{charge_id:o.sku,left_times:o.limit-1});
          const expected=Object.values(data.record('activity_data','3',o.award).award).map(d=>({base_id:d.base_id,num:d.num})).sort((a,b)=>a.base_id-b.base_id);assert.deepEqual([...popup.list].sort((a,b)=>a.base_id-b.base_id),expected);
          const after=state();assert.equal(after.wallet.res['-3']-before.wallet.res['-3'],-price*10+expected.filter(r=>r.base_id===2).reduce((n,r)=>n+r.num,0));assert.deepEqual(credit(after),credit(before));
          await page.waitForFunction(([sku,left])=>{const i=__marketPage.shopList.dataProvider.source.findIndex(r=>r.charge_id===sku),c=__marketPage.shopList.getVirtualElementAt(i);return c?.numLab?.text==='剩余：'+left;},[o.sku,o.limit-1]);
          if(o.limit===1){const done=state();assert.equal((await send(12302,{type:0,reward_id:o.sku})).res,0);assert.deepEqual(state(),done);}
          fixture.purchases.push({term:term.id,sku:o.sku});bought.add(o.sku);
          for(let i=0;i<4;i++){await page.evaluate(()=>{const v=ViewMgr.gInst().getViewByName(ViewConst.backpackGetAwardTipsUi);if(v?.visible)v.closeGetAwardUi();});await page.waitForTimeout(100);}
        }
      }
      assert.equal(bought.size,27);fixture.final=state();await fs.writeFile(fixtureFile,JSON.stringify(fixture));report.checks.push('All27 original gold buttons clicked by real mouse in six historical native pages, including blank/1/2 entrances and moved activity IDs; exact complete rewards and quota refresh','No cash/VIP/charge-day credit, all one-quota repeats reject without mutation');
    }
    await close();await setTime(chosen.at(-1).end_time+1);for(const t of chosen.slice(-2))assert.equal((await send(getQuery(t),{activity_id:t.activity_id})).status,0);const before=state();assert.equal((await send(12302,{type:0,reward_id:1201})).res,0);assert.deepEqual(state(),before);report.checks.push('Last configured end+1 closes both original families and rejects purchase');
    assert.deepEqual(report.errors,[]);assert.deepEqual(report.resources,[]);report.passed=true;
  }catch(e){report.error=e.stack||String(e);process.exitCode=1;await page.screenshot({path:path.join(output,'failure.png')}).catch(()=>{});}
  finally{
    if(clockChanged)try{assert.match((await send(10110,{cmd:'恢复服务器时间'})).msg,/恢复/);report.clockRestored=true;}catch(e){report.clockError=String(e);report.passed=false;process.exitCode=1;}
    await fs.writeFile(path.join(output,'report.json'),JSON.stringify(report,null,2));await browser.close();
  }
  console.log(JSON.stringify({output,passed:report.passed,checks:report.checks,error:report.error,clockError:report.clockError}));
}
main().catch(e=>{console.error(e);process.exitCode=1;});
