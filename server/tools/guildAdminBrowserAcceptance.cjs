'use strict';
const fs=require('node:fs/promises'),path=require('node:path'),assert=require('node:assert/strict');
const {chromium,settings}=require('./browserRuntime.cjs');
async function main(){
 const rt=settings(),cold=process.argv.includes('--cold');assert.equal(rt.origin,'http://127.0.0.1:19840');assert.equal(process.env.WS_PORT,'19841');
 assert.ok(rt.dbFile.replaceAll('\\','/').includes('/runtime-verification/guild-admin-atomic/'));
 const {Db}=await import('../src/db/db.ts'),{Repo}=await import('../src/db/repo.ts'),{Player}=await import('../src/game/player.ts');
 const {createHero}=await import('../src/game/modules/hero.ts'),{decode,ByteReader}=await import('../src/net/codec.ts');
 const recv=JSON.parse(await fs.readFile(path.join(__dirname,'../data/protocol/recv.json'))),file=path.join(rt.outputRoot,'fixture.json');
 const output=path.join(rt.outputRoot,'guild-admin-browser-'+Date.now());await fs.mkdir(output,{recursive:true});
 const inDb=fn=>{const db=new Db(rt.dbFile);try{return fn(new Repo(db));}finally{db.close();}};
 let fixture=cold?JSON.parse(await fs.readFile(file,'utf8')):inDb(repo=>{
  assert.equal(repo.allRoles(1).length,0);const members={},now=Math.floor(Date.now()/1000);
  const roles=[0,1,2].map(i=>{const account='guild_admin_'+Date.now()+'_'+i,a=repo.findOrCreateAccount({account,zoneId:1});
   const p=new Player(repo,repo.createRole({accountId:a.id,zoneId:1,name:['更名团长','在线成员','离线成员'][i],lev:160,career:1,sex:1,realm:1,gold:0}));
   p.updateRole({guild_id:7201,guild_name:'管理验证',guild_job:i===0?2:0});
   p.set('hero',{heroes:[createHero(105010,1,100,5)],next_id:2,max_num:100,buy_count:0});p.set('formation',{pos:{1:1}});p.set('wallet',{res:{'-3':3000}});assert.equal(p.flush(true),true);
   members[p.rid]={rid:p.rid,post:i===0?2:0,value:0,dailyValue:0,enterTime:now,lastLogin:now};return{account,rid:p.rid};});
  repo.saveGuild({id:7201,name:'管理验证',lev:1,exp:0,board:'旧公告',banner:'',flagId:1,joinType:0,joinLev:0,leaderId:roles[0].rid,createTime:now,members,applies:[],skills:{},logs:[]});
  return{roles,name:'事务新军团',board:'改名与公告已完整保存'};
 });
 const state=()=>inDb(repo=>{const g=repo.allGuilds().find(g=>g.guild_id===7201);return{name:g.name,board:g.board,
  names:fixture.roles.map(r=>repo.getRole(r.rid).guild_name),gold:repo.loadModule(fixture.roles[0].rid,'wallet',null).res['-3'],logs:JSON.parse(g.logs).map(l=>l.content)};});
 const report={cold,checks:[],errors:[],resources:[]},browser=await chromium.launch({headless:true}),clients=[];let page;
 try{
  const login=async role=>{
   page=await browser.newPage({viewport:{width:900,height:1000}});const p=page,packets=[];
   p.on('pageerror',e=>report.errors.push(e.message));p.on('requestfailed',r=>report.resources.push(new URL(r.url()).pathname));p.on('response',r=>{if(r.status()>=400)report.resources.push(new URL(r.url()).pathname);});
   p.on('websocket',ws=>{assert.equal(new URL(ws.url()).port,'19841');ws.on('framereceived',frame=>{if(typeof frame.payload==='string')return;const b=Buffer.from(frame.payload),cmd=b.readUInt16LE(4);if([12011,18000,18012,18019].includes(cmd))packets.push({cmd,data:decode(recv[cmd],new ByteReader(b.subarray(6)))});});});
   const wait=async(start,cmd)=>{const deadline=Date.now()+15000;while(Date.now()<deadline){const r=packets.slice(start).find(r=>r.cmd===cmd);if(r)return r.data;await p.waitForTimeout(50);}throw Error('Missing response '+cmd);};
   const native=async(cmd,fn,arg)=>{const start=packets.length;await p.evaluate(fn,arg);return wait(start,cmd);};
   const ask=(cmd,data={})=>native(cmd,({cmd,data})=>NetMgr.gInst().sendMsg(cmd,data),{cmd,data});
   await p.goto(rt.origin+'/index.html');await p.waitForFunction(()=>globalThis.LoginCtrl?.gLoginCtrl?.m_sltPoy);await p.evaluate(a=>LoginCtrl.gInst().startLogin(a),role.account);
   await p.waitForFunction(()=>!!LoginCtrl.gInst().m_curSelectServerData);await p.evaluate(()=>LoginCtrl.gInst().connectServer());await p.waitForFunction(()=>!!RoleCtrl.gInst().getRoleInfo()&&HangupCtrl.gInst().m_curStageId>0);
   const c={page:p,packets,wait,native,ask};clients.push(c);return c;
  };
  const show=async(c,role)=>{
   await c.page.evaluate(()=>{ViewMgr.gInst().closeExceptPointView({[ViewConst.mainUpUi]:true});ViewMgr.gInst().showView(ViewConst.guildInfoUi);});
   await c.page.waitForFunction(name=>ViewMgr.gInst().viewIsVisible(ViewConst.guildInfoUi)&&ViewMgr.gInst().getViewByName(ViewConst.guildInfoUi)?.cp1?.text.includes(name),fixture.name);
   const info=await c.ask(18000);assert.equal(info.name,fixture.name);assert.equal(info.board,fixture.board);
   await c.page.waitForTimeout(800);await c.page.screenshot({path:path.join(output,role.rid+'-guild-info.png')});
  };
  if(!cold){
   const leader=await login(fixture.roles[0]),member=await login(fixture.roles[1]);page=leader.page;
   const before=state(),info=await leader.ask(18000);fixture.cost=info.rename_cost;assert.equal(fixture.cost,200,'Preserve current advertised fee');
   await leader.page.evaluate(cost=>{ViewMgr.gInst().closeExceptPointView({[ViewConst.mainUpUi]:true});GuildCtrl.gInst().openGuildChangeNameUi(cost);},fixture.cost);
   await leader.page.waitForFunction(()=>ViewMgr.gInst().viewIsVisible(ViewConst.gdCgeNameUi)&&ViewMgr.gInst().getViewByName(ViewConst.gdCgeNameUi)?.cp3);
   const start=member.packets.length;
   assert.equal((await leader.native(18019,name=>{const v=ViewMgr.gInst().getViewByName(ViewConst.gdCgeNameUi);v.cp3.text=name;v.cp1.dispatchEventWith(egret.TouchEvent.TOUCH_TAP,true);},fixture.name)).res,1);
   assert.equal((await member.wait(start,12011)).guild_name,fixture.name);
   const renamed=state();assert.equal(renamed.gold,before.gold-fixture.cost);assert.ok(renamed.names.every(name=>name===fixture.name));assert.equal(renamed.logs.length,1);
   await leader.page.evaluate(()=>GuildCtrl.gInst().openGuildChangeNoticeUi());
   await leader.page.waitForFunction(()=>ViewMgr.gInst().viewIsVisible(ViewConst.gdCgeNoticeUi)&&ViewMgr.gInst().getViewByName(ViewConst.gdCgeNoticeUi)?.cp2);
   assert.equal((await leader.native(18012,text=>{const v=ViewMgr.gInst().getViewByName(ViewConst.gdCgeNoticeUi);v.cp2.text=text;v.cp1.dispatchEventWith(egret.TouchEvent.TOUCH_TAP,true);},fixture.board)).res,1);
   const saved=state();assert.equal(saved.board,fixture.board);assert.equal(saved.logs.length,2);
   assert.equal((await leader.ask(18019,{name:fixture.name})).res,0);assert.equal((await member.ask(18019,{name:'越权新名'})).res,0);assert.equal((await member.ask(18012,{content:'越权公告'})).res,0);assert.deepEqual(state(),saved);
   await show(leader,fixture.roles[0]);await show(member,fixture.roles[1]);fixture.state=state();await fs.writeFile(file,JSON.stringify(fixture));
   report.checks.push('Native rename and board buttons commit exact displayed fee, guild log and all three role names; second live client receives committed name; offline role SQL is already updated; denied replay/member requests preserve state');
  }else{
   assert.deepEqual(state(),fixture.state);
   for(const role of fixture.roles){const c=await login(role);const roleInfo=c.packets.find(p=>p.cmd===12011).data;assert.equal(roleInfo.guild_name,fixture.name);
    await show(c,role);assert.equal((await c.ask(18019,{name:fixture.name})).res,0);assert.deepEqual(state(),fixture.state);await c.page.close();
    report.checks.push('Cold native role '+role.rid+': committed guild name/board, exact fee and two logs persist without duplicate charge');}
  }
  assert.deepEqual(report.errors,[]);assert.deepEqual(report.resources,[]);report.passed=true;
 }catch(error){report.passed=false;report.error=error.stack;process.exitCode=1;if(page)await page.screenshot({path:path.join(output,'failure.png')}).catch(()=>{});}
 finally{await fs.writeFile(path.join(output,'report.json'),JSON.stringify(report,null,2));await browser.close();}
 console.log(JSON.stringify({output,passed:report.passed,checks:report.checks,error:report.error}));
}
main().catch(error=>{console.error(error);process.exitCode=1;});
