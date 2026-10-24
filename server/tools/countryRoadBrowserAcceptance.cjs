// Isolated country road UI, true victories/defeats, independent sweep quota and friend support.
const assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path');
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright-core');
async function main(){
 const {Db}=await import('../src/db/db.ts'),{Repo}=await import('../src/db/repo.ts'),{Player}=await import('../src/game/player.ts');
 const {createHero}=await import('../src/game/modules/hero.ts'),{getByLabel,addByLabel}=await import('../src/game/services/wallet.ts');
 const {decode,ByteReader}=await import('../src/net/codec.ts');
 const stamp=Date.now(),root=path.resolve(__dirname,'../data/runtime-verification'),output=path.join(root,'country-road-browser-'+stamp),dbFile=path.join(root,'game.db');
 await fs.mkdir(output,{recursive:true});const report={isolatedFixture:true,checks:[],errors:[],failedRequests:[],dbFile};
 const json=v=>JSON.stringify(v,(_,v)=>typeof v==='bigint'?String(v):v,2);
 const withRepo=fn=>{const db=new Db(dbFile);try{return fn(new Repo(db));}finally{db.close();}};
 const roles=withRepo(repo=>{
  const roles=[0,1,2].map(i=>{const account='country_native_'+stamp+'_'+i,a=repo.findOrCreateAccount({account,zoneId:1});
   const p=new Player(repo,repo.createRole({accountId:a.id,zoneId:1,name:'四国'+String(stamp).slice(-5)+i,lev:200,career:0,sex:1,realm:0,gold:1000}));
   p.set('hero',{heroes:[createHero(i===2?105060:i===1?101010:105010,1,i===1?1:600,i===1?1:12),createHero(301010,2,600,1)],next_id:3,max_num:100,buy_count:0});
   p.set('formation',{pos:{'1':2},bySign:{'16':{'4':1}}});addByLabel(p,'gold',1000);assert.equal(p.flush(true),true);return {account,rid:p.rid};
  });
  const state=JSON.parse(repo.getGlobal('friend:1')||'{"day":"2026-10-23","users":{}}');
  [0,2].forEach((i)=>state.users[roles[i].rid]={friends:[roles[2-i].rid],blocked:[],requests:[],given:[],accepted:[],inbox:[],signature:''});repo.setGlobal('friend:1',JSON.stringify(state));return roles;
 });report.roles=roles;
 const state=role=>withRepo(repo=>{const p=new Player(repo,repo.getRole(role.rid));return {gold:getByLabel(p,'gold'),destiny:getByLabel(p,'seal_destiny_exp'),
  dungeon:repo.loadModule(role.rid,'dungeon',{}),formation:repo.loadModule(role.rid,'formation',{}),help:repo.loadModule(role.rid,'help',{})};});
 const schemas=JSON.parse(await fs.readFile(path.join(__dirname,'../data/protocol/recv.json')));
 const browser=await chromium.launch({channel:'msedge',headless:true,args:['--disable-background-timer-throttling','--disable-renderer-backgrounding']}),clients=[];let clockChanged=false;
 async function client(role){
  const page=await browser.newPage({viewport:{width:900,height:1000}}),packets=[];
  page.on('pageerror',e=>report.errors.push(e.stack||e.message));page.on('requestfailed',r=>report.failedRequests.push({url:r.url(),error:r.failure()?.errorText}));
  page.on('response',r=>{if(r.status()>=400)report.failedRequests.push({url:r.url(),status:r.status()});});
  page.on('websocket',ws=>ws.on('framereceived',f=>{if(typeof f.payload==='string')return;const b=Buffer.from(f.payload),cmd=b.readUInt16LE(4);if(schemas[cmd])packets.push({cmd,data:decode(schemas[cmd],new ByteReader(b.subarray(6)))});}));
  const wait=async(start,cmd)=>{const until=Date.now()+25000;while(Date.now()<until){const p=packets.slice(start).find(p=>p.cmd===cmd);if(p)return p.data;await page.waitForTimeout(40);}throw Error('Missing response '+cmd);};
  const native=async(cmd,fn,args)=>{const start=packets.length;await page.evaluate(fn,args);return wait(start,cmd);};
  const ask=(cmd,payload={})=>native(cmd,({cmd,payload})=>NetMgr.gInst().sendMsg(cmd,payload),{cmd,payload});
  const login=async()=>{await page.goto('http://127.0.0.1:19000/index.html');await page.waitForFunction(()=>globalThis.LoginCtrl?.gLoginCtrl?.m_sltPoy);
   await page.evaluate(a=>LoginCtrl.gInst().startLogin(a),role.account);await page.waitForFunction(()=>!!LoginCtrl.gInst().m_curSelectServerData);
   await page.evaluate(()=>LoginCtrl.gInst().connectServer());await page.waitForFunction(()=>!!RoleCtrl.gInst().getRoleInfo()&&HangupCtrl.gInst().m_curStageId>0);
   await page.waitForTimeout(600);await page.evaluate(()=>ViewMgr.gInst().closeExceptPointView({[ViewConst.mainUpUi]:true}));};
  const open=async()=>{
   await page.evaluate(()=>{ViewMgr.gInst().closeExceptPointView({[ViewConst.mainUpUi]:true});DailyDungeonCtrl.gInst().opSCpCyUi();});
   await page.waitForFunction(()=>ViewMgr.gInst().getViewByName(ViewConst.sCampCopyUi)?.openArr?.[0]);
   await page.evaluate(()=>ViewMgr.gInst().getViewByName(ViewConst.sCampCopyUi).cp8.dispatchEventWith(egret.TouchEvent.TOUCH_TAP,true));
   await page.waitForFunction(()=>ViewMgr.gInst().getViewByName(ViewConst.runningManUi)?.list?.numChildren>0&&DailyDungeonCtrl.gInst().s11004Data?.type===8);
  };
  const select=async(id)=>{
   await page.waitForTimeout(500);
   report.listTrace=await page.evaluate(()=>{const v=ViewMgr.gInst().getViewByName(ViewConst.runningManUi),l=v.list;return{source:v.listCollection?.source?.map(x=>x?.dungeon_baseVo?.id),rendered:Array.from({length:l.numChildren},(_,i)=>l.getChildAt(i).info?.dungeon_baseVo?.id),scroll:l.scrollV};});
   await page.evaluate(id=>{const list=ViewMgr.gInst().getViewByName(ViewConst.runningManUi).list;for(let i=0;i<list.numChildren;i++){const row=list.getChildAt(i);if(row.info?.dungeon_baseVo?.id===id){(row.info.is_pass?row.sweepGroup:row.challengeBtn).dispatchEventWith(egret.TouchEvent.TOUCH_TAP,true);return;}}throw Error('Missing native country row '+id);},id);
   await page.waitForFunction(id=>ViewMgr.gInst().getViewByName(ViewConst.runningManChallengeUi)?.dungeon_id===id,id);
  };
  const battle=async(id,support=false)=>{
   await select(id);await page.evaluate(()=>ViewMgr.gInst().getViewByName(ViewConst.runningManChallengeUi).okBtn.dispatchEventWith(egret.TouchEvent.TOUCH_TAP,true));
   await page.waitForFunction(()=>ViewMgr.gInst().getViewByName(ViewConst.embattleUi)?.cp10&&EmbattleCtrl.gInst().embObj?.itemList?.some(h=>h.heroId===1));
   if(support){await page.evaluate(()=>{const c=EmbattleCtrl.gInst(),friend=c.m_help_list[0];if(!friend)throw Error('Missing country friend candidate');c.addEmbattleById(friend,true,6);});await page.waitForTimeout(300);}
   const expectedTeam=await page.evaluate(()=>ViewMgr.gInst().getViewByName(ViewConst.embattleUi).modelItemList.map(item=>item.getItemData()).filter(Boolean).map(item=>[item.hero_data.role_id.isEqual(RoleCtrl.gInst().getRoleInfo().rid)?item.heroId:2147483647,item.index]).sort((a,b)=>a[0]-b[0]));
   assert.equal(expectedTeam.length,support?2:1);if(support){assert.equal(expectedTeam[1][0],2147483647);assert.ok(expectedTeam[1][1]>=1&&expectedTeam[1][1]<=6);assert.notEqual(expectedTeam[1][1],4);}
   await page.evaluate(()=>{globalThis.__countryFinishes=[];globalThis.__countryTrace=[];const m=EntityMgr.gInst(),f=m.finishRoundFight;
    const ctrl=FightCtrl.gInst(),show=ctrl.executeShowRoundFight;
    ctrl.executeShowRoundFight=function(data,...args){__countryTrace.push({event:'show',type:data.type,active:m.getIsFighting(),node:!!m.m_roundFightNode});try{const r=show.call(this,data,...args);__countryTrace.push({event:'showed',type:data.type,active:m.getIsFighting(),node:!!m.m_roundFightNode});return r;}catch(error){__countryTrace.push({event:'error',stack:error.stack||String(error)});throw error;}};
    NetMgr.gInst().addNetEventListener(14002,event=>__countryTrace.push({event:'received',type:event.netData?.type,active:m.getIsFighting(),node:!!m.m_roundFightNode}),ctrl);
    m.finishRoundFight=function(...args){__countryTrace.push({event:'finish',type:ctrl.getFightType(),active:this.getIsFighting()});if(this.getIsFighting()&&ctrl.getFightType()>=25&&ctrl.getFightType()<=28)__countryFinishes.push({round:this.m_curRoundIndex,heroes:[1,2147483647].map(id=>{const a=this.getHeroById(id,1),h=a?.getFightAttri('curHp');return{id,hp:Number(h?.dataNum??h??0),exists:!!a};})});return f.apply(this,args);};});
   const start=packets.length;assert.equal((await native(14010,()=>ViewMgr.gInst().getViewByName(ViewConst.embattleUi).cp10.dispatchEventWith(egret.TouchEvent.TOUCH_TAP,true))).res,1);
   assert.equal((await wait(start,11001)).res,1);const record=await wait(start,14002);assert.equal(record.type,25);assert.equal(record.role_list[1].hero_list.length,6);assert.deepEqual(record.role_list[0].hero_list.map(h=>[h.id,h.pos]).sort((a,b)=>a[0]-b[0]),expectedTeam);
   const deadline=Date.now()+300000;let last='',progressAt=Date.now(),lastLog=0;
   while(await page.evaluate(()=>__countryFinishes.length<1||EntityMgr.gInst().getIsFighting())){
    const p=await page.evaluate(()=>{const m=EntityMgr.gInst();return{round:m.m_curRoundIndex,order:m.m_curFrameParentIndex,sub:m.m_curFrameChildIndex,active:m.getIsFighting(),node:!!m.m_roundFightNode,pending:!!FightCtrl.gInst().__bwxxPendingDungeonFrame,type:FightCtrl.gInst().getFightType()};});
    if(JSON.stringify(p)!==last){last=JSON.stringify(p);progressAt=Date.now();}
    const traceError=await page.evaluate(()=>__countryTrace.find(e=>e.event==='error'));
    if(traceError||Date.now()>=deadline||Date.now()-progressAt>=60000){report.playbackTrace=await page.evaluate(()=>__countryTrace);throw Error('Native country battle stalled '+last+(traceError?' '+traceError.stack:''));}
    if(Date.now()-lastLog>15000){lastLog=Date.now();console.log(json({id,role:role.rid,progress:p}));}await page.waitForTimeout(200);
   }
   const finishes=await page.evaluate(()=>__countryFinishes);assert.equal(finishes.length,1);report.checks.push({id,role:role.rid,result:record.result,finishes});return record;
  };
  return{role,page,packets,wait,native,ask,login,open,select,battle};
 }
 try{
  clients.push(await client(roles[0]));const a=clients[0];await a.login();clockChanged=true;await a.ask(10110,{cmd:'设服务器时间 2026-10-25 12:00:00'});await a.login();
  clients.push(await client(roles[1]),await client(roles[2]));const b=clients[1],d=clients[2];await b.login();await d.login();
  const overview=await a.ask(11021);assert.deepEqual(overview.dungeon_list.map(x=>x.type),[1,8,9,10,11]);assert.ok(overview.dungeon_list.filter(x=>x.type>=8).every(x=>x.pass_limit===10&&x.is_open===1));
  await a.open();await a.page.screenshot({path:path.join(output,'01-country-rows.png')});const before=state(a.role);
  const victory=await a.battle(1080001);assert.equal(victory.result,1);assert.deepEqual(victory.role_list[0].hero_list.map(h=>[h.id,h.pos]),[[1,4]]);
  const after=state(a.role);assert.equal(after.destiny-before.destiny,11);assert.equal(after.gold,before.gold);assert.deepEqual(after.formation.pos,{'1':2});
  const detail=await a.ask(11004,{type:8});assert.equal(detail.today_pass,1);assert.equal(detail.pass_limit,9);assert.equal(detail.enter_count,0);
  await a.login();assert.deepEqual(state(a.role),after);await a.open();await a.select(1080001);const start=a.packets.length;
  await a.page.evaluate(()=>ViewMgr.gInst().getViewByName(ViewConst.runningManChallengeUi).sweepGroup.dispatchEventWith(egret.TouchEvent.TOUCH_TAP,true));
  assert.equal((await a.wait(start,11005)).res,1);const swept=state(a.role);assert.equal(swept.destiny-after.destiny,11);assert.equal(swept.gold,after.gold);assert.equal(swept.dungeon.todayPass['8'],1);
  assert.equal((await a.ask(11004,{type:8})).pass_limit,9);assert.equal(a.packets.slice(start).filter(p=>p.cmd===14002).length,0);
  await d.page.evaluate(()=>{DailyDungeonCtrl.gInst().rmType=1;DailyDungeonCtrl.gInst().opEThelpSysUi();});
  await d.page.waitForFunction(()=>ViewMgr.gInst().getViewByName(ViewConst.eTHelpSys)?.tabList?.length===2);
  await d.page.evaluate(()=>ViewMgr.gInst().getViewByName(ViewConst.eTHelpSys).cp3.getChildByName('itemGroup2').dispatchEventWith(egret.TouchEvent.TOUCH_TAP,true));
  await d.page.waitForFunction(()=>ViewMgr.gInst().getViewByName(ViewConst.eTHelpSys)?.pgObjs[1]?.cp8?.numChildren>0);
  assert.equal((await d.native(14021,()=>ViewMgr.gInst().getViewByName(ViewConst.eTHelpSys).pgObjs[1].cp8.getChildAt(0).cp3.dispatchEventWith(egret.TouchEvent.TOUCH_TAP,true))).res,1);
  await a.page.evaluate(()=>{ViewMgr.gInst().closeExceptPointView({[ViewConst.mainUpUi]:true});DailyDungeonCtrl.gInst().rmType=1;DailyDungeonCtrl.gInst().opEThelpSysUi();});
  await a.page.waitForFunction(()=>ViewMgr.gInst().getViewByName(ViewConst.eTHelpSys)?.pgObjs[0]?.cp1?.numChildren===1);
  assert.equal((await a.native(14022,()=>ViewMgr.gInst().getViewByName(ViewConst.eTHelpSys).pgObjs[0].cp1.getChildAt(0).cp3.dispatchEventWith(egret.TouchEvent.TOUCH_TAP,true))).res,1);
  await a.open();const helped=await a.battle(1080002,true);assert.equal(helped.result,1);
  const assisted=state(a.role);assert.equal(assisted.help.usage.used['3'].length,1);assert.equal(assisted.dungeon.his['1080002'].count,1);assert.equal(assisted.gold,before.gold);
  assert.equal((await a.ask(14020,{type:3})).use_list.length,1);await a.login();assert.deepEqual(state(a.role),assisted);
  await b.open();const weakBefore=state(b.role),defeat=await b.battle(1080001);assert.equal(defeat.result,0);assert.deepEqual(defeat.role_list[0].hero_list.map(h=>[h.id,h.pos]),[[1,4]]);
  const weakAfter=state(b.role);assert.equal(weakAfter.destiny,weakBefore.destiny);assert.equal(weakAfter.gold,weakBefore.gold);assert.equal(weakAfter.dungeon.his['1080001'],undefined);
  const failed=await b.ask(11004,{type:8});assert.equal(failed.today_pass,0);assert.equal(failed.pass_limit,10);assert.equal(failed.enter_count,0);await b.login();assert.deepEqual(state(b.role),weakAfter);
  await a.open();const rank=await a.ask(15001,{type:21,page:1,num:3});assert.equal(Number(rank.self_val1),2);assert.ok(rank.self_rank>0);await a.page.waitForTimeout(300);
  const rankUi=await a.page.evaluate(()=>{const v=ViewMgr.gInst().getViewByName(ViewConst.runningManUi);return Array.from({length:3},(_,i)=>{const r=v.cp1.getChildByName('rank'+i);return{name:r.getChildByName('name').text,layer:r.getChildByName('layer').text};});});
  rank.list.forEach((r,i)=>{assert.equal(rankUi[i].name,r.name);assert.equal(rankUi[i].layer,Number(r.val1)+'层');});report.rank={selfRank:rank.self_rank,selfLayer:Number(rank.self_val1),nativeRows:rankUi};
  await a.page.screenshot({path:path.join(output,'02-two-cleared-one-sweep.png')});assert.deepEqual(report.errors,[]);assert.deepEqual(report.failedRequests,[]);report.passed=true;
 }catch(e){report.passed=false;report.failure=e.stack||String(e);process.exitCode=1;for(let i=0;i<clients.length;i++)await clients[i].page.screenshot({path:path.join(output,'failure-'+i+'.png')}).catch(()=>{});
 }finally{
  if(clockChanged)try{await clients[0].ask(10110,{cmd:'恢复服务器时间'});report.clockRestored=true;}catch(e){report.clockFailure=String(e);report.passed=false;process.exitCode=1;}
  for(let i=0;i<clients.length;i++)await fs.writeFile(path.join(output,'packets-'+i+'.json'),json(clients[i].packets));await fs.writeFile(path.join(output,'report.json'),json(report));await browser.close();console.log(json({output,...report}));
 }
}
main().catch(e=>{console.error(e);process.exitCode=1;});
