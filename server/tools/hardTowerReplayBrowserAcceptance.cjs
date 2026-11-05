// Original hard tower replay source refusal, real two-scene playback and same-role cold persistence.
'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path');
const {chromium,settings}=require('./browserRuntime.cjs');
async function main(){
  const rt=settings(),cold=process.argv.includes('--cold');assert.equal(rt.origin,'http://127.0.0.1:21240');assert.equal(process.env.WS_PORT,'21241');assert.ok(rt.dbFile.split(path.sep).includes('hard-tower-replay-authority'));
  const {Db}=await import('../src/db/db.ts'),{Repo}=await import('../src/db/repo.ts'),{Player}=await import('../src/game/player.ts');
  const {createHero}=await import('../src/game/modules/hero.ts'),{ByteReader,decode}=await import('../src/net/codec.ts');
  const output=path.join(rt.outputRoot,'replay-browser-'+Date.now()),fixtureFile=path.join(rt.outputRoot,'fixture.json');await fs.mkdir(output,{recursive:true});
  const dbCall=fn=>{const db=new Db(rt.dbFile);try{return fn(new Repo(db));}finally{db.close();}};
  const fixture=cold?JSON.parse(await fs.readFile(fixtureFile,'utf8')):dbCall(repo=>{
    const account='hard_replay_'+Date.now(),a=repo.findOrCreateAccount({account,zoneId:1}),p=new Player(repo,repo.createRole({accountId:a.id,zoneId:1,name:'困难战报源',lev:200,career:0,sex:1,realm:0,gold:0}));
    p.set('wallet',{res:{'-3':600}});p.set('hero',{heroes:[createHero(105010,1,1,1),createHero(105020,2,1,1)],next_id:3,max_num:100,buy_count:0});p.set('formation',{pos:{1:1}});
    p.set('rgman',{hard_pass:20,day:new Date(Date.now()+28800000).toISOString().slice(0,10),free_used:2,buy:0,buy_used:0,draws:[20],emb:{44:{1:1},45:{2:2}},metadata:{keep:7}});assert.ok(p.flush(true));return{account,rid:p.rid};
  });
  const state=()=>dbCall(repo=>Object.fromEntries(['wallet','rgman','bag'].map(key=>[key,repo.loadModule(fixture.rid,key,null)])));
  const raw=()=>dbCall(repo=>repo.db.get('SELECT data FROM role_module WHERE rid=? AND module=?',fixture.rid,'rgman').data);
  const write=value=>dbCall(repo=>repo.db.run('UPDATE role_module SET data=? WHERE rid=? AND module=?',value,fixture.rid,'rgman'));
  const recv=JSON.parse(await fs.readFile(path.join(__dirname,'../data/protocol/recv.json'))),report={passed:false,cold,checks:[],packets:[],errors:[],nativeErrors:[],failedRequests:[]};
  const browser=await chromium.launch({headless:true});let page;
  const wait=async(start,cmd)=>{for(let n=0;n<400;n++){const p=report.packets.slice(start).find(p=>p.cmd===cmd);if(p)return p.data;await page.waitForTimeout(50);}throw Error('Missing '+cmd);};
  const mouse=async(view,key)=>{const point=await page.evaluate(([view,key])=>{const button=view==='replay'?(()=>{const list=ViewMgr.gInst().getViewByName(ViewConst.ggzjRtUi).cp10;for(let n=0;n<list.numChildren;n++){const row=list.getChildAt(n);if(row.data?.num===Number(key))return row.cp11;}throw Error('Replay row missing '+key);})():ViewMgr.gInst().getViewByName(ViewConst[view])[key];if(!button?.stage||!button.visible||!button.touchEnabled)throw Error('Native button unavailable '+view+'/'+key);
    const stage=button.stage,b=button.getTransformedBounds(stage),c=document.querySelector('canvas').getBoundingClientRect(),x=b.x+b.width/2,y=b.y+b.height/2;let hit=stage.$hitTest(x,y);while(hit&&hit!==button)hit=hit.parent;if(hit!==button)throw Error('Native button obscured '+key);
    return{x:c.left+x*c.width/stage.stageWidth,y:c.top+y*c.height/stage.stageHeight};},[view,key]);await page.mouse.click(point.x,point.y);};
  const shot=async name=>{await page.waitForTimeout(1200);await page.evaluate(()=>ViewMgr.gInst().closeExceptPointView({[ViewConst.mainUpUi]:true,[ViewConst.runningManUi]:true,[ViewConst.comEmbattleUi]:true,[ViewConst.ggzjRtUi]:true}));await page.screenshot({path:path.join(output,name+'.png')});};
  const panel=()=>page.evaluate(()=>{const v=ViewMgr.gInst().getViewByName(ViewConst.runningManUi);return{hard:v._isHard,free:v.cp5.text,buy:v.cp6.text,info:{fTime:v._zjInfo.fTime,bTime:v._zjInfo.bTime,buyLeft:v._zjInfo.buyLeft,gold:v._zjInfo.gold}};});
  try{
    page=await browser.newPage({viewport:{width:900,height:1100}});
    page.on('pageerror',e=>report.errors.push(e.stack||e.message));page.on('requestfailed',r=>report.failedRequests.push({url:r.url(),error:r.failure()?.errorText}));page.on('response',r=>{if(r.status()>=400)report.failedRequests.push({url:r.url(),status:r.status()});});
    page.on('websocket',ws=>{assert.equal(new URL(ws.url()).port,process.env.WS_PORT);ws.on('framereceived',f=>{if(typeof f.payload==='string')return;const b=Buffer.from(f.payload),cmd=b.readUInt16LE(4);if([10006,11301,11304,11305,11309,11310,11312,14002,17021].includes(cmd))report.packets.push({cmd,data:decode(recv[cmd],new ByteReader(b.subarray(6)))});});});
    await page.goto(rt.origin+'/index.html');await page.waitForFunction(()=>globalThis.LoginCtrl?.gLoginCtrl?.m_sltPoy);await page.evaluate(a=>LoginCtrl.gInst().startLogin(a),fixture.account);await page.waitForFunction(()=>!!LoginCtrl.gInst().m_curSelectServerData);await page.evaluate(()=>LoginCtrl.gInst().connectServer());
    await page.waitForFunction(()=>!!RoleCtrl.gInst().getRoleInfo()&&HangupCtrl.gInst().m_curStageId>0,null,{timeout:120000});await page.waitForTimeout(1200);
    await page.evaluate(()=>{globalThis.__purchaseErrors=[];const net=NetMgr.gInst(),dispatch=net.dispatchEvent;net.dispatchEvent=function(){try{return dispatch.apply(this,arguments);}catch(e){__purchaseErrors.push(e.stack||String(e));throw e;}};ViewMgr.gInst().closeExceptPointView({[ViewConst.mainUpUi]:true});DailyDungeonCtrl.gInst().openRunManUi(0,true,1);});
    await page.waitForFunction(()=>ViewMgr.gInst().getViewByName(ViewConst.runningManUi)?._zjInfo?.type===1);await shot(cold?'cold-paid-counter':'warm-first-purchase-ready');
    const play=async index=>{
      await page.evaluate(()=>{if(!ViewMgr.gInst().viewIsVisible(ViewConst.ggzjRtUi))RgManCtrl.gInst().openRrUi();});await page.waitForFunction(()=>ViewMgr.gInst().getViewByName(ViewConst.ggzjRtUi)?.cp10?.numChildren>0);await page.waitForTimeout(450);
      await page.evaluate(index=>{const view=ViewMgr.gInst().getViewByName(ViewConst.ggzjRtUi),list=view.cp10;const row=Array.from({length:list.numChildren},(_,n)=>list.getChildAt(n)).find(row=>row.data?.num===index);if(!row)throw Error('Replay row missing');view.cp22.viewport.scrollV=row.y;},index);await page.waitForTimeout(450);
      const before=state(),start=report.packets.length;await mouse('replay',String(index));assert.equal((await wait(start,11312)).res,1);assert.equal((await wait(start,14002)).record_type,16);
      await page.waitForFunction(()=>EntityMgr.gInst().getIsFighting());await page.waitForFunction(()=>!EntityMgr.gInst().getIsFighting(),null,{timeout:180000});assert.deepEqual(state(),before);report.checks.push('Original result row mouse replays scene'+index+' read-only, no reward or progress change');
    };
    const fight=async()=>{
      await page.evaluate(()=>{const c=RgManCtrl.gInst();c.saveFbId(21);c.opEmb(1,21);});await page.waitForFunction(()=>ViewMgr.gInst().getViewByName(ViewConst.comEmbattleUi)?.modelItemList?.filter(item=>item.getItemData()).length===1);await page.waitForTimeout(600);
      const start=report.packets.length;await mouse('comEmbattleUi','cp10');assert.equal((await wait(start,11309)).res,1);assert.equal((await wait(start,11304)).is_all_win,0);
      await page.waitForFunction(()=>ViewMgr.gInst().viewIsVisible(ViewConst.ggzjRtUi)&&!EntityMgr.gInst().getIsFighting(),null,{timeout:180000});await page.waitForTimeout(500);
      return start;
    };
    if(cold){assert.deepEqual(state(),fixture.expected);await shot('cold-persisted-previous-pair');}
    const start=await fight();
    if(!cold){
      const original=raw(),good=JSON.parse(original);assert.deepEqual(good.battle.played,[1,2]);
      for(const [label,battle] of [['null',null],['duplicate',{...good.battle,record_ids:[good.battle.record_ids[0],good.battle.record_ids[0]]}],['bad-layer',{...good.battle,id:'21'}],['bad-played',{...good.battle,played:[2]}]]){
        const bad=JSON.stringify({...good,battle});write(bad);const before=state(),p=report.packets.length;
        await page.evaluate(()=>RgManCtrl.gInst().cs11312(21,1));const r=await wait(p,11312);assert.equal(r.res,0);assert.match(r.msg,/困难塔战报/);await page.waitForTimeout(350);assert.deepEqual(state(),before);assert.equal(raw(),bad);assert.ok(!report.packets.slice(p).some(packet=>[14002,17021].includes(packet.cmd)));await shot('warm-refused-'+label);write(original);
      }
      await play(1);await play(2);await shot('warm-two-real-replays');const saved=state();assert.equal(saved.wallet.res['-3'],600);assert.equal(saved.rgman.hard_pass,20);assert.deepEqual(saved.rgman.battle.played,[1,2]);fixture.expected=saved;await fs.writeFile(fixtureFile,JSON.stringify(fixture,null,2));
      report.checks.push('Genuine defeat persists both scene acknowledgements, malformed SQL reference cannot be hidden by warm cache, repaired two result-row replays stay read-only');
    }else{
      // A new real defeat creates a new complete pair after the persisted previous pair.
      const current=state();assert.ok(current.rgman.battle.record_ids.every(id=>id>Math.max(...fixture.expected.rgman.battle.record_ids)));assert.deepEqual(current.rgman.battle.played,[1,2]);assert.equal(current.wallet.res['-3'],600);await play(1);await play(2);await shot('cold-newer-two-real-replays');
      report.nativeErrors.push(...await page.evaluate(()=>__purchaseErrors));const saved=raw(),bad=JSON.stringify({...JSON.parse(saved),battle:null});write(bad);const sql=state(),loginStart=report.packets.length;
      await page.goto(rt.origin+'/index.html');await page.waitForFunction(()=>globalThis.LoginCtrl?.gLoginCtrl?.m_sltPoy);await page.evaluate(a=>LoginCtrl.gInst().startLogin(a),fixture.account);await page.waitForFunction(()=>!!LoginCtrl.gInst().m_curSelectServerData);await page.evaluate(()=>{globalThis.__purchaseErrors=[];LoginCtrl.gInst().connectServer();});const denied=await wait(loginStart,10006);assert.equal(denied.code,0);assert.match(denied.msg,/困难塔战报/);assert.equal(raw(),bad);assert.deepEqual(state(),sql);await shot('cold-corrupt-replay-login-refused');write(saved);
      report.checks.push('Same-role cold retains600 gold and previous pair; new genuine defeat creates larger IDs and two read-only replays; corrupt battle reference login refuses without overwrite');
    }
    report.nativeErrors.push(...await page.evaluate(()=>__purchaseErrors));const failures=[];
    for(const f of report.failedRequests){if(f.error==='net::ERR_ABORTED'&&/\.(m4a|mp3|ogg)$/i.test(new URL(f.url).pathname)){const r=await fetch(f.url);assert.equal(r.status,200);assert.match(r.headers.get('content-type')??'',/^audio\//);assert.ok((await r.arrayBuffer()).byteLength>0);}else failures.push(f);}report.failedRequests=failures;
    assert.deepEqual(report.errors,[]);assert.deepEqual(report.nativeErrors,[]);assert.deepEqual(report.failedRequests,[]);report.passed=true;
  }catch(e){report.fatal=e.stack||String(e);if(page){report.panel=await panel().catch(()=>null);await page.screenshot({path:path.join(output,'failure.png')});}throw e;}finally{await fs.writeFile(path.join(output,'report.json'),JSON.stringify(report,(_key,value)=>typeof value==='bigint'?value.toString():value,2));await browser.close();}
  console.log(JSON.stringify({passed:true,cold,output,checks:report.checks},null,2));
}
main().catch(e=>{console.error(e);process.exitCode=1;});
