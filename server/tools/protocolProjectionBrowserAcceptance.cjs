'use strict';
const fs=require('node:fs/promises'),path=require('node:path'),assert=require('node:assert/strict');
const {chromium,settings}=require('./browserRuntime.cjs');
async function main(){
 const rt=settings(),cold=process.argv.includes('--cold');assert.equal(rt.origin,'http://127.0.0.1:19890');assert.equal(process.env.WS_PORT,'19891');
 assert.ok(rt.dbFile.replaceAll('\\','/').includes('/runtime-verification/collaborator-protocol-projection/'));
 const {Db}=await import('../src/db/db.ts'),{Repo}=await import('../src/db/repo.ts'),{Player}=await import('../src/game/player.ts');
 const {createHero}=await import('../src/game/modules/hero.ts'),{decode,ByteReader}=await import('../src/net/codec.ts');
 const recv=JSON.parse(await fs.readFile(path.join(__dirname,'../data/protocol/recv.json'))),file=path.join(rt.outputRoot,'fixture.json');
 const output=path.join(rt.outputRoot,'protocol-projection-browser-'+Date.now());await fs.mkdir(output,{recursive:true});
 const inDb=fn=>{const db=new Db(rt.dbFile);try{return fn(new Repo(db));}finally{db.close();}};
 const fixture=cold?JSON.parse(await fs.readFile(file,'utf8')):inDb(repo=>{
  assert.equal(repo.allRoles(1).length,0);const now=Math.floor(Date.now()/1000),account='projection_'+Date.now(),a=repo.findOrCreateAccount({account,zoneId:1});
  const p=new Player(repo,repo.createRole({accountId:a.id,zoneId:1,name:'字段验收',lev:160,career:1,sex:1,realm:1,gold:0}));
  const heroes=Array.from({length:6},(_,i)=>{const h=createHero(105010,i+1,100,5);if(i%2===0)delete h.rune_id;return h;});delete heroes[0].soul_list;
  heroes[0].jade_list=[{id:800,base_id:4000206,pos:1,lev:0,exattr:[{type:17,target:0,value:3,desc:''},{type:null,target:0,value:9,desc:''}]}];
  heroes[0].seal_list=[{id:801,base_id:6001010,pos:1,exattr:[]}];heroes[0].dragon_seal_list=[{pos:1,dragon_seal_lev:2,dragon_destiny_lev:0}];
  p.set('hero',{heroes,next_id:7,max_num:100,buy_count:0});p.set('formation',{pos:{1:1}});p.set('wallet',{res:{'-3':100,'-2':0,'-50':22000,'-58':1000}});p.set('bag',{items:[],next_id:1});
  p.set('travel',{day:new Date((now+28800)*1000).toISOString().slice(0,10),seq:7,freeUsed:0,lastRefresh:0,finished:[],events:Array.from({length:6},(_,i)=>({
   id:i+1,base_id:100001,rare_id:1,cond_ids:[1,6],hero_ids:i===5?[1]:[],accept_time:i===5?now-60:0,finish_time:i===5?now+3600:0,done:false}))});assert.equal(p.flush(true),true);
  return{account,rid:p.rid,accept:now-60,finish:now+3600,hero:repo.loadModule(p.rid,'hero',null)};
 });
 const state=()=>inDb(repo=>({hero:repo.loadModule(fixture.rid,'hero',null),wallet:repo.loadModule(fixture.rid,'wallet',null),travel:repo.loadModule(fixture.rid,'travel',null)}));
 const report={cold,checks:[],errors:[],resources:[]},packets=[],browser=await chromium.launch({headless:true}),page=await browser.newPage({viewport:{width:900,height:1000}});
 try{
  page.on('pageerror',e=>report.errors.push(e.message));page.on('requestfailed',r=>report.resources.push(new URL(r.url()).pathname));page.on('response',r=>{if(r.status()>=400)report.resources.push(new URL(r.url()).pathname);});
  page.on('websocket',ws=>{assert.equal(new URL(ws.url()).port,'19891');ws.on('framereceived',f=>{if(typeof f.payload==='string')return;const b=Buffer.from(f.payload),cmd=b.readUInt16LE(4);if([20000,20042,30201,30204].includes(cmd))packets.push({cmd,data:decode(recv[cmd],new ByteReader(b.subarray(6)))});});});
  const wait=async(start,cmd)=>{const end=Date.now()+15000;while(Date.now()<end){const r=packets.slice(start).find(r=>r.cmd===cmd);if(r)return r.data;await page.waitForTimeout(50);}throw Error('Missing R'+cmd);};
  const native=async(cmd,fn,arg)=>{const start=packets.length;await page.evaluate(fn,arg);return wait(start,cmd);};
  const ask=(cmd,data={})=>native(cmd,({cmd,data})=>NetMgr.gInst().sendMsg(cmd,data),{cmd,data});
  await page.goto(rt.origin+'/index.html');await page.waitForFunction(()=>globalThis.LoginCtrl?.gLoginCtrl?.m_sltPoy);await page.evaluate(a=>LoginCtrl.gInst().startLogin(a),fixture.account);
  await page.waitForFunction(()=>!!LoginCtrl.gInst().m_curSelectServerData);await page.evaluate(()=>LoginCtrl.gInst().connectServer());await page.waitForFunction(()=>!!RoleCtrl.gInst().getRoleInfo()&&HangupCtrl.gInst().m_curStageId>0);
  const before=state();assert.deepEqual(before.hero,fixture.hero);if(cold)assert.deepEqual(before,fixture.state);
  const hero=await native(20000,()=>HeroCtrl.gInst().send20000());assert.equal(hero.list.length,6);assert.ok(hero.list.every(h=>h.rune_id===0));assert.deepEqual(hero.list.find(h=>h.id===1).jade_list[0].exattr,[{type:17,target:0,value:3,desc:''}]);
  await page.waitForFunction(()=>HeroCtrl.gInst().getHeroDataByHeroId(1)?.runeId===0);
  await page.evaluate(()=>{ViewMgr.gInst().closeExceptPointView({[ViewConst.mainUpUi]:true});HeroCtrl.gInst().opHSysUi();});await page.waitForFunction(()=>ViewMgr.gInst().viewIsVisible(ViewConst.heroSystemUi));await page.waitForTimeout(1000);
  await page.screenshot({path:path.join(output,'01-native-legacy-heroes.png')});assert.deepEqual(state().hero,fixture.hero);
  report.checks.push('Native hero list decodes six rows, missing rune/soul fields are explicit, bad jade attribute is absent from wire, and the persisted legacy hero module is unchanged');
  const seal=await native(20042,()=>HeroCtrl.gInst().sd20042(1,1,1));assert.equal(seal.res,0);assert.equal(seal.new_lev,2);assert.deepEqual(state(),before);
  report.checks.push('Original seal-strengthen sender returns failure with current level2, without changing hero, wallet or travel state');
  await page.evaluate(()=>{ViewMgr.gInst().closeExceptPointView({[ViewConst.mainUpUi]:true});TravelCtrl.gInst().openTravelViewWithOut();});
  await page.waitForFunction(()=>ViewMgr.gInst().getViewByName(ViewConst.travelUi)?.travelInfo?.event_list?.length===6);
  let query=await ask(30201);assert.equal(query.event_list.find(e=>e.id===6).finish_time,fixture.finish);
  if(!cold){const refreshed=await native(30204,()=>ViewMgr.gInst().getViewByName(ViewConst.travelUi).refresh());assert.equal(refreshed.res,1);assert.equal(refreshed.left_ref_times,1);assert.equal(refreshed.event_list.find(e=>e.id===6).accept_time,fixture.accept);
   query=await ask(30201);assert.equal(query.event_list.find(e=>e.id===6).finish_time,fixture.finish);assert.equal(state().travel.freeUsed,1);assert.deepEqual(state().wallet,before.wallet);assert.deepEqual(state().hero,fixture.hero);
   report.checks.push('Actual travel refresh button sends one free refresh; R30204 retains busy accept_time and R30201 retains finish_time, without changing gold or dispatched state');
  }else{assert.equal(query.left_ref_times,1);assert.equal(query.event_list.find(e=>e.id===6).finish_time,fixture.finish);assert.deepEqual(state(),fixture.state);
   report.checks.push('Actual same-database cold login preserves free-refresh usage, the busy finish time, exact wallet and untouched legacy hero fields');}
  await page.waitForFunction(expected=>TravelCtrl.gInst().travelInfo.event_list.some(e=>e.id===6&&e.finish_time===expected),fixture.finish);
  const index=await page.evaluate(()=>TravelCtrl.gInst().travelInfo.event_list.findIndex(e=>e.id===6));
  await page.evaluate(index=>{const v=ViewMgr.gInst().getViewByName(ViewConst.travelUi),vp=v.content.viewport;v.travelList.validateNow();vp.scrollV=Math.min(index*180,Math.max(0,vp.contentHeight-vp.height));v.travelList.validateNow();},index);
  await page.waitForFunction(index=>{const row=ViewMgr.gInst().getViewByName(ViewConst.travelUi).travelList.getVirtualElementAt(index)?.m_itemSlotGroup?.[0];return row?.info?.id===6&&row.speedBtn.visible;},index);
  await page.waitForFunction(index=>{const v=ViewMgr.gInst().getViewByName(ViewConst.travelUi),clip=v.content,row=v.travelList.getVirtualElementAt(index)?.m_itemSlotGroup?.[0];return row&&row.localToGlobal(0,0).y>=clip.localToGlobal(0,0).y-1&&row.localToGlobal(0,row.height).y<=clip.localToGlobal(0,clip.height).y+1;},index);
  await page.waitForTimeout(1800);await page.screenshot({path:path.join(output,'02-native-travel.png')});
  if(!cold){fixture.state=state();await fs.writeFile(file,JSON.stringify(fixture));}
  const log=await fs.readFile(path.join(rt.outputRoot,'server.log'),'utf8');assert.deepEqual(log.split(/\r?\n/).filter(line=>/协议 (20000|20042|30201|30204).*补齐/.test(line)),[]);
  assert.deepEqual(report.errors,[]);assert.deepEqual(report.resources,[]);report.passed=true;
 }catch(error){report.passed=false;report.error=error.stack;process.exitCode=1;await page.screenshot({path:path.join(output,'failure.png')}).catch(()=>{});}
 finally{await fs.writeFile(path.join(output,'report.json'),JSON.stringify(report,null,2));await browser.close();}
 console.log(JSON.stringify({output,passed:report.passed,checks:report.checks,error:report.error}));
}
main().catch(error=>{console.error(error);process.exitCode=1;});
