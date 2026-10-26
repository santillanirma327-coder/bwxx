// Real arena request and durable replay using new isolated roles with explicitly seeded cultivation.
const assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path');
const {chromium,settings}=require('./browserRuntime.cjs');
async function main(){
 const runtime=settings();assert.ok(runtime.dbFile.replaceAll('\\','/').includes('/runtime-verification/rune-combat/'));
 const {Db}=await import('../src/db/db.ts'),{Repo}=await import('../src/db/repo.ts'),{Player}=await import('../src/game/player.ts');
 const {GameData}=await import('../src/data/configLoader.ts'),{createHero}=await import('../src/game/modules/hero.ts');
 const {decode,ByteReader}=await import('../src/net/codec.ts');
 const data=new GameData(path.resolve(__dirname,'../data/config')),stamp=Date.now(),output=path.join(runtime.outputRoot,'rune-arena-'+stamp);await fs.mkdir(output,{recursive:true});
 const json=v=>JSON.stringify(v,(_,v)=>typeof v==='bigint'?String(v):v,2),withRepo=fn=>{const db=new Db(runtime.dbFile);try{return fn(new Repo(db))}finally{db.close()}};
 const roles=withRepo(repo=>[0,1].map(i=>{
  const account='rune_arena_'+stamp+'_'+i,a=repo.findOrCreateAccount({account,zoneId:1});
  const p=new Player(repo,repo.createRole({accountId:a.id,zoneId:1,name:'兵符实战'+String(stamp).slice(-4)+i,lev:220,career:0,sex:1,realm:1,gold:0}));
  const bases=process.argv.includes('--quick')?[105010,105060,105070]:[105010,105060,305030,105070];
  p.set('hero',{heroes:bases.map((base,id)=>createHero(base,id+1,i?200:330,i?7:15)),next_id:bases.length+1,max_num:100,buy_count:0});
  p.set('formation',{pos:Object.fromEntries(bases.map((_,i)=>[i+1,i+1]))});
  const heroes=p.get('hero',()=>({heroes:[]})).heroes;
  for(const [id,h]of heroes.entries())h.rune_id=(process.argv.includes('--triggers')?[9006002,9006003,9006004,9006006]:[9005006,9006005,9006006,9006001])[id];p.markDirty('hero');
  p.set('rune',{runes:heroes.map(h=>h.rune_id),books:[]});assert.ok(p.flush(true));return{account,rid:p.rid};
 }));
 withRepo(repo=>{for(const [i,r]of roles.entries())repo.saveModule(r.rid,'arena',{point:1000,free_count:3,buy_count:0,total_count:0,claimed_targets:[],seed:1,logs:[],opponent_ids:[roles[1-i].rid]})});
 const state=()=>withRepo(repo=>{const p=new Player(repo,repo.getRole(roles[0].rid));return{rune:p.read('rune'),heroes:p.read('hero'),arena:p.read('arena'),bag:p.read('bag')}});
 const report={origin:runtime.origin,roles,seededCultivation:true,checks:[],packets:[],errors:[],nativeErrors:[],failedRequests:[]};
 const recv=JSON.parse(await fs.readFile(path.join(__dirname,'../data/protocol/recv.json'))),browser=await chromium.launch({headless:true,args:['--disable-background-timer-throttling','--disable-renderer-backgrounding']});let page;
 const wait=async(start,cmd)=>{for(let i=0;i<400;i++){const p=report.packets.slice(start).find(p=>p.cmd===cmd);if(p)return p.data;await page.waitForTimeout(50)}throw Error('Missing '+cmd)};
 const login=async()=>{if(page)await page.close();page=await browser.newPage({viewport:{width:900,height:1000}});
  page.on('pageerror',e=>report.errors.push(e.stack||e.message));page.on('console',m=>{if(m.type()==='error')(report.consoleErrors??=[]).push(m.text())});
  page.on('requestfailed',r=>report.failedRequests.push({url:r.url(),error:r.failure()?.errorText}));page.on('response',r=>{if(r.status()>=400)report.failedRequests.push({url:r.url(),status:r.status()})});
  page.on('websocket',ws=>{assert.equal(new URL(ws.url()).port,process.env.WS_PORT);ws.on('framereceived',frame=>{if(typeof frame.payload==='string')return;const b=Buffer.from(frame.payload),cmd=b.readUInt16LE(4);if([14201,14202,14002,14009].includes(cmd))report.packets.push({cmd,data:decode(recv[cmd],new ByteReader(b.subarray(6)))})});});
  await page.goto(runtime.origin+'/index.html');await page.waitForFunction(()=>globalThis.LoginCtrl?.gLoginCtrl?.m_sltPoy);await page.evaluate(a=>LoginCtrl.gInst().startLogin(a),roles[0].account);
  await page.waitForFunction(()=>!!LoginCtrl.gInst().m_curSelectServerData);await page.evaluate(()=>LoginCtrl.gInst().connectServer());await page.waitForFunction(()=>!!RoleCtrl.gInst().getRoleInfo()&&HangupCtrl.gInst().m_curStageId>0);
  await page.evaluate(()=>{globalThis.__bookErrors=[];globalThis.__bookFinished=[];const net=NetMgr.gInst(),dispatch=net.dispatchEvent;net.dispatchEvent=function(e){try{return dispatch.apply(this,arguments)}catch(error){__bookErrors.push(error.stack||String(error));throw error}};
   const mgr=EntityMgr.gInst(),finish=mgr.finishRoundFight;mgr.finishRoundFight=function(...args){if(this.getIsFighting()&&FightCtrl.gInst().m_roundFightData?.type===7){const rec=FightCtrl.gInst().m_roundFightData;__bookFinished.push({actors:rec.role_list.flatMap(role=>role.hero_list.map(h=>{const a=this.getHeroById(h.id,role.group),v=k=>{const x=a?.getFightAttri(k);return Number(x?.dataNum??x??0)};return{group:role.group,id:h.id,hp:v('curHp'),shield:v('yujia'),dead:!a||a.getIsDead()}}))})}return finish.apply(this,args)};
   ViewMgr.gInst().closeExceptPointView({[ViewConst.mainUpUi]:true});GlobalCtrl.gInst().curSpeedIndex=GlobalCtrl.gInst().maxSpeedIndex;
  });
 };
 const settled=async(count,record)=>{let previous='',changed=Date.now(),started=Date.now(),logged=0;
  while(await page.evaluate(count=>__bookFinished.length<count||EntityMgr.gInst().getIsFighting(),count)){
   const cursor=await page.evaluate(()=>[EntityMgr.gInst().m_curRoundIndex,EntityMgr.gInst().m_curFrameParentIndex,EntityMgr.gInst().m_curFrameChildIndex].join(':'));
   if(cursor!==previous){previous=cursor;changed=Date.now()}assert.ok(Date.now()-changed<60000,'Native arena stalled '+cursor);
   if(Date.now()-logged>15000){logged=Date.now();console.log(json({playback:count,cursor}))}
   assert.ok(Date.now()-started<Math.max(180000,record.round_list.reduce((n,r)=>n+r.skill_action_list.length,0)*6500),'Native arena timeout');await page.waitForTimeout(250);
  }
  const finished=await page.evaluate(()=>__bookFinished.at(-1));for(const stat of record.hero_stat.filter(s=>s.id)){
   const actor=finished.actors.find(a=>a.group===stat.group&&a.id===stat.id);assert.equal(actor?.dead,!!stat.is_die);
   const hp=(stat.group===1?record.our_hp_left:record.foe_hp_left)[stat.id];assert.equal(actor.hp,hp,`Native HP ${stat.group}:${stat.id}`);
   if(stat.is_die)assert.equal(actor.shield,0,`Dead actor retained barrier ${stat.group}:${stat.id}`);
  }return finished;
 };
 try{
  await login();let start=report.packets.length;await page.evaluate(()=>ArenaCtrl.gInst().opAnUi());const before=await wait(start,14201);
  await page.waitForFunction(rid=>ArenaCtrl.gInst().m_enemyList?.some(e=>Number(e.id.dataNum??e.id)===rid),roles[1].rid);
  assert.ok(before.enemy_list.some(e=>Number(e.id)===roles[1].rid&&e.is_robot===0));await page.screenshot({path:path.join(output,'01-arena.png')});
  start=report.packets.length;await page.evaluate(rid=>{const e=ArenaCtrl.gInst().m_enemyList.find(e=>Number(e.id.dataNum??e.id)===rid);if(!e)throw Error('Native opponent absent');ArenaCtrl.gInst().reqChnlgeEmy(e.order,e.id)},roles[1].rid);
  assert.equal((await wait(start,14202)).res,1);const wire=await wait(start,14002);assert.equal(wire.type,7);
  const saved=state();assert.deepEqual(saved.heroes.heroes.map(h=>h.rune_id).slice(0,3),process.argv.includes('--triggers')?[9006002,9006003,9006004]:[9005006,9006005,9006006]);const id=Number(saved.arena.logs[0].record_id),record=withRepo(repo=>repo.getBattleRecord(1,id));assert.ok(record);await fs.writeFile(path.join(output,'record.json'),json(record));
  console.log(json({started:true,rounds:record.round_list.length,actions:record.round_list.reduce((n,r)=>n+r.skill_action_list.length,0)}));
  await page.waitForFunction(()=>EntityMgr.gInst().getIsFighting()&&EntityMgr.gInst().m_roundFrameData&&EntityMgr.gInst().m_roundFightNode?.m_bonesActorGroup?.filter(Boolean).some(a=>a.getBodyIsLoaded()));await page.screenshot({path:path.join(output,'02-playing.png')});report.finished=await settled(1,record);
  assert.equal(saved.arena.total_count,1);assert.equal(saved.arena.free_count,2);assert.deepEqual(saved.rune,state().rune);report.checks.push('Original arena entry challenges a real saved defender; both saved equipped-rune snapshots participate and native end HP/deaths match durable battle record');
  await page.screenshot({path:path.join(output,'03-finished.png')});
  await page.evaluate(()=>{ViewMgr.gInst().closeExceptPointView({[ViewConst.mainUpUi]:true});ArenaCtrl.gInst().opAnUi()});
  await page.waitForFunction(id=>ArenaCtrl.gInst().m_recordsData.some(r=>Number(r.record_id.dataNum??r.record_id.m_lowInt)===id),id);
  start=report.packets.length;await page.evaluate(id=>{const c=ArenaCtrl.gInst();c.showRecordUi();c.showFightRcrd(c.m_recordsData.find(r=>Number(r.record_id.dataNum??r.record_id.m_lowInt)===id).record_id)},id);
  assert.equal((await wait(start,14009)).res,1);const replay=await wait(start,14002);assert.equal(replay.record_type,5);await settled(2,record);
  const afterReplay=state();assert.equal(afterReplay.arena.log_read_st,1);
  assert.deepEqual({...afterReplay,arena:{...afterReplay.arena,log_read_st:saved.arena.log_read_st}},saved);
  report.checks.push('Durable record replays naturally with identical final HP/deaths and no repeated settlement; opening the log only sets its read marker');
  report.nativeErrors.push(...await page.evaluate(()=>__bookErrors));await login();assert.deepEqual(state(),afterReplay);report.checks.push('Equipped runes and arena settlement survive a cold browser login');
  assert.deepEqual(report.errors,[]);assert.deepEqual(report.nativeErrors,[]);assert.deepEqual(report.failedRequests,[]);report.passed=true;
 }catch(error){report.passed=false;report.error=error.stack||String(error);await page?.screenshot({path:path.join(output,'failure.png')}).catch(()=>{});process.exitCode=1}
 finally{await fs.writeFile(path.join(output,'report.json'),json(report));await browser.close()}
 console.log(json({output,passed:report.passed,checks:report.checks,error:report.error}));
}
main().catch(error=>{console.error(error);process.exitCode=1});
