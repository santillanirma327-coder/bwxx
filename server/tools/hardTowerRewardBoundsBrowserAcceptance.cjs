// Real signed inventory boundary, malformed SQL refusal, native claim and cold persistence.
'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path');
const {chromium,settings}=require('./browserRuntime.cjs');
async function main(){
  const rt=settings(),cold=process.argv.includes('--cold');assert.equal(rt.origin,'http://127.0.0.1:21250');assert.equal(process.env.WS_PORT,'21251');assert.ok(rt.dbFile.split(path.sep).includes('hard-tower-reward-bounds'));
  const {Db}=await import('../src/db/db.ts'),{Repo}=await import('../src/db/repo.ts'),{Player}=await import('../src/game/player.ts');
  const {createHero}=await import('../src/game/modules/hero.ts'),{ByteReader,decode}=await import('../src/net/codec.ts');
  const output=path.join(rt.outputRoot,'bounds-browser-'+Date.now()),fixtureFile=path.join(rt.outputRoot,'fixture.json');await fs.mkdir(output,{recursive:true});
  const dbCall=fn=>{const db=new Db(rt.dbFile);try{return fn(new Repo(db));}finally{db.close();}};
  const fixture=cold?JSON.parse(await fs.readFile(fixtureFile,'utf8')):dbCall(repo=>{
    const account='hard_bounds_'+Date.now(),a=repo.findOrCreateAccount({account,zoneId:1}),p=new Player(repo,repo.createRole({accountId:a.id,zoneId:1,name:'困难奖励界',lev:200,career:0,sex:1,realm:0,gold:0}));
    p.set('wallet',{res:{'-3':600}});p.set('hero',{heroes:[createHero(105010,1,160,10)],next_id:2,max_num:100,buy_count:0});p.set('formation',{pos:{1:1}});
    p.set('rgman',{hard_pass:20,day:new Date(Date.now()+28800000).toISOString().slice(0,10),free_used:2,buy:0,buy_used:0,draws:[10],emb:{44:{1:1}},metadata:{keep:7}});p.set('bag',{items:[{id:1000,base_id:1000151,num:2147483147,bind:1}],next_id:1001});assert.ok(p.flush(true));
    const overflowAccount=account+'_overflow',oa=repo.findOrCreateAccount({account:overflowAccount,zoneId:1}),op=new Player(repo,repo.createRole({accountId:oa.id,zoneId:1,name:'困难数量超限',lev:200,career:0,sex:1,realm:0,gold:0}));for(const key of ['wallet','hero','formation','rgman','bag'])op.set(key,structuredClone(p.read(key)));op.read('bag').items[0].num++;op.markDirty('bag');assert.ok(op.flush(true));return{account,rid:p.rid,overflowAccount,overflowRid:op.rid};
  });
  const stateFor=rid=>dbCall(repo=>Object.fromEntries(['wallet','rgman','bag'].map(key=>[key,repo.loadModule(rid,key,null)]))),state=()=>stateFor(fixture.rid);
  const recv=JSON.parse(await fs.readFile(path.join(__dirname,'../data/protocol/recv.json'))),report={passed:false,cold,checks:[],packets:[],errors:[],nativeErrors:[],failedRequests:[]};
  const browser=await chromium.launch({headless:true});let page;
  const wait=async(start,cmd)=>{for(let n=0;n<400;n++){const p=report.packets.slice(start).find(p=>p.cmd===cmd);if(p)return p.data;await page.waitForTimeout(50);}throw Error('Missing '+cmd);};
  const mouse=async(view,key)=>{const point=await page.evaluate(([view,key])=>{const button=view==='claim'?(()=>{const list=ViewMgr.gInst().getViewByName(ViewConst.ggzjPassAwardUi).guildList;for(let n=0;n<list.numChildren;n++){const row=list.getChildAt(n);if(row.info?.id===20)return row.getBtn;}throw Error('Missing milestone20 renderer');})():ViewMgr.gInst().getViewByName(ViewConst[view])[key];if(!button?.stage||!button.visible||!button.touchEnabled)throw Error('Native button unavailable '+view+'/'+key);
    const stage=button.stage,b=button.getTransformedBounds(stage),c=document.querySelector('canvas').getBoundingClientRect(),x=b.x+b.width/2,y=b.y+b.height/2;let hit=stage.$hitTest(x,y);while(hit&&hit!==button)hit=hit.parent;if(hit!==button)throw Error('Native button obscured '+key);
    return{x:c.left+x*c.width/stage.stageWidth,y:c.top+y*c.height/stage.stageHeight};},[view,key]);await page.mouse.click(point.x,point.y);};
  const shot=async name=>{await page.waitForTimeout(1200);await page.evaluate(()=>ViewMgr.gInst().closeExceptPointView({[ViewConst.mainUpUi]:true,[ViewConst.runningManUi]:true,[ViewConst.ggzjPassAwardUi]:true}));await page.screenshot({path:path.join(output,name+'.png')});};
  const panel=()=>page.evaluate(()=>{const v=ViewMgr.gInst().getViewByName(ViewConst.runningManUi);return{hard:v._isHard,free:v.cp5.text,buy:v.cp6.text,info:{fTime:v._zjInfo.fTime,bTime:v._zjInfo.bTime,buyLeft:v._zjInfo.buyLeft,gold:v._zjInfo.gold}};});
  try{
    page=await browser.newPage({viewport:{width:900,height:1100}});
    page.on('pageerror',e=>report.errors.push(e.stack||e.message));page.on('requestfailed',r=>report.failedRequests.push({url:r.url(),error:r.failure()?.errorText}));page.on('response',r=>{if(r.status()>=400)report.failedRequests.push({url:r.url(),status:r.status()});});
    page.on('websocket',ws=>{assert.equal(new URL(ws.url()).port,process.env.WS_PORT);ws.on('framereceived',f=>{if(typeof f.payload==='string')return;const b=Buffer.from(f.payload),cmd=b.readUInt16LE(4);if([10006,11301,11306,11307,11308,17000,17021].includes(cmd))report.packets.push({cmd,data:decode(recv[cmd],new ByteReader(b.subarray(6)))});});});
    const login=async account=>{
    await page.goto(rt.origin+'/index.html');await page.waitForFunction(()=>globalThis.LoginCtrl?.gLoginCtrl?.m_sltPoy);await page.evaluate(a=>LoginCtrl.gInst().startLogin(a),account);await page.waitForFunction(()=>!!LoginCtrl.gInst().m_curSelectServerData);await page.evaluate(()=>LoginCtrl.gInst().connectServer());
    await page.waitForFunction(()=>!!RoleCtrl.gInst().getRoleInfo()&&HangupCtrl.gInst().m_curStageId>0,null,{timeout:120000});await page.waitForTimeout(1200);
    };
    const openTower=async()=>{
    await page.evaluate(()=>{globalThis.__purchaseErrors=[];const net=NetMgr.gInst(),dispatch=net.dispatchEvent;net.dispatchEvent=function(){try{return dispatch.apply(this,arguments);}catch(e){__purchaseErrors.push(e.stack||String(e));throw e;}};ViewMgr.gInst().closeExceptPointView({[ViewConst.mainUpUi]:true});DailyDungeonCtrl.gInst().openRunManUi(0,true,1);});
    await page.waitForFunction(()=>ViewMgr.gInst().getViewByName(ViewConst.runningManUi)?._zjInfo?.type===1);
    };
    const openClaims=async()=>{await mouse('runningManUi','previewAwardBtn');await page.waitForFunction(()=>ViewMgr.gInst().getViewByName(ViewConst.ggzjPassAwardUi)?.guildList?.numChildren>0);await page.waitForTimeout(450);};
    const material=()=>state().bag?.items?.filter(row=>row.base_id===1000151).reduce((sum,row)=>sum+row.num,0)??0;
    if(!cold){
      await login(fixture.overflowAccount);await openTower();await openClaims();
      const before=stateFor(fixture.overflowRid),start=report.packets.length;await mouse('claim','getBtn');const denied=await wait(start,11308);assert.equal(denied.res,0);await page.waitForTimeout(300);assert.deepEqual(stateFor(fixture.overflowRid),before);assert.ok(!report.packets.slice(start).some(p=>p.cmd===17021));await shot('warm-overflow-real-claim-refused');report.nativeErrors.push(...await page.evaluate(()=>__purchaseErrors));
      report.checks.push('Original milestone20 mouse refuses material2147483148 +500 over signed int32, preserving SQL, claim and rewards');
    }
    await login(fixture.account);await openTower();await shot(cold?'cold-max-persisted':'warm-boundary-ready');
    if(!cold){
      await openClaims();const savedBag=JSON.stringify(state().bag),badBag=JSON.stringify({...state().bag,items:[{id:1000,base_id:1000151,num:-1,bind:1}]});
      const writeBag=value=>dbCall(repo=>repo.db.run('UPDATE role_module SET data=? WHERE rid=? AND module=?',value,fixture.rid,'bag'));writeBag(badBag);
      const before=state(),badStart=report.packets.length;await mouse('claim','getBtn');const refused=await wait(badStart,11308);assert.equal(refused.res,0);assert.match(refused.msg,/存档异常/);assert.deepEqual(state(),before);assert.ok(!report.packets.slice(badStart).some(p=>p.cmd===17021));await shot('warm-malformed-sql-bag-refused');writeBag(savedBag);
      const start=report.packets.length;await mouse('claim','getBtn');assert.equal((await wait(start,11308)).res,1);await page.waitForTimeout(500);assert.equal(material(),2147483647);assert.deepEqual(state().rgman.draws,[10,20]);
      const bagPacket=report.packets.slice(start).find(p=>p.cmd===17000&&p.data.items?.some(i=>i.id===1000&&i.quantity===2147483647));assert.ok(bagPacket,'Real R17000 must retain exact signed maximum quantity');await shot('warm-exact-max-real-claim');
      fixture.expected=state();await fs.writeFile(fixtureFile,JSON.stringify(fixture,null,2));report.checks.push('Warm SQL negative stack cannot hide behind healthy cache; repair original mouse claim grants exactly500 to2147483647 and actual R17000 retains exact maximum');
    }else{
      const before=state();assert.deepEqual(before,fixture.expected);assert.equal(material(),2147483647);assert.equal(before.wallet.res['-3'],600);await openClaims();
      assert.equal(await page.evaluate(()=>RgManCtrl.gInst()._ggzjInfo.passList.find(row=>row.id===20).status),3);await shot('cold-max-and-claimed20');
      const start=report.packets.length;await page.evaluate(()=>RgManCtrl.gInst().cs11308(1,20));assert.equal((await wait(start,11308)).res,0);assert.deepEqual(state(),before);assert.equal(material(),2147483647);report.checks.push('Same-role stopped/restarted server keeps exact maximum2147483647,600 gold and claims10/20; original controller repeat grants nothing');
    }
    report.nativeErrors.push(...await page.evaluate(()=>__purchaseErrors));const failures=[];
    for(const f of report.failedRequests){if(f.error==='net::ERR_ABORTED'&&/\.(m4a|mp3|ogg)$/i.test(new URL(f.url).pathname)){const r=await fetch(f.url);assert.equal(r.status,200);assert.match(r.headers.get('content-type')??'',/^audio\//);assert.ok((await r.arrayBuffer()).byteLength>0);}else failures.push(f);}report.failedRequests=failures;
    assert.deepEqual(report.errors,[]);assert.deepEqual(report.nativeErrors,[]);assert.deepEqual(report.failedRequests,[]);report.passed=true;
  }catch(e){report.fatal=e.stack||String(e);if(page){report.panel=await panel().catch(()=>null);await page.screenshot({path:path.join(output,'failure.png')});}throw e;}finally{await fs.writeFile(path.join(output,'report.json'),JSON.stringify(report,(_key,value)=>typeof value==='bigint'?value.toString():value,2));await browser.close();}
  console.log(JSON.stringify({passed:true,cold,output,checks:report.checks},null,2));
}
main().catch(e=>{console.error(e);process.exitCode=1;});
