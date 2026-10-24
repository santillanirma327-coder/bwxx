// Isolated native five-board worship and guild ranking verification.
const assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path');
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright-core');
async function main(){
 const {Db}=await import('../src/db/db.ts'),{Repo}=await import('../src/db/repo.ts'),{Player}=await import('../src/game/player.ts'),{createHero}=await import('../src/game/modules/hero.ts'),{getDungeonSave}=await import('../src/game/modules/dungeon.ts');
 const {computeFightCapacity}=await import('../src/game/modules/role.ts'),{GameData}=await import('../src/data/configLoader.ts'),{decode,ByteReader}=await import('../src/net/codec.ts');
 const stamp=Date.now(),root=path.resolve(__dirname,'../data/runtime-verification'),output=path.join(root,'rank-browser-'+stamp),dbFile=path.join(root,'game.db');await fs.mkdir(output,{recursive:true});
 const report={isolatedFixture:true,account:'rank_native_'+stamp,checks:[],errors:[],failedRequests:[]};
 const withRepo=fn=>{const db=new Db(dbFile);try{return fn(new Repo(db));}finally{db.close();}};
 withRepo(repo=>{const a=repo.findOrCreateAccount({account:report.account,zoneId:1}),p=new Player(repo,repo.createRole({accountId:a.id,zoneId:1,name:'榜首'+String(stamp).slice(-5),lev:200,career:0,sex:1,realm:0,gold:1000}));report.rid=p.rid;
  p.set('hero',{heroes:[createHero(101010,1,600,1)],next_id:2,max_num:100,buy_count:0});p.set('formation',{pos:{'1':1}});
  const d=getDungeonSave(p);d.his['1010001']={dungeon_id:1010001,count:1,first_time:1,is_pass_award:0};d.trial.best=1;d.trial.next=2;p.markDirty('dungeon');
  const gid=Math.max(100,...repo.allGuilds().map(g=>g.guild_id))+1;report.guildId=gid;p.updateRole({guild_id:gid,guild_name:'榜验'+String(stamp).slice(-5),guild_job:1});
  repo.saveGuild({id:gid,name:p.row.guild_name,lev:2,exp:2000,board:'',banner:'',flagId:1,joinType:0,joinLev:18,leaderId:p.rid,createTime:Math.floor(Date.now()/1000),members:{[p.rid]:{rid:p.rid,post:1,value:0,dailyValue:0,enterTime:Math.floor(Date.now()/1000),lastLogin:0}},applies:[],skills:{},logs:[]});
  report.expectedGuildFc=computeFightCapacity(p,new GameData('data/config'));assert.equal(p.flush(true),true);
 });
 const durable=()=>withRepo(repo=>({worship:repo.loadModule(report.rid,'rankWorship',{}),wallet:repo.loadModule(report.rid,'wallet',{})}));
 const recv=JSON.parse(await fs.readFile(path.join(__dirname,'../data/protocol/recv.json'))),packets=[];
 const browser=await chromium.launch({channel:'msedge',headless:true,args:['--disable-background-timer-throttling','--disable-renderer-backgrounding']}),page=await browser.newPage({viewport:{width:900,height:1000}});
 page.on('pageerror',e=>report.errors.push(e.stack||e.message));page.on('requestfailed',r=>report.failedRequests.push(r.url()));page.on('response',r=>{if(r.status()>=400)report.failedRequests.push(r.url());});
 page.on('websocket',ws=>ws.on('framereceived',f=>{if(typeof f.payload==='string')return;const b=Buffer.from(f.payload),cmd=b.readUInt16LE(4);if(recv[cmd])packets.push({cmd,data:decode(recv[cmd],new ByteReader(b.subarray(6)))});}));
 const wait=async(start,cmd)=>{const until=Date.now()+20000;while(Date.now()<until){const p=packets.slice(start).find(p=>p.cmd===cmd);if(p)return p.data;await page.waitForTimeout(40);}throw Error('Missing response '+cmd);};
 const native=async(cmd,fn,args)=>{const start=packets.length;await page.evaluate(fn,args);return wait(start,cmd);};
 const query=type=>native(15001,type=>RankCtrl.gInst().send15001(type,1,50),type);
 const login=async()=>{await page.goto('http://127.0.0.1:19000/index.html');await page.waitForFunction(()=>globalThis.LoginCtrl?.gLoginCtrl?.m_sltPoy);await page.evaluate(a=>LoginCtrl.gInst().startLogin(a),report.account);await page.waitForFunction(()=>!!LoginCtrl.gInst().m_curSelectServerData);await page.evaluate(()=>LoginCtrl.gInst().connectServer());await page.waitForFunction(()=>!!RoleCtrl.gInst().getRoleInfo()&&HangupCtrl.gInst().m_curStageId>0);await page.waitForTimeout(700);await page.evaluate(()=>ViewMgr.gInst().closeExceptPointView({[ViewConst.mainUpUi]:true}));};
 const open=async()=>{await page.evaluate(()=>RankCtrl.gInst().showRankMainView());await page.waitForFunction(()=>ViewMgr.gInst().getViewByName(ViewConst.rankUi)?.woshipBtn5);await page.waitForTimeout(500);};
 try{
  await login();await open();for(const type of [3,4,5,6,2])assert.equal((await query(type)).is_worship,0);
  const guild=await query(6),self=guild.list.find(g=>Number(g.id)===report.guildId);assert.ok(self);assert.equal(Number(self.role_id),report.rid);assert.equal(Number(self.val1),report.expectedGuildFc);assert.equal(Number(guild.self_val1),report.expectedGuildFc);assert.equal(self.val2,2);assert.equal(self.val3,1);assert.equal(self.val4,21);
  report.checks.push('Native guild rank includes durable one-member guild, exact total FC, level, capacity, leader identity and own guild rank');
  const initial=await page.evaluate(()=>RoleCtrl.gInst().getRoleInfo().prestige);
  for(const [i,type]of [[1,3],[2,4],[3,5],[4,6],[5,2]]){
   await page.waitForFunction(i=>ViewMgr.gInst().getViewByName(ViewConst.rankUi)['woshipBtn'+i].visible,i);
   const reply=await native(15006,i=>ViewMgr.gInst().getViewByName(ViewConst.rankUi)['woshipBtn'+i].dispatchEventWith(egret.TouchEvent.TOUCH_TAP,true),i);assert.equal(reply.res,1);assert.equal(reply.type,type);
   assert.equal((await query(type)).is_worship,1);await page.waitForTimeout(350);
  }
  await page.waitForFunction(expected=>RoleCtrl.gInst().getRoleInfo().prestige===expected,initial+250);
  const {RES_ATTR}=await import('../src/game/services/attrs.ts');assert.equal(durable().wallet.res[String(RES_ATTR.prestige)],initial+250);
  assert.deepEqual(durable().worship.types,[3,4,5,6,2]);
  await page.waitForTimeout(1200);await page.evaluate(()=>ViewMgr.gInst().closeExceptPointView({[ViewConst.mainUpUi]:true,[ViewConst.rankUi]:true}));await page.waitForTimeout(500);await page.screenshot({path:path.join(output,'01-all-local-worshipped.png')});
  report.checks.push('Five real native worship buttons each grant the provisional 50 prestige once, remove their red dot and persist their independent board marker');
  const before=durable();assert.equal((await native(15006,()=>RankCtrl.gInst().send15006(6))).res,0);assert.equal((await native(15006,()=>RankCtrl.gInst().send15006(7))).res,0);assert.deepEqual(durable(),before);
  await login();await open();for(const type of [3,4,5,6,2])assert.equal((await query(type)).is_worship,1);assert.deepEqual(durable(),before);report.checks.push('Duplicate and arena worship requests cannot grant; all five native markers and exact currency survive relogin');
  assert.deepEqual(report.errors,[]);assert.deepEqual(report.failedRequests,[]);report.passed=true;
 }catch(e){report.passed=false;report.failure=e.stack||String(e);process.exitCode=1;await page.screenshot({path:path.join(output,'failure.png')}).catch(()=>{});
 }finally{await fs.writeFile(path.join(output,'report.json'),JSON.stringify(report,null,2));await fs.writeFile(path.join(output,'packets.json'),JSON.stringify(packets,(_,v)=>typeof v==='bigint'?String(v):v,2));await browser.close();console.log(JSON.stringify({output,...report},null,2));}
}
main().catch(e=>{console.error(e);process.exitCode=1;});
