const assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path');
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright-core');
async function main(){
 const {Db}=await import('../src/db/db.ts'),{Repo}=await import('../src/db/repo.ts'),{Player}=await import('../src/game/player.ts');
 const {createHero}=await import('../src/game/modules/hero.ts'),{getByLabel,addByLabel}=await import('../src/game/services/wallet.ts');
 const {countItem}=await import('../src/game/services/item.ts'),{decode,ByteReader}=await import('../src/net/codec.ts');
 const stamp=Date.now(),root=path.resolve(__dirname,'../data/runtime-verification'),output=path.join(root,'quick-activity-browser-'+stamp);await fs.mkdir(output,{recursive:true});
 const report={isolatedFixture:true,checks:[],errors:[],failedRequests:[]},json=v=>JSON.stringify(v,(_,v)=>typeof v==='bigint'?String(v):v,2);
 const withRepo=fn=>{const db=new Db(path.join(root,'game.db'));try{return fn(new Repo(db));}finally{db.close();}};
 const season=()=>withRepo(repo=>JSON.parse(repo.getGlobal('quickActivity:season:1')||'null'));
 const start=Math.max(Date.parse('2026-10-26T00:00:00+08:00')/1000,(season()?.term.start||0)+7*86400);
 const date=t=>new Date((t+28800)*1000).toISOString().slice(0,10),testDay=date(start+86400),endDay=date(start+7*86400),mailTitle='速战达人排行奖励 '+date(start);
 report.startDay=date(start);
 const roles=withRepo(repo=>[0,1].map(i=>{
  const account='quick_native_'+stamp+'_'+i,a=repo.findOrCreateAccount({account,zoneId:1});
  const p=new Player(repo,repo.createRole({accountId:a.id,zoneId:1,name:'速战'+String(stamp).slice(-5)+i,lev:200,career:0,sex:1,realm:0,gold:0}));
  p.set('hero',{heroes:[createHero(105010,1,100,10)],next_id:2,max_num:100,buy_count:0});p.set('formation',{pos:{'4':1}});
  p.set('hangup',{cur_id:1,last_time:start+86400+12*3600,reward_ids:[],free_used:0,buy_used:0,passCount:0});
  addByLabel(p,'gold',2000);assert.equal(p.flush(true),true);return{account,rid:p.rid};
 }));report.roles=roles;
 const state=role=>withRepo(repo=>{
  const p=new Player(repo,repo.getRole(role.rid));return{gold:getByLabel(p,'gold'),exp:getByLabel(p,'hero_exp'),strategy:getByLabel(p,'strategy'),
   fragment:countItem(p,105110),map:countItem(p,1000100),draw:countItem(p,1000090),
   activity:repo.loadModule(p.rid,'quickActivity',{}),hangup:repo.loadModule(p.rid,'hangup',{}),mails:repo.listMails(p.rid,200)};
 });
 const recv=JSON.parse(await fs.readFile(path.join(__dirname,'../data/protocol/recv.json'))),packets=[];
 const browser=await chromium.launch({channel:'msedge',headless:true,args:['--disable-background-timer-throttling','--disable-renderer-backgrounding']});
 const page=await browser.newPage({viewport:{width:900,height:1000}});
 page.on('pageerror',e=>report.errors.push(e.stack||e.message));page.on('requestfailed',r=>report.failedRequests.push(r.url()));
 page.on('response',r=>{if(r.status()>=400)report.failedRequests.push(r.url());});
 page.on('websocket',ws=>ws.on('framereceived',f=>{if(typeof f.payload==='string')return;const b=Buffer.from(f.payload),cmd=b.readUInt16LE(4);if(recv[cmd])packets.push({cmd,data:decode(recv[cmd],new ByteReader(b.subarray(6)))});}));
 const wait=async(start,cmd)=>{const end=Date.now()+25000;while(Date.now()<end){const p=packets.slice(start).find(p=>p.cmd===cmd);if(p)return p.data;await page.waitForTimeout(50);}throw Error('Missing native response '+cmd);};
 const native=async(cmd,fn,args)=>{const start=packets.length;await page.evaluate(fn,args);return wait(start,cmd);};
 const ask=(cmd,data={})=>native(cmd,({cmd,data})=>NetMgr.gInst().sendMsg(cmd,data),{cmd,data});
 const clean=async(keep={})=>{
  await page.waitForTimeout(650);await page.evaluate(keep=>ViewMgr.gInst().closeExceptPointView({[ViewConst.mainUpUi]:true,...keep}),keep);
 };
 const login=async(role=roles[0])=>{
  await page.goto('http://127.0.0.1:19000/index.html');await page.waitForFunction(()=>globalThis.LoginCtrl?.gLoginCtrl?.m_sltPoy);
  await page.evaluate(account=>LoginCtrl.gInst().startLogin(account),role.account);await page.waitForFunction(()=>!!LoginCtrl.gInst().m_curSelectServerData);
  await page.evaluate(()=>LoginCtrl.gInst().connectServer());await page.waitForFunction(()=>!!RoleCtrl.gInst().getRoleInfo()&&HangupCtrl.gInst().m_curStageId>0);await clean();
 };
 const openActivity=async()=>{
  await clean();await page.evaluate(()=>DesenoActivityCtrl.gInst().openDesenoActivityUi(7));
  await page.waitForFunction(()=>ViewMgr.gInst().getViewByName(ViewConst.desenoActivityUi)?.m_pageGroup[7]?.listCollection?.length>0);
  await page.waitForTimeout(600);
 };
 const fast=async()=>{
  await page.evaluate(()=>HangupCtrl.gInst().openQuickView());await page.waitForFunction(()=>!!ViewMgr.gInst().getViewByName(ViewConst.hgQuickUi)?.quickBtnGroup);
  const result=await native(14105,()=>ViewMgr.gInst().getViewByName(ViewConst.hgQuickUi).quickBtnGroup.dispatchEventWith(egret.TouchEvent.TOUCH_TAP,true));
  assert.equal(result.res,1);await clean();
 };
 let clockChanged=false;
 try{
  await login();clockChanged=true;await ask(10110,{cmd:'设服务器时间 '+testDay+' 12:00:00'});await login();
  const before=state(roles[0]);
  for(let i=1;i<=4;i++){await fast();assert.equal(state(roles[0]).activity.times,i);}
  assert.equal(state(roles[0]).gold,before.gold-210);
  await login(roles[1]);await fast();assert.equal(state(roles[1]).activity.times,1);
  await login();await openActivity();
  const info=await native(19043,()=>DesenoActivityCtrl.gInst().send19043(1301));assert.equal(info.times,4);assert.deepEqual(info.list.slice(0,3).map(r=>r.status),[1,1,0]);
  const gainBefore=state(roles[0]);
  for(const times of [1,4]){
   await page.waitForFunction(times=>{const l=ViewMgr.gInst().getViewByName(ViewConst.desenoActivityUi)?.m_pageGroup[7]?.list;for(let i=0;l&&i<l.numChildren;i++){const row=l.getChildAt(i);if(row.data?.times===times&&row.buyBtn.visible)return true;}return false;},times);
   const reply=await native(19045,times=>{
    const l=ViewMgr.gInst().getViewByName(ViewConst.desenoActivityUi).m_pageGroup[7].list;
    for(let i=0;i<l.numChildren;i++){const row=l.getChildAt(i);if(row.data?.times===times){row.buyBtn.dispatchEventWith(egret.TouchEvent.TOUCH_TAP,true);return;}}
   },times);assert.equal(reply.res,1);
   await clean({desenoActivityUi:true});
  }
  const gained=state(roles[0]);assert.equal(gained.fragment-gainBefore.fragment,10);assert.equal(gained.map-gainBefore.map,2);assert.equal(gained.exp-gainBefore.exp,100000);assert.equal(gained.gold,gainBefore.gold);
  assert.equal((await native(19045,()=>DesenoActivityCtrl.gInst().send19045(1301,1))).res,0);
  const claimed=await native(19043,()=>DesenoActivityCtrl.gInst().send19043(1301));assert.deepEqual(claimed.list.slice(0,3).map(r=>r.status),[2,2,0]);
  await clean({desenoActivityUi:true});await page.waitForTimeout(500);await page.screenshot({path:path.join(output,'01-real-cumulative-rewards.png')});
  report.checks.push('Five native quick-button operations (four paid/free plus one second role) persist real totals; 210 gold exact, native 1/4 reward buttons grant 10 fragments, 2 maps, 100k hero exp and reject duplicate');
  const rank=await native(15001,()=>RankCtrl.gInst().send15001(10,1,50));assert.equal(Number(rank.list[0].role_id),roles[0].rid);assert.equal(Number(rank.list[0].val1),4);assert.equal(Number(rank.list[1].role_id),roles[1].rid);assert.equal(rank.self_rank,1);
  await page.evaluate(()=>ViewMgr.gInst().getViewByName(ViewConst.desenoActivityUi).m_pageGroup[7].rankBtn.dispatchEventWith(egret.TouchEvent.TOUCH_TAP,true));
  await page.waitForFunction(()=>!!ViewMgr.gInst().getViewByName(ViewConst.rankQuickUi)?.listCollection?.length);await page.waitForTimeout(800);await page.screenshot({path:path.join(output,'02-real-offline-rank.png')});
  await login();assert.deepEqual(state(roles[0]).activity,gained.activity);
  await ask(10110,{cmd:'设服务器时间 '+endDay+' 00:00:00'});
  const deadline=Date.now()+20000;while(!season()?.settled){assert.ok(Date.now()<deadline,'Activity heartbeat settlement missing');await page.waitForTimeout(250);}
  const mail=state(roles[0]).mails.find(m=>m.title===mailTitle);assert.ok(mail);assert.equal(state(roles[1]).mails.filter(m=>m.title===mailTitle).length,1);
  const mailBefore=state(roles[0]);await page.evaluate(()=>EmailCtrl.gInst().openElUi());
  await page.waitForFunction(title=>EmailCtrl.gInst().mailDat?.list?.some(m=>m.sub===title)&&ViewMgr.gInst().getViewByName(ViewConst.emailUi)?.cp9?.numChildren>0,mailTitle);
  assert.equal((await native(16002,title=>{
   const l=ViewMgr.gInst().getViewByName(ViewConst.emailUi).cp9;
   for(let i=0;i<l.numChildren;i++){const row=l.getChildAt(i);if(row.data.sub===title){row.cp0.dispatchEventWith(egret.TouchEvent.TOUCH_TAP,true);return;}}
   throw Error('Native activity mail missing');
  },mailTitle)).code,1);
  await page.waitForFunction(()=>ViewMgr.gInst().getViewByName(ViewConst.emailInfoUi)?.cp18?.visible);
  await clean({emailUi:true,emailInfoUi:true});await page.screenshot({path:path.join(output,'03-period-rank-mail.png')});
  assert.equal((await native(16004,()=>ViewMgr.gInst().getViewByName(ViewConst.emailInfoUi).cp18.dispatchEventWith(egret.TouchEvent.TOUCH_TAP,true))).code,1);
  const mailAfter=state(roles[0]);assert.equal(mailAfter.gold-mailBefore.gold,1000);assert.equal(mailAfter.strategy-mailBefore.strategy,4000);assert.equal(mailAfter.draw-mailBefore.draw,10);
  await login();assert.equal(state(roles[0]).gold,mailAfter.gold);assert.equal(state(roles[0]).strategy,mailAfter.strategy);
  await ask(10110,{cmd:'设服务器时间 '+testDay+' 12:00:00'});
  assert.equal((await native(19045,()=>DesenoActivityCtrl.gInst().send19045(1301,1))).res,0);
  assert.equal(state(roles[0]).mails.filter(m=>m.title===mailTitle).length,1);
  report.checks.push('Real type10 native board ranks offline second role; relogin preserves claims; weekly heartbeat mails both once, real mail claim grants configured 1000 gold/4000 strategy/10 draw tokens and survives relogin/backwards clock');
  assert.deepEqual(report.errors,[]);assert.deepEqual(report.failedRequests,[]);report.passed=true;
 }catch(e){report.passed=false;report.failure=e.stack||String(e);process.exitCode=1;await page.screenshot({path:path.join(output,'failure.png')}).catch(()=>{});}
 finally{
  if(clockChanged)try{await ask(10110,{cmd:'恢复服务器时间'});report.clockRestored=true;}catch(e){report.passed=false;report.clockFailure=String(e);process.exitCode=1;}
  await fs.writeFile(path.join(output,'report.json'),json(report));await fs.writeFile(path.join(output,'packets.json'),json(packets));
  await browser.close();console.log(json({output,...report}));
 }
}
main().catch(e=>{console.error(e);process.exitCode=1;});
