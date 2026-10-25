// Isolated service only; new fixtures, original controls and natural playback.
// The helper's GM clock is restored in finally. Never point this at a live DB.
const assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path');
const {chromium,settings}=require('./browserRuntime.cjs');
async function main(){
 const rt=settings();assert.ok(rt.dbFile.replaceAll('\\','/').includes('/runtime-verification/guild-war/'));
 const {Db}=await import('../src/db/db.ts'),{Repo}=await import('../src/db/repo.ts'),{Player}=await import('../src/game/player.ts');
 const {GameData}=await import('../src/data/configLoader.ts'),{createHero}=await import('../src/game/modules/hero.ts'),{getRechargeSave}=await import('../src/game/modules/recharge.ts');
 const {getByLabel,addByLabel}=await import('../src/game/services/wallet.ts'),{resourceLabelOfItem}=await import('../src/game/services/attrs.ts'),{countItem}=await import('../src/game/services/item.ts');
 const {decode,ByteReader}=await import('../src/net/codec.ts'),data=new GameData(path.join(__dirname,'../data/config')),stamp=Date.now();
 const output=path.join(rt.outputRoot,'guild-war-browser-'+stamp);await fs.mkdir(output,{recursive:true});
 const recv=JSON.parse(await fs.readFile(path.join(__dirname,'../data/protocol/recv.json'))),json=v=>JSON.stringify(v,(_,v)=>typeof v==='bigint'?String(v):v,2);
 const dbCall=fn=>{const db=new Db(rt.dbFile);try{return fn(new Repo(db))}finally{db.close()}};
 const account='guild_war_native_'+stamp,rid=dbCall(repo=>{
  const a=repo.findOrCreateAccount({account,zoneId:1}),p=new Player(repo,repo.createRole({accountId:a.id,zoneId:1,name:'军团战'+String(stamp).slice(-4),lev:220,career:0,sex:1,realm:1,gold:0}));
  p.set('hero',{heroes:[105010,105060,105070].map((base,i)=>Object.assign(createHero(base,i+1,220,10),{stage:6})),next_id:4,max_num:100,buy_count:0});
  p.set('formation',{pos:{1:1},bySign:{11:{1:2,4:3}}});getRechargeSave(p).total_yuan=30;p.markDirty('recharge');addByLabel(p,'gold',1000000);assert.ok(p.flush(true));return p.rid;
 });
 const snapshot=()=>dbCall(repo=>{const p=new Player(repo,repo.getRole(rid));return{war:p.read('guildWar'),global:repo.getGlobal('guildWar'),bag:p.read('bag'),wallet:p.read('wallet'),formation:p.read('formation')}});
 const balanceKey=d=>d.label==='item'?(resourceLabelOfItem(Number(d.base_id))?'res:'+resourceLabelOfItem(Number(d.base_id)):'item:'+Number(d.base_id)):'res:'+d.label;
 const balances=()=>dbCall(repo=>{const p=new Player(repo,repo.getRole(rid)),out={};for(const r of data.records('guild_war_new_data','guild_newwar_award'))for(const d of Object.values(r.award)){const k=balanceKey(d);out[k]=k.startsWith('res:')?getByLabel(p,k.slice(4)):countItem(p,Number(k.slice(5)))}return out});
 const today=Math.floor((Date.now()/1000+28800)/86400)*86400-28800,weekday=new Date((today+28800)*1000).getUTCDay(),warStart=today+(((8-weekday)%7)||7)*86400+9*3600;
 const report={origin:rt.origin,account,rid,seededCultivation:true,seededChargeGate:true,warStart,checks:[],packets:[],errors:[],nativeErrors:[],failedRequests:[]};
 const browser=await chromium.launch({headless:true,args:['--disable-background-timer-throttling','--disable-renderer-backgrounding']});let page,clockChanged=false;
 const wait=async(start,cmd)=>{for(let n=0;n<500;n++){const r=report.packets.slice(start).find(p=>p.cmd===cmd);if(r)return r.data;await page.waitForTimeout(50)}throw Error('Missing '+cmd)};
 const ask=async(cmd,payload)=>{const start=report.packets.length;await page.evaluate(({cmd,payload})=>NetMgr.gInst().sendMsg(cmd,payload),{cmd,payload});return wait(start,cmd)};
 const clock=async(time)=>{clockChanged=true;const r=await ask(10110,{cmd:'设服务器时间 '+time});assert.match(r.msg,/已设/);};
 const shot=async name=>{await page.waitForTimeout(700);await page.screenshot({path:path.join(output,name+'.png')})};
 async function login(){
  if(page){report.nativeErrors.push(...await page.evaluate(()=>globalThis.__warErrors??[]));await page.close()}
  page=await browser.newPage({viewport:{width:900,height:1000}});page.on('pageerror',e=>report.errors.push(e.stack||e.message));
  page.on('console',m=>{if(m.type()==='error')(report.consoleErrors??=[]).push(m.text())});page.on('requestfailed',r=>report.failedRequests.push({url:r.url(),error:r.failure()?.errorText}));
  page.on('response',r=>{if(r.status()>=400)report.failedRequests.push({url:r.url(),status:r.status()})});
  page.on('websocket',ws=>{assert.equal(new URL(ws.url()).port,process.env.WS_PORT||'19141');ws.on('framereceived',f=>{if(typeof f.payload==='string')return;const b=Buffer.from(f.payload),cmd=b.readUInt16LE(4);if([10110,18003,14010,14012,14002,18125,18126,18129,18131,18132,18133,18134].includes(cmd))report.packets.push({cmd,data:decode(recv[cmd],new ByteReader(b.subarray(6)))})})});
  await page.goto(rt.origin+'/index.html');await page.waitForFunction(()=>globalThis.LoginCtrl?.gLoginCtrl?.m_sltPoy);await page.evaluate(a=>LoginCtrl.gInst().startLogin(a),account);
  await page.waitForFunction(()=>!!LoginCtrl.gInst().m_curSelectServerData);await page.evaluate(()=>LoginCtrl.gInst().connectServer());await page.waitForFunction(()=>!!RoleCtrl.gInst().getRoleInfo()&&HangupCtrl.gInst().m_curStageId>0);
  await page.evaluate(()=>{
   globalThis.__warErrors=[];globalThis.__warFinished=[];const net=NetMgr.gInst(),dispatch=net.dispatchEvent;net.dispatchEvent=function(e){try{return dispatch.apply(this,arguments)}catch(error){__warErrors.push(error.stack||String(error));throw error}};
   const mgr=EntityMgr.gInst(),finish=mgr.finishRoundFight;mgr.finishRoundFight=function(...args){if(this.getIsFighting()&&FightCtrl.gInst().m_roundFightData?.type===19){const rec=FightCtrl.gInst().m_roundFightData;__warFinished.push({actors:rec.role_list.flatMap(role=>role.hero_list.map(h=>{const a=this.getHeroById(h.id,role.group),v=k=>{const x=a?.getFightAttri(k);return Number(x?.dataNum??x??0)};return{group:role.group,id:h.id,hp:v('curHp'),shield:v('yujia'),dead:!a||a.getIsDead()}}))})}return finish.apply(this,args)};
   ViewMgr.gInst().closeExceptPointView({[ViewConst.mainUpUi]:true});GlobalCtrl.gInst().curSpeedIndex=GlobalCtrl.gInst().maxSpeedIndex;
  });
 }
 const open=async()=>{await page.evaluate(()=>{ViewMgr.gInst().closeExceptPointView({[ViewConst.mainUpUi]:true});GldWrCtrl.gInst().showMainUi()});await page.waitForFunction(()=>ViewMgr.gInst().getViewByName(ViewConst.gldWrUi)?.visible&&GldWrCtrl.gInst().cityLs.length===10)};
 try{
  await login();let start=report.packets.length;await page.evaluate(name=>GuildCtrl.gInst().send18003Msg(name,'',0,30,1,''),'审计'+String(stamp).slice(-5));const created=await wait(start,18003);assert.equal(created.res,1,created.msg);
  await clock(warStart+3600);await login();await open();assert.equal(await page.evaluate(()=>GldWrCtrl.gInst().isEnter),true);assert.equal(await page.evaluate(()=>GldWrCtrl.gInst().wrBaseDt.isOpen),true);
  await shot('01-map');report.checks.push('A real original guild-create request precedes the war window; the native map has ten actual defenders and correct eligibility/countdown');
  await page.evaluate(()=>GldWrCtrl.gInst().showCtInfo(0));await page.waitForFunction(()=>ViewMgr.gInst().getViewByName(ViewConst.gldWrCtInfo)?.visible);
  await page.evaluate(()=>GldWrCtrl.gInst().showFightUi());await page.waitForFunction(()=>ViewMgr.gInst().getViewByName(ViewConst.gldWrFight)?.visible);
  await page.evaluate(()=>ViewMgr.gInst().getViewByName(ViewConst.gldWrFight).btFight.dispatchEventWith(egret.TouchEvent.TOUCH_TAP,true));
  await page.waitForFunction(()=>ViewMgr.gInst().getViewByName(ViewConst.embattleUi)?.modelItemList?.filter(m=>m.getItemData()).length===2);
  assert.equal(await page.evaluate(()=>EmbattleCtrl.gInst().embType),22);await shot('02-formation');
  const before=balances();start=report.packets.length;await page.evaluate(()=>{const v=ViewMgr.gInst().getViewByName(ViewConst.embattleUi);(v.cp9.visible?v.cp9:v.cp10).dispatchEventWith(egret.TouchEvent.TOUCH_TAP,true)});
  assert.equal((await wait(start,14010)).res,1);const result=await wait(start,18133);assert.equal(result.code,0,result.msg);const wire=await wait(start,14002);assert.equal(wire.type,19);
  const state=snapshot(),record=dbCall(repo=>repo.getBattleRecord(1,state.war.lastRecordId));assert.ok(record);assert.equal(record.max_round,10);assert.deepEqual(record.role_list[0].hero_list.map(h=>h.id).sort(),[2,3]);assert.deepEqual(state.formation.pos,{'1':1});
  const damage=[...record.hero_stat,...record.ga_stat].filter(s=>s.group===1).reduce((n,s)=>n+s.total_dmg,0);assert.equal(Number(result.damage),damage);assert.equal(balances()['res:'+resourceLabelOfItem(9)]-before['res:'+resourceLabelOfItem(9)],400);
  await fs.writeFile(path.join(output,'record.json'),json(record));await page.waitForFunction(()=>EntityMgr.gInst().getIsFighting()&&EntityMgr.gInst().m_roundFightNode?.m_bonesActorGroup?.filter(Boolean).some(a=>a.getBodyIsLoaded()));await shot('03-playing');
  let cursor='',changed=Date.now(),began=Date.now(),logged=0;
  while(await page.evaluate(()=>!__warFinished.length||EntityMgr.gInst().getIsFighting())){
   const next=await page.evaluate(()=>[EntityMgr.gInst().m_curRoundIndex,EntityMgr.gInst().m_curFrameParentIndex,EntityMgr.gInst().m_curFrameChildIndex].join(':'));if(next!==cursor){cursor=next;changed=Date.now()}
   assert.ok(Date.now()-changed<60000,'Native battle stalled '+cursor);assert.ok(Date.now()-began<Math.max(180000,record.round_list.reduce((n,r)=>n+r.skill_action_list.length,0)*6500),'Native battle timeout');if(Date.now()-logged>15000){logged=Date.now();console.log(json({cursor}))}await page.waitForTimeout(250);
  }
  report.finished=await page.evaluate(()=>__warFinished.at(-1));for(const stat of record.hero_stat.filter(s=>s.id)){const a=report.finished.actors.find(a=>a.id===stat.id&&a.group===stat.group);assert.equal(a.dead,!!stat.is_die);assert.equal(a.hp,(stat.group===1?record.our_hp_left:record.foe_hp_left)[stat.id]);if(stat.is_die)assert.equal(a.shield,0);}
  await shot('04-result');report.checks.push('Original challenge and formation confirmation use type 22/sign 11, play a real type-19 fight naturally and match every final HP/death/barrier with the durable record; the exact 400 reward settles once');
  assert.equal((await ask(18131,{})).all_num,0);assert.equal(snapshot().war.usedTimes,1);report.checks.push('No ranking boxes are generated during the challenge stage');
  await clock(warStart+12*3600+1);await login();await open();const closed=await ask(18125,{});assert.equal(closed.status,0);assert.equal(closed.challenge_times,1);
  await page.evaluate(()=>GldWrCtrl.gInst().showAward());await page.waitForFunction(()=>ViewMgr.gInst().getViewByName(ViewConst.gldWrAward)?.awardCltn?.source?.length===1);
  const info=await ask(18131,{});assert.equal(info.type,1);assert.deepEqual(info.award_list,[]);await page.waitForTimeout(800);await page.evaluate(()=>ViewMgr.gInst().closeExceptPointView({[ViewConst.mainUpUi]:true,[ViewConst.gldWrUi]:true,[ViewConst.gldWrAward]:true}));await shot('05-unopened-box');
  const pre=balances();start=report.packets.length;await page.evaluate(()=>ViewMgr.gInst().getViewByName(ViewConst.gldWrAward).lsAward.getChildAt(0).group.dispatchEventWith(egret.TouchEvent.TOUCH_TAP,true));
  const claim=await wait(start,18132);assert.equal(claim.code,0,claim.msg);assert.ok(claim.award_id>0);const awarded=data.records('guild_war_new_data','guild_newwar_award').find(r=>r.award_id===claim.award_id),expected={...pre};for(const d of Object.values(awarded.award))expected[balanceKey(d)]+=Number(d.num);assert.deepEqual(balances(),expected);
  await page.waitForFunction(()=>GldWrCtrl.gInst().awardInfo.boxLs[0].isDone);await shot('06-opened-box');const keep=snapshot();assert.equal((await ask(18132,{pos:1})).code,1);assert.deepEqual(snapshot(),keep);report.checks.push('The real champion-box renderer opens once after settlement, grants the exact weighted-config reward and records a shared durable claim; replayed claims grant nothing');
  await login();assert.deepEqual(snapshot(),keep);assert.deepEqual(balances(),expected);await open();await page.evaluate(()=>GldWrCtrl.gInst().showAward());await page.waitForFunction(()=>ViewMgr.gInst().getViewByName(ViewConst.gldWrAward)?.awardCltn?.source?.[0]?.isDone);assert.equal(await page.evaluate(()=>ViewMgr.gInst().getViewByName(ViewConst.gldWrAward).lbTitle.text),'军团战冠军宝箱');await page.evaluate(()=>ViewMgr.gInst().closeExceptPointView({[ViewConst.mainUpUi]:true,[ViewConst.gldWrUi]:true,[ViewConst.gldWrAward]:true}));await shot('07-cold-login');report.checks.push('Cold login preserves the battle count, main/war formations, shared ranks, exact rewards and claimed box');
  report.nativeErrors.push(...await page.evaluate(()=>__warErrors));assert.deepEqual(report.errors,[]);assert.deepEqual(report.nativeErrors,[]);assert.deepEqual(report.failedRequests,[]);report.passed=true;
 }catch(error){report.passed=false;report.error=error.stack||String(error);report.debug=await page?.evaluate(()=>({errors:globalThis.__warErrors,visible:Object.keys(ViewConst).filter(k=>typeof ViewConst[k]==='string'&&ViewMgr.gInst().getViewByName(ViewConst[k])?.visible),base:GldWrCtrl.gInst().wrBaseDt,entered:GldWrCtrl.gInst().isEnter,embType:EmbattleCtrl.gInst().embType})).catch(()=>null);await page?.screenshot({path:path.join(output,'failure.png')}).catch(()=>{});}
 finally{
  if(clockChanged)try{await ask(10110,{cmd:'恢复服务器时间'});report.clockRestored=true;}catch(error){report.clockRestored=false;report.clockError=String(error);report.passed=false;}
  await fs.writeFile(path.join(output,'report.json'),json(report));await browser.close();
 }
 console.log(json({output,passed:report.passed,clockRestored:report.clockRestored,checks:report.checks,error:report.error}));if(!report.passed)process.exitCode=1;
}
main().catch(error=>{console.error(error);process.exitCode=1});
