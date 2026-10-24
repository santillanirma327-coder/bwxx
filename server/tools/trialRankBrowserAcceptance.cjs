// Isolated real trial wave, daily rank mail arrival, native claim and offline relogin.
const assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path');
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright-core');
async function main(){
 const {Db}=await import('../src/db/db.ts'),{Repo}=await import('../src/db/repo.ts'),{Player}=await import('../src/game/player.ts');
 const {createHero}=await import('../src/game/modules/hero.ts'),{getDungeonSave}=await import('../src/game/services/dungeonState.ts');
 const {getByLabel}=await import('../src/game/services/wallet.ts'),{decode,ByteReader}=await import('../src/net/codec.ts');
 const stamp=Date.now(),root=path.resolve(__dirname,'../data/runtime-verification'),dbFile=path.join(root,'game.db'),output=path.join(root,'trial-rank-browser-'+stamp);await fs.mkdir(output,{recursive:true});
 const report={isolatedFixture:true,errors:[],failedRequests:[],checks:[]},json=v=>JSON.stringify(v,(_,v)=>typeof v==='bigint'?String(v):v,2);
 const withRepo=fn=>{const db=new Db(dbFile);try{return fn(new Repo(db));}finally{db.close();}};
 const roles=withRepo(repo=>[0,9].map((best,i)=>{const account='trial_rank_'+stamp+'_'+i,a=repo.findOrCreateAccount({account,zoneId:1});
  const p=new Player(repo,repo.createRole({accountId:a.id,zoneId:1,name:'荆州榜'+String(stamp).slice(-4)+i,lev:200,career:0,sex:1,realm:0,gold:0}));
  p.set('hero',{heroes:[createHero(105010,1,600,12)],next_id:2,max_num:100,buy_count:0});p.set('formation',{pos:{'4':1},trial:{'4':1}});getDungeonSave(p).trial.best=best;p.markDirty('dungeon');assert.equal(p.flush(true),true);return{account,rid:p.rid};}));report.roles=roles;
 const state=role=>withRepo(repo=>{const p=new Player(repo,repo.getRole(role.rid));return{strategy:getByLabel(p,'strategy'),heroExp:getByLabel(p,'hero_exp'),gold:getByLabel(p,'gold'),mails:repo.listMails(role.rid,200),dungeon:repo.loadModule(role.rid,'dungeon',{})};});
 const marker=()=>withRepo(repo=>JSON.parse(repo.getGlobal('trial:rankDay:1')));
 const recv=JSON.parse(await fs.readFile(path.join(__dirname,'../data/protocol/recv.json'))),packets=[];
 const browser=await chromium.launch({channel:'msedge',headless:true,args:['--disable-background-timer-throttling','--disable-renderer-backgrounding']}),page=await browser.newPage({viewport:{width:900,height:1000}});
 page.on('pageerror',e=>report.errors.push(e.stack||e.message));page.on('requestfailed',r=>report.failedRequests.push(r.url()));page.on('response',r=>{if(r.status()>=400)report.failedRequests.push({url:r.url(),status:r.status()});});
 page.on('websocket',ws=>ws.on('framereceived',f=>{if(typeof f.payload==='string')return;const b=Buffer.from(f.payload),cmd=b.readUInt16LE(4);if(recv[cmd])packets.push({cmd,data:decode(recv[cmd],new ByteReader(b.subarray(6)))});}));
 const wait=async(start,cmd)=>{const until=Date.now()+25000;while(Date.now()<until){const p=packets.slice(start).find(p=>p.cmd===cmd);if(p)return p.data;await page.waitForTimeout(50);}throw Error('Missing response '+cmd);};
 const native=async(cmd,fn,args)=>{const start=packets.length;await page.evaluate(fn,args);return wait(start,cmd);};
 const ask=(cmd,data={})=>native(cmd,({cmd,data})=>NetMgr.gInst().sendMsg(cmd,data),{cmd,data});
 const login=async(role=roles[0])=>{await page.goto('http://127.0.0.1:19000/index.html');await page.waitForFunction(()=>globalThis.LoginCtrl?.gLoginCtrl?.m_sltPoy);await page.evaluate(a=>LoginCtrl.gInst().startLogin(a),role.account);await page.waitForFunction(()=>!!LoginCtrl.gInst().m_curSelectServerData);await page.evaluate(()=>LoginCtrl.gInst().connectServer());await page.waitForFunction(()=>!!RoleCtrl.gInst().getRoleInfo()&&HangupCtrl.gInst().m_curStageId>0);await page.waitForTimeout(700);await page.evaluate(()=>ViewMgr.gInst().closeExceptPointView({[ViewConst.mainUpUi]:true}));};
 let clockChanged=false;try{
  await login();clockChanged=true;await ask(10110,{cmd:'设服务器时间 2026-10-26 12:00:00'});await login();assert.equal(marker().day,'2026-10-26');
  await page.evaluate(()=>{globalThis.__trialRankFinishes=[];const m=EntityMgr.gInst(),finish=m.finishRoundFight;m.finishRoundFight=function(...args){if(this.getIsFighting()&&FightCtrl.gInst().getFightType()===5)__trialRankFinishes.push(ETCtrl.gInst().fightId);return finish.apply(this,args);};ETCtrl.gInst().sd11030(1);ETCtrl.gInst().opEBuffUi(null);});
  await page.waitForFunction(()=>ViewMgr.gInst().getViewByName(ViewConst.eTBfUi)?.cp2?.numChildren===3);const start=packets.length;
  await page.evaluate(()=>ViewMgr.gInst().getViewByName(ViewConst.eTBfUi).cp2.getChildAt(0).cp2.dispatchEventWith(egret.TouchEvent.TOUCH_TAP,true));
  const challenge=await wait(start,11031);assert.equal(challenge.res,1);assert.equal(challenge.is_win,1);assert.deepEqual(challenge.ids.map(i=>i.id),[1,2,3,4,5]);
  const until=Date.now()+300000;let lastLog=0;while(await page.evaluate(()=>__trialRankFinishes.length<5||EntityMgr.gInst().getIsFighting())){assert.ok(Date.now()<until,'Native trial did not finish all five stages');if(Date.now()-lastLog>15000){lastLog=Date.now();console.log(json(await page.evaluate(()=>({stage:ETCtrl.gInst().fightId,round:EntityMgr.gInst().m_curRoundIndex,finishes:__trialRankFinishes}))));}await page.waitForTimeout(200);}
  assert.deepEqual(await page.evaluate(()=>__trialRankFinishes),[1,2,3,4,5]);assert.equal(state(roles[0]).dungeon.trial.best,5);
  const ranks=marker().entries.sort((a,b)=>b.best-a.best||a.rid-b.rid);report.ranks=roles.map(r=>({rid:r.rid,rank:ranks.findIndex(e=>e.rid===r.rid)+1}));assert.ok(report.ranks.every(r=>r.rank>0&&r.rank<=50));
  const before=state(roles[0]);await page.evaluate(()=>ViewMgr.gInst().closeExceptPointView({[ViewConst.mainUpUi]:true}));const midnightStart=packets.length;
  await ask(10110,{cmd:'设服务器时间 2026-10-27 00:00:00'});
  const mailTitle='守卫荆州排行奖励 2026-10-26';let winnerMail,offlineMail;const deadline=Date.now()+20000;
  while(!winnerMail||!offlineMail){winnerMail=state(roles[0]).mails.find(m=>m.title===mailTitle);offlineMail=state(roles[1]).mails.find(m=>m.title===mailTitle);assert.ok(Date.now()<deadline,'World heartbeat did not settle online and offline ranks');if(!winnerMail||!offlineMail)await page.waitForTimeout(250);}
  await wait(midnightStart,16000);assert.equal(marker().day,'2026-10-27');report.mails=[winnerMail,offlineMail];assert.equal(state(roles[0]).strategy,before.strategy);
  const award=JSON.parse(winnerMail.items).items,points=award.find(i=>i.base_id===17).quantity,exp=award.find(i=>i.base_id===13).quantity;
  await page.evaluate(()=>EmailCtrl.gInst().openElUi());await page.waitForFunction(()=>ViewMgr.gInst().getViewByName(ViewConst.emailUi)?.cp9?.numChildren>0);await page.waitForTimeout(400);
  assert.equal((await native(16002,title=>{const l=ViewMgr.gInst().getViewByName(ViewConst.emailUi).cp9;for(let i=0;i<l.numChildren;i++){const r=l.getChildAt(i);if(r.data.sub===title){r.cp0.dispatchEventWith(egret.TouchEvent.TOUCH_TAP,true);return;}}throw Error('Trial ranking mail row missing');},mailTitle)).code,1);
  await page.waitForFunction(()=>ViewMgr.gInst().getViewByName(ViewConst.emailInfoUi)?.cp18?.visible);await page.waitForTimeout(400);await page.screenshot({path:path.join(output,'01-daily-ranking-mail.png')});
  assert.equal((await native(16004,()=>ViewMgr.gInst().getViewByName(ViewConst.emailInfoUi).cp18.dispatchEventWith(egret.TouchEvent.TOUCH_TAP,true))).code,1);
  const claimed=state(roles[0]);assert.equal(claimed.strategy-before.strategy,points);assert.equal(claimed.heroExp-before.heroExp,exp);assert.equal(claimed.gold,before.gold);assert.equal(claimed.mails.find(m=>m.id===winnerMail.id).status,3);
  await login();assert.equal(state(roles[0]).strategy,claimed.strategy);assert.equal(state(roles[0]).heroExp,claimed.heroExp);
  assert.equal((await native(16004,id=>{const n=new int64(0,0);n.dataNum=id;EmailCtrl.gInst().send16004(n);},winnerMail.id)).code,1);assert.equal(state(roles[0]).strategy,claimed.strategy);
  await ask(10110,{cmd:'设服务器时间 2026-10-26 23:59:59'});await ask(11030,{sign:1});await page.waitForTimeout(11000);assert.equal(state(roles[0]).mails.filter(m=>m.title===mailTitle).length,1);
  await login(roles[1]);assert.equal(state(roles[1]).mails.filter(m=>m.title===mailTitle).length,1);assert.equal(state(roles[1]).mails.find(m=>m.id===offlineMail.id).status,0);
  await page.evaluate(()=>EmailCtrl.gInst().openElUi());await page.waitForFunction(()=>EmailCtrl.gInst().mailDat?.list?.some(m=>m.sub==='守卫荆州排行奖励 2026-10-26'));await page.waitForTimeout(400);await page.screenshot({path:path.join(output,'02-offline-mail-relogin.png')});
  report.checks.push('Five genuine native trial finishes update durable daily leaderboard; Shanghai midnight heartbeat mails online and offline ranked players once; actual native read/claim grants configured strategy and hero experience; relogin and backwards clock preserve claims and no duplicate mail');
  assert.deepEqual(report.errors,[]);assert.deepEqual(report.failedRequests,[]);report.passed=true;
 }catch(e){report.passed=false;report.failure=e.stack||String(e);process.exitCode=1;await page.screenshot({path:path.join(output,'failure.png')}).catch(()=>{});
 }finally{if(clockChanged)try{await ask(10110,{cmd:'恢复服务器时间'});report.clockRestored=true;}catch(e){report.clockFailure=String(e);report.passed=false;process.exitCode=1;}await fs.writeFile(path.join(output,'report.json'),json(report));await fs.writeFile(path.join(output,'packets.json'),json(packets));await browser.close();console.log(json({output,...report}));}
}
main().catch(e=>{console.error(e);process.exitCode=1;});
