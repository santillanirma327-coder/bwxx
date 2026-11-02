'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path');
const{chromium,settings}=require('./browserRuntime.cjs');
async function main(){
  const rt=settings();assert.ok(rt.dbFile.replaceAll('\\','/').includes('/runtime-verification/artifact-offers/'));
  const{Db}=await import('../src/db/db.ts'),{Repo}=await import('../src/db/repo.ts'),{Player}=await import('../src/game/player.ts'),{GameData}=await import('../src/data/configLoader.ts'),{createHero}=await import('../src/game/modules/hero.ts'),{ByteReader,decode}=await import('../src/net/codec.ts');
  const data=new GameData(path.join(__dirname,'../data/config')),stamp=Date.now(),cold=process.argv.includes('--cold'),output=path.join(rt.outputRoot,'offers-browser-'+stamp),fixtureFile=path.join(rt.outputRoot,'offers-fixture.json');await fs.mkdir(output,{recursive:true});
  const terms=data.records('activity_data','2').filter(t=>t.type===26).sort((a,b)=>a.start_time-b.start_time),offer=t=>{const[sku,origin,price,limit,awardId]=t.rules.slice(2,-2).split(',').map(Number);return{sku,origin,price,limit,awardId};};
  const selected=[terms[0],terms.find(t=>offer(t).price===128),terms.at(-1)];
  for(const e of [1,2,3])selected.push(terms.find(t=>(Number(t.entrance)||1)===e));
  for(const id of [2601,2602,2603,2604])selected.push(terms.find(t=>t.activity_id===id));
  const chosen=[...new Map(selected.map(t=>[t.id,t])).values()].sort((a,b)=>a.start_time-b.start_time);
  const dbCall=fn=>{const db=new Db(rt.dbFile);try{return fn(new Repo(db),db);}finally{db.close();}};
  const fixture=cold?JSON.parse(await fs.readFile(fixtureFile,'utf8')):dbCall(repo=>{
    const account='offers_'+stamp,a=repo.findOrCreateAccount({account,zoneId:1}),p=new Player(repo,repo.createRole({accountId:a.id,zoneId:1,name:'神器原生实测',lev:200,career:0,sex:1,realm:1,gold:0}));
    p.set('wallet',{res:{'-3':1000000},metadata:{keep:'offers'}});p.set('bag',{items:[],next_id:1000,metadata:{keep:'offers'}});p.set('hero',{heroes:[createHero(105010,1,80,5)],next_id:2,max_num:100,buy_count:0});p.set('formation',{pos:{1:1}});
    const tiers=data.records('welfare_data','4');p.set('olGift',{loginTime:Math.floor(stamp/1000),lastTick:Math.floor(stamp/1000),onlineTime:tiers.reduce((n,r)=>n+r.ol_time,0),claimed:tiers.map(r=>r.id),version:2});assert.equal(p.flush(true),true);return{account,rid:p.rid,purchases:[]};
  });
  const state=()=>dbCall(repo=>Object.fromEntries(['wallet','bag','recharge','welfare','artifactOffers'].map(k=>[k,repo.loadModule(fixture.rid,k,null)])));
  const credit=s=>({money:s.wallet.res['-59']??0,daily:s.wallet.res['-61']??0,total:s.recharge.total_yuan,six:s.recharge.six_time,hundred:s.recharge.hundred_time,days:s.welfare.chargeDays});
  const report={passed:false,cold,checks:[],errors:[],resources:[],packets:[],pages:[]},recv=JSON.parse(await fs.readFile(path.join(__dirname,'../data/protocol/recv.json'),'utf8'));
  const browser=await chromium.launch({headless:true}),page=await browser.newPage({viewport:{width:900,height:1100}});
  page.on('pageerror',e=>report.errors.push(e.stack||e.message));page.on('requestfailed',r=>report.resources.push(r.url()));page.on('response',r=>{if(r.status()>=400)report.resources.push(r.url());});
  page.on('websocket',ws=>{assert.equal(new URL(ws.url()).port,process.env.WS_PORT);ws.on('framereceived',f=>{if(typeof f.payload==='string')return;const b=Buffer.from(f.payload),cmd=b.readUInt16LE(4);if([10010,10110,12302,17021,19002,19076,19077].includes(cmd))report.packets.push({cmd,data:decode(recv[cmd],new ByteReader(b.subarray(6)))});});});
  const wait=async(start,cmd,predicate=()=>true)=>{for(let i=0;i<400;i++){const p=report.packets.slice(start).find(v=>v.cmd===cmd&&predicate(v.data));if(p)return p.data;await page.waitForTimeout(50);}throw Error('Missing '+cmd);};
  const send=async(cmd,args={})=>{const start=report.packets.length;await page.evaluate(([cmd,args])=>NetMgr.gInst().sendMsg(cmd,args),[cmd,args]);return wait(start,cmd,data=>cmd!==19076||data.activity_id===args.activity_id);};
  const closePopup=async()=>{for(let i=0;i<4;i++){await page.waitForTimeout(100);await page.evaluate(()=>{const v=ViewMgr.gInst().getViewByName(ViewConst.backpackGetAwardTipsUi);if(v?.visible)v.closeGetAwardUi();});}};
  const close=async()=>{await closePopup();await page.evaluate(()=>ViewMgr.gInst().closeExceptPointView({[ViewConst.mainUpUi]:true}));};
  const setTime=async time=>{assert.match((await send(10110,{cmd:'设服务器时间 '+time})).msg,/已设/);await send(10010);return send(19002);};
  const open=async term=>{
    await close();const directory=await setTime(term.probeTime??term.start_time+3600),info=await send(19076,{activity_id:term.activity_id}),e=Number(term.entrance)||1;assert.equal(info.status,1);assert.equal(info.unique_id,term.id);
    const slot=e===2?6:5;assert.ok(directory.activity_list.some(r=>r.activity_id===term.activity_id&&r.entrance===e));
    await page.waitForFunction(([e,id])=>ArtifactOfferNative.rows(e).some(r=>r.activity_id===id)&&SwingGiftCtrl.gInst().getCurlModel().scmd19076Data?.activity_id===id,[e,term.activity_id]);
    await page.evaluate(([e,slot])=>{const c=e===1?SwingGiftCtrl:e===2?MidAutumnActivityCtrl:PropitiousActivityCtrl;c.gInst().selectTab(slot);},[e,slot]);
    await page.waitForFunction(([e,slot,id])=>{const v=ViewMgr.gInst().getViewByName(e===1?ViewConst.swingGiftMainUi:e===2?ViewConst.midAutumnActivityUi:ViewConst.propitiousActivityMainUi),p=v?.m_pageGroup?.[slot];if(!p?.itemList?.length||SwingGiftCtrl.gInst().getCurlModel().scmd19076Data?.activity_id!==id)return false;globalThis.__offerPage=p;return true;},[e,slot,term.activity_id]);
    await page.waitForFunction(expected=>__offerPage.buyBtn.label===expected||__offerPage.buyBtn.label==='已购买',offer(term).price*10+'元宝');
    await page.waitForFunction(()=>__offerPage.itemList.every(r=>{const i=r.item?.getChildByName('itemGroup')?.getChildByName('upGroup')?.getChildByName('iconImg');return i?.visible&&!!i.texture;}));
    const visible=await page.evaluate(()=>({id:SwingGiftCtrl.gInst().getCurlModel().scmd19076Data.activity_id,price:__offerPage.buyBtn.label,origin:__offerPage.priceLab2.text,count:__offerPage.numLab.text,items:__offerPage.itemList.length}));
    assert.equal(visible.origin,'价值 : '+offer(term).origin*10+'元宝');assert.equal(visible.items,info.list[0].items.length);report.pages.push({term:term.id,entrance:e,slot,...visible});return info;
  };
  let clockChanged=false;
  try{
    await page.goto(rt.origin+'/index.html');await page.waitForFunction(()=>globalThis.LoginCtrl?.gLoginCtrl?.m_sltPoy);await page.evaluate(account=>LoginCtrl.gInst().startLogin(account),fixture.account);await page.waitForFunction(()=>!!LoginCtrl.gInst().m_curSelectServerData);await page.evaluate(()=>LoginCtrl.gInst().connectServer());await page.waitForFunction(()=>!!RoleCtrl.gInst().getRoleInfo()&&HangupCtrl.gInst().m_curStageId>0,null,{timeout:120000});await close();clockChanged=true;
    if(cold){
      const term=chosen.at(-1);await setTime(term.start_time+3600);assert.deepEqual(state(),fixture.final);const info=await open(term),o=offer(term);assert.equal(info.list[0].buy_times,fixture.final.artifactOffers.terms[term.id].bought[o.sku]);
      const before=state();assert.equal((await send(12302,{type:0,reward_id:o.sku})).res,0);assert.deepEqual(state(),before);await page.screenshot({path:path.join(output,'cold-native.png')});report.checks.push('Actual server stop/start on same SQLite preserves every original term count and exact wallet/bag/credit; original last page restores bought state and rejects repeat');
    }else{
      const bought=new Set();
      for(const term of chosen){
        const info=await open(term),o=offer(term),already=state().artifactOffers?.terms[term.id]?.bought[o.sku]??0;await page.waitForTimeout(term.rules2?900:300);
        if(term===chosen[0]){
          assert.equal(o.price,328);const balance=state().wallet.res['-3'];await send(10110,{cmd:'获得非绑元宝 '+(1280-balance)});
          await page.waitForFunction(()=>Number(RoleCtrl.gInst().getRoleInfo().gold)===1280);
          const before=state(),start=report.packets.length,point=await page.evaluate(()=>{const b=__offerPage.buyBtn,r=b.getTransformedBounds(b.stage),c=document.querySelector('canvas').getBoundingClientRect();return{x:c.left+(r.x+r.width/2)*c.width/b.stage.stageWidth,y:c.top+(r.y+r.height/2)*c.height/b.stage.stageHeight};});
          await page.mouse.click(point.x,point.y);await page.waitForTimeout(500);assert.equal(report.packets.slice(start).some(p=>p.cmd===12302),false);assert.deepEqual(state(),before);
          assert.equal(await page.evaluate(()=>ArtifactOfferNative.price(1501)),328);await send(10110,{cmd:'获得非绑元宝 '+(1000000-1280)});await page.waitForFunction(()=>Number(RoleCtrl.gInst().getRoleInfo().gold)===1000000);
          report.checks.push('Real mouse with1280 gold cannot send12302 for historical3280 offer; original term price controls client balance check');
        }
        await page.screenshot({path:path.join(output,'native-term-'+term.id+'.png')});
        if(already)continue;
        const iterations=term===chosen.at(-1)?o.limit:1;
        for(let i=0;i<iterations;i++){
          const before=state(),start=report.packets.length,point=await page.evaluate(()=>{const b=__offerPage.buyBtn,r=b.getTransformedBounds(b.stage),c=document.querySelector('canvas').getBoundingClientRect();return{x:c.left+(r.x+r.width/2)*c.width/b.stage.stageWidth,y:c.top+(r.y+r.height/2)*c.height/b.stage.stageHeight};});assert.ok(point.x>0&&point.x<900&&point.y>0&&point.y<1100);
          await page.mouse.click(point.x,point.y);assert.equal((await wait(start,12302)).res,1);const popup=await wait(start,17021);assert.deepEqual(await wait(start,19077),{res:1,msg:'',charge_id:o.sku,buy_times:i+1});
          const expected=Object.values(data.record('activity_data','3',o.awardId).award).map(d=>({base_id:d.base_id,num:d.num})).sort((a,b)=>a.base_id-b.base_id);assert.deepEqual([...popup.list].sort((a,b)=>a.base_id-b.base_id),expected);
          const after=state();assert.equal(after.wallet.res['-3']-before.wallet.res['-3'],-o.price*10+expected.filter(d=>d.base_id===2).reduce((n,d)=>n+d.num,0));assert.deepEqual(credit(after),credit(before));
          await page.waitForFunction(([count,limit])=>__offerPage.numLab.text==='限购 : '+count+'/'+limit&&(__offerPage.buyBtn.enabled===(count<limit)),[i+1,o.limit]);await closePopup();fixture.purchases.push({term:term.id,sku:o.sku});bought.add(o.sku);
        }
        if(o.limit===1){const before=state();assert.equal((await send(12302,{type:0,reward_id:o.sku})).res,0);assert.deepEqual(state(),before);}
      }
      assert.equal(bought.size,1);fixture.final=state();await fs.writeFile(fixtureFile,JSON.stringify(fixture));report.checks.push('Original artifact offers bought by real mouse through19076; all three containers and four activity IDs exercised','Original3280/1280 gold prices, full awards, no cash credit and native quota refresh verified');
    }
    await close();await setTime(terms.at(-1).end_time+1);for(const id of [2601,2602,2603,2604])assert.equal((await send(19076,{activity_id:id})).status,0);const before=state();assert.equal((await send(12302,{type:0,reward_id:1501})).res,0);assert.deepEqual(state(),before);
    const stale=report.packets.length;await page.evaluate(()=>RechargeCtrl.gInst().rechargeMoney(1501));await page.waitForTimeout(500);assert.equal(report.packets.slice(stale).some(p=>p.cmd===12302),false);assert.deepEqual(state(),before);
    report.checks.push('Final original end+1 closes all four artifact activity IDs, rejects server payment and stale native price precheck');assert.deepEqual(report.errors,[]);assert.deepEqual(report.resources,[]);report.passed=true;
  }catch(e){report.error=e.stack||String(e);report.runtime=await page.evaluate(()=>({now:NetMgr.gInst().getTime(),info:SwingGiftCtrl.gInst().getCurlModel().scmd19076Data,rows:[1,2,3].map(e=>ArtifactOfferNative.rows(e))})).catch(()=>null);process.exitCode=1;await page.screenshot({path:path.join(output,'failure.png')}).catch(()=>{});}
  finally{if(clockChanged)try{assert.match((await send(10110,{cmd:'恢复服务器时间'})).msg,/恢复/);report.clockRestored=true;}catch(e){report.clockError=String(e);report.passed=false;process.exitCode=1;}await fs.writeFile(path.join(output,'report.json'),JSON.stringify(report,(_k,v)=>typeof v==='bigint'?String(v):v,2));await browser.close();}
  console.log(JSON.stringify({output,passed:report.passed,checks:report.checks,error:report.error,clockError:report.clockError}));
}
main().catch(e=>{console.error(e);process.exitCode=1;});
