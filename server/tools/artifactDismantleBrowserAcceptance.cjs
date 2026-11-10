// Original recycle list, mouse selection/preview/confirmation, then true same-database cold recovery.
'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path');
const {chromium,settings}=require('./browserRuntime.cjs');
async function main(){
  const rt=settings(),cold=process.argv.includes('--cold'),ID=13020010,SPARE=500000000+ID;
  assert.equal(rt.origin,'http://127.0.0.1:21290');assert.equal(process.env.WS_PORT,'21291');assert.ok(rt.dbFile.split(path.sep).includes('artifact-dismantle'));
  const {Db}=await import('../src/db/db.ts'),{Repo}=await import('../src/db/repo.ts'),{Player}=await import('../src/game/player.ts');
  const {createHero}=await import('../src/game/modules/hero.ts'),{ByteReader,decode}=await import('../src/net/codec.ts');
  const output=path.join(rt.outputRoot,'dismantle-browser-'+Date.now()),fixtureFile=path.join(rt.outputRoot,'fixture.json');await fs.mkdir(output,{recursive:true});
  const dbCall=fn=>{const db=new Db(rt.dbFile);try{return fn(new Repo(db));}finally{db.close();}};
  const fixture=cold?JSON.parse(await fs.readFile(fixtureFile,'utf8')):dbCall(repo=>{
    const account='artifact_dismantle_'+Date.now(),a=repo.findOrCreateAccount({account,zoneId:1}),p=new Player(repo,repo.createRole({accountId:a.id,zoneId:1,name:'神器原生回收',lev:220,career:0,sex:1,realm:0,gold:0}));
    p.set('hero',{heroes:[createHero(105010,1,100,6)],next_id:2,max_num:100,buy_count:0});p.set('formation',{pos:{1:1}});p.set('wallet',{res:{'-3':600}});
    p.set('artifact',{owned:{[ID]:3,13030010:1,13040010:1,13040020:1},equips:{1:{id:13040010,help_id:13040020,lev:8,star:3,change_lev:1}},progress:{[ID]:{lev:8,star:2}},handbook:{1:true},metadata:{keep:7}});
    p.set('bag',{items:[{id:1000,base_id:ID,num:3,bind:1},{id:1001,base_id:13030010,num:1,bind:1},{id:1002,base_id:13040010,num:1,bind:1},{id:1003,base_id:13040020,num:1,bind:1}],next_id:1004});assert.ok(p.flush(true));return{account,rid:p.rid};
  });
  const state=()=>dbCall(repo=>Object.fromEntries(['artifact','bag','wallet'].map(key=>[key,repo.loadModule(fixture.rid,key,null)])));
  const raw=()=>dbCall(repo=>repo.db.get("SELECT data FROM role_module WHERE rid=? AND module='artifact'",fixture.rid).data);
  const write=value=>dbCall(repo=>repo.db.run("UPDATE role_module SET data=? WHERE rid=? AND module='artifact'",value,fixture.rid));
  const recv=JSON.parse(await fs.readFile(path.join(__dirname,'../data/protocol/recv.json'))),report={passed:false,cold,checks:[],packets:[],requests:[],errors:[],nativeErrors:[],failedRequests:[]};
  const browser=await chromium.launch({headless:true});let page;
  const wait=async(start,cmd)=>{for(let n=0;n<400;n++){const p=report.packets.slice(start).find(p=>p.cmd===cmd);if(p)return p.data;await page.waitForTimeout(50);}throw Error('Missing '+cmd);};
  const shot=async name=>{await page.waitForTimeout(600);await page.screenshot({path:path.join(output,name+'.png')});};
  const click=async(view,key,id)=>{
    await page.waitForTimeout(400);const point=await page.evaluate(({view,key,id})=>{
      const v=ViewMgr.gInst().getViewByName(ViewConst[view]);let button=v?.[key];
      if(id!==undefined){button=null;for(let n=0;n<v.cp14.numChildren;n++){const row=v.cp14.getChildAt(n);if(row.data?.id===id){button=row.cp1;break;}}}
      if(!button?.stage||!button.visible)throw Error('Native target unavailable '+view+'/'+key+'/'+id);
      const stage=button.stage,b=button.getTransformedBounds(stage),c=document.querySelector('canvas').getBoundingClientRect(),x=b.x+b.width/2,y=b.y+b.height/2;
      let hit=stage.$hitTest(x,y);while(hit&&hit!==button)hit=hit.parent;if(hit!==button)throw Error('Native target obscured '+view+'/'+key+'/'+id);
      return{x:c.left+x*c.width/stage.stageWidth,y:c.top+y*c.height/stage.stageHeight};
    },{view,key,id});await page.mouse.click(point.x,point.y);
  };
  const visibleRows=()=>page.evaluate(()=>ViewMgr.gInst().getViewByName(ViewConst.gAResUi).listCol.source.map(row=>({id:row.id,base_id:row.base_id,lev:row.strengLev,star:row.starLev})));
  const select=async id=>{
    await page.waitForFunction(()=>!ViewMgr.gInst().viewIsVisible(ViewConst.gAResRewUi)&&!ViewMgr.gInst().viewIsVisible(ViewConst.backpackGetAwardTipsUi));
    await click('gAResUi','row',id);await page.waitForFunction(id=>GACtrl.gInst().rslvLs.includes(id),id);
    await click('gAResUi','cp16');await page.waitForFunction(()=>ViewMgr.gInst().getViewByName(ViewConst.gAResRewUi)?.visible&&ViewMgr.gInst().getViewByName(ViewConst.gAResRewUi)?.listCol?.length>0);
    return page.evaluate(()=>ViewMgr.gInst().getViewByName(ViewConst.gAResRewUi).listCol.source.map(row=>({base_id:row.base_id,quantity:row.quantity})).sort((a,b)=>a.base_id-b.base_id));
  };
  const closeGain=async()=>{
    await page.waitForTimeout(700);if(await page.evaluate(()=>ViewMgr.gInst().viewIsVisible(ViewConst.backpackGetAwardTipsUi))){
      await page.evaluate(()=>ViewMgr.gInst().getViewByName(ViewConst.backpackGetAwardTipsUi).group.dispatchEventWith(egret.TouchEvent.TOUCH_TAP,true));
      await page.waitForFunction(()=>!ViewMgr.gInst().viewIsVisible(ViewConst.backpackGetAwardTipsUi));
    }
  };
  const confirm=async()=>{const start=report.packets.length;await click('gAResRewUi','cp3');return wait(start,31305);};
  const qty=(s,id)=>s.bag.items.filter(item=>item.base_id===id).reduce((n,item)=>n+item.num,0);
  const checkClient=async iron=>{
    await page.waitForFunction(iron=>{const role=RoleCtrl.gInst().getRoleInfo();return role.attr_assets_ancient_iron===iron&&role.knife_stone===5600&&role.gold===600&&PropsCtrl.gInst().findGoodsNum(1000260)===30;},iron);
    report.checks.push('Original client RoleInfo and bag show exact iron'+iron+',5600 stones,30 souls and600 gold');
  };
  try{
    page=await browser.newPage({viewport:{width:900,height:1100}});
    page.on('pageerror',e=>report.errors.push(e.stack||e.message));page.on('requestfailed',r=>report.failedRequests.push({url:r.url(),error:r.failure()?.errorText}));page.on('response',r=>{if(r.status()>=400)report.failedRequests.push({url:r.url(),status:r.status()});});
    page.on('websocket',ws=>{assert.equal(new URL(ws.url()).port,process.env.WS_PORT);ws.on('framesent',f=>{if(typeof f.payload!=='string')report.requests.push(Buffer.from(f.payload).readUInt16LE(4));});ws.on('framereceived',f=>{if(typeof f.payload==='string')return;const b=Buffer.from(f.payload),cmd=b.readUInt16LE(4);if([31305,17000,17021].includes(cmd))report.packets.push({cmd,data:decode(recv[cmd],new ByteReader(b.subarray(6)))});});});
    await page.goto(rt.origin+'/index.html');await page.waitForFunction(()=>globalThis.LoginCtrl?.gLoginCtrl?.m_sltPoy);await page.evaluate(a=>LoginCtrl.gInst().startLogin(a),fixture.account);await page.waitForFunction(()=>!!LoginCtrl.gInst().m_curSelectServerData);await page.evaluate(()=>LoginCtrl.gInst().connectServer());
    await page.waitForFunction(()=>!!RoleCtrl.gInst().getRoleInfo()&&HangupCtrl.gInst().m_curStageId>0,null,{timeout:120000});
    await page.evaluate(()=>{globalThis.__dismantleErrors=[];const net=NetMgr.gInst(),dispatch=net.dispatchEvent;net.dispatchEvent=function(){try{return dispatch.apply(this,arguments);}catch(e){__dismantleErrors.push(e.stack||String(e));throw e;}};GACtrl.gInst().send31301();});
    await page.waitForFunction(()=>GACtrl.gInst().getIdByPos(1)===13040010&&GACtrl.gInst().checkIsXz(13040020));
    await page.evaluate(()=>{ViewMgr.gInst().closeExceptPointView({[ViewConst.mainUpUi]:true});GACtrl.gInst().showGAResUi(GAConst.EUiT.ui0,1);});
    await page.waitForFunction(()=>ViewMgr.gInst().getViewByName(ViewConst.gAResUi)?.visible&&ViewMgr.gInst().getViewByName(ViewConst.gAResUi)?.listCol?.length>0);await shot(cold?'cold-original-inventory':'warm-original-inventory');
    const rows=await visibleRows();assert.ok(!rows.some(row=>[13040010,13040020].includes(row.id)),'Equipped and assist primary must stay outside the recycle list');
    if(!cold){
      assert.ok(rows.some(row=>row.id===SPARE));assert.deepEqual(await select(ID),[{base_id:62,quantity:480},{base_id:63,quantity:5600},{base_id:1000260,quantity:30}]);await shot('warm-original-trained-preview');
      const original=raw();write('{broken');const before=state(),start=report.packets.length;assert.equal((await confirm()).res,0);await page.waitForTimeout(350);assert.deepEqual(state(),before);assert.equal(raw(),'{broken');assert.ok(!report.packets.slice(start).some(p=>p.cmd===17021));await shot('warm-bad-sql-confirm-refused');write(original);
      await click('gAResUi','cp16');await page.waitForFunction(()=>ViewMgr.gInst().viewIsVisible(ViewConst.gAResRewUi));assert.equal((await confirm()).res,1);await closeGain();
      let s=state();assert.equal(s.artifact.owned[ID],2);assert.equal(qty(s,ID),2);assert.equal(s.wallet.res['-80'],480);assert.equal(s.wallet.res['-77'],5600);assert.equal(qty(s,1000260),30);assert.equal(qty(s,14020010),0);assert.equal(s.wallet.res['-3'],600);assert.equal(s.artifact.progress[ID],undefined);await shot('warm-trained-refund-and-plain-remainder');
      report.checks.push('Real original list excludes equipped/assist; actual selection and preview show480 iron/5600 stones/30 souls; corrupt SQL mouse confirm refuses, repair retries with exact refund, no gold fee/fragments or mirrored copies');
      assert.deepEqual(await select(SPARE),[{base_id:62,quantity:120}]);assert.equal((await confirm()).res,1);await closeGain();s=state();assert.equal(s.artifact.owned[ID],1);assert.equal(qty(s,ID),1);assert.equal(s.wallet.res['-80'],600);assert.equal(qty(s,1000260),30);await shot('warm-spare-one-copy-refund');
      await checkClient(600);fixture.expected=s;await fs.writeFile(fixtureFile,JSON.stringify(fixture,null,2));report.checks.push('Real spare-row mouse recycles exactly one untrained copy for120 iron, retaining the remaining primary and its plain progress');
    }else{
      assert.deepEqual(state(),fixture.expected);assert.deepEqual(rows.find(row=>row.id===ID),{id:ID,base_id:ID,lev:1,star:0});assert.ok(!rows.some(row=>row.id===SPARE));
      assert.deepEqual(await select(ID),[{base_id:62,quantity:120}]);assert.equal((await confirm()).res,1);await closeGain();let s=state();assert.equal(qty(s,ID),0);assert.equal(s.artifact.owned[ID],0);assert.equal(s.wallet.res['-80'],720);assert.ok(!(await visibleRows()).some(row=>row.base_id===ID));
      const before=state(),start=report.packets.length;await page.evaluate(id=>NetMgr.gInst().sendMsg(31305,{list:[{id}]}),ID);assert.equal((await wait(start,31305)).res,0);assert.deepEqual(state(),before);
      assert.deepEqual(await select(13030010),[{base_id:62,quantity:720}]);assert.equal((await confirm()).res,1);await closeGain();s=state();assert.equal(s.wallet.res['-80'],1440);assert.equal(s.wallet.res['-77'],5600);assert.equal(s.wallet.res['-3'],600);assert.equal(qty(s,1000260),30);assert.deepEqual(await visibleRows(),[]);assert.deepEqual(s.artifact.equips,fixture.expected.artifact.equips);assert.deepEqual(s.artifact.handbook,{1:true});await shot('cold-consumed-all-recyclable-items');
      await checkClient(1440);report.checks.push('True stopped/restarted same-role client retains inventory/progress/refunds; actual blue and purple buttons grant original120/720, exhausted retry refuses, native list empties while equipped/assist and handbook stay intact');
    }
    report.nativeErrors.push(...await page.evaluate(()=>__dismantleErrors));const failures=[];
    for(const f of report.failedRequests){if(f.error==='net::ERR_ABORTED'&&/\.(m4a|mp3|ogg)$/i.test(new URL(f.url).pathname)){const r=await fetch(f.url);assert.equal(r.status,200);assert.match(r.headers.get('content-type')??'',/^audio\//);assert.ok((await r.arrayBuffer()).byteLength>0);}else failures.push(f);}report.failedRequests=failures;
    assert.ok(report.requests.includes(31305));assert.equal(dbCall(repo=>repo.db.get('PRAGMA integrity_check').integrity_check),'ok');assert.deepEqual(report.errors,[]);assert.deepEqual(report.nativeErrors,[]);assert.deepEqual(report.failedRequests,[]);report.passed=true;
  }catch(e){report.fatal=e.stack||String(e);if(page){report.rows=await visibleRows().catch(()=>null);await page.screenshot({path:path.join(output,'failure.png')});}throw e;}
  finally{await fs.writeFile(path.join(output,'report.json'),JSON.stringify(report,null,2));await browser.close();}
  console.log(JSON.stringify({passed:true,cold,output,checks:report.checks},null,2));
}
main().catch(e=>{console.error(e);process.exitCode=1;});
