'use strict';
const fs=require('node:fs/promises'),path=require('node:path'),assert=require('node:assert/strict');
const {chromium,settings}=require('./browserRuntime.cjs');
async function main(){
 const rt=settings(),cold=process.argv.includes('--cold');assert.equal(rt.origin,'http://127.0.0.1:19850');assert.equal(process.env.WS_PORT,'19851');
 assert.ok(rt.dbFile.replaceAll('\\','/').includes('/runtime-verification/guild-member-protocol/'));
 const {Db}=await import('../src/db/db.ts'),{Repo}=await import('../src/db/repo.ts'),{Player}=await import('../src/game/player.ts');
 const {createHero}=await import('../src/game/modules/hero.ts'),{decode,ByteReader}=await import('../src/net/codec.ts');
 const recv=JSON.parse(await fs.readFile(path.join(__dirname,'../data/protocol/recv.json'))),file=path.join(rt.outputRoot,'fixture.json');
 const output=path.join(rt.outputRoot,'guild-members-browser-'+Date.now());await fs.mkdir(output,{recursive:true});
 const inDb=fn=>{const db=new Db(rt.dbFile);try{return fn(new Repo(db));}finally{db.close();}};
 const fixture=cold?JSON.parse(await fs.readFile(file,'utf8')):inDb(repo=>{
  assert.equal(repo.allRoles(1).length,0);const members={},now=Math.floor(Date.now()/1000);
  const roles=[0,1,2].map(i=>{const account='guild_member_'+Date.now()+'_'+i,a=repo.findOrCreateAccount({account,zoneId:1});
   const p=new Player(repo,repo.createRole({accountId:a.id,zoneId:1,name:['原团长','新团长','离线副团'][i],lev:160,career:1,sex:1,realm:1,gold:0}));
   p.updateRole({guild_id:7401,guild_name:'权限验证',guild_job:i===0?2:0});p.set('hero',{heroes:[createHero(105010,1,100,5)],next_id:2,max_num:100,buy_count:0});
   p.set('formation',{pos:{1:1}});p.set('wallet',{res:{'-3':1000}});assert.equal(p.flush(true),true);
   members[p.rid]={rid:p.rid,post:i===0?2:0,value:0,dailyValue:0,enterTime:now,lastLogin:now};return{account,rid:p.rid};});
  repo.saveGuild({id:7401,name:'权限验证',lev:1,exp:0,board:'任免与转让',banner:'',flagId:1,joinType:0,joinLev:0,leaderId:roles[0].rid,createTime:now,members,applies:[],skills:{},logs:[]});return{roles};
 });
 const state=()=>inDb(repo=>{const g=repo.allGuilds().find(g=>g.guild_id===7401);return{leader:g.leader_id,members:JSON.parse(g.members),jobs:fixture.roles.map(r=>repo.getRole(r.rid).guild_job),gold:fixture.roles.map(r=>repo.loadModule(r.rid,'wallet',null).res['-3']),logs:JSON.parse(g.logs).map(l=>l.content)};});
 const report={cold,checks:[],errors:[],resources:[]},browser=await chromium.launch({headless:true}),clients=[];let page;
 try{
  const login=async role=>{
   page=await browser.newPage({viewport:{width:900,height:1000}});const p=page,packets=[];
   p.on('pageerror',e=>report.errors.push(e.message));p.on('requestfailed',r=>report.resources.push(new URL(r.url()).pathname));p.on('response',r=>{if(r.status()>=400)report.resources.push(new URL(r.url()).pathname);});
   p.on('websocket',ws=>{assert.equal(new URL(ws.url()).port,'19851');ws.on('framereceived',frame=>{if(typeof frame.payload==='string')return;const b=Buffer.from(frame.payload),cmd=b.readUInt16LE(4);if([12011,18000,18001,18008,18021].includes(cmd))packets.push({cmd,data:decode(recv[cmd],new ByteReader(b.subarray(6)))});});});
   const wait=async(start,cmd)=>{const deadline=Date.now()+15000;while(Date.now()<deadline){const r=packets.slice(start).find(r=>r.cmd===cmd);if(r)return r.data;await p.waitForTimeout(50);}throw Error('Missing response '+cmd);};
   const native=async(cmd,fn,arg)=>{const start=packets.length;await p.evaluate(fn,arg);return wait(start,cmd);};
   const ask=(cmd,data={})=>native(cmd,({cmd,data})=>NetMgr.gInst().sendMsg(cmd,data),{cmd,data});
   await p.goto(rt.origin+'/index.html');await p.waitForFunction(()=>globalThis.LoginCtrl?.gLoginCtrl?.m_sltPoy);await p.evaluate(a=>LoginCtrl.gInst().startLogin(a),role.account);
   await p.waitForFunction(()=>!!LoginCtrl.gInst().m_curSelectServerData);await p.evaluate(()=>LoginCtrl.gInst().connectServer());await p.waitForFunction(()=>!!RoleCtrl.gInst().getRoleInfo()&&HangupCtrl.gInst().m_curStageId>0);
   const c={page:p,packets,wait,native,ask,role};clients.push(c);return c;
  };
  const list=async(c,expected)=>{
   await c.page.evaluate(()=>{ViewMgr.gInst().closeExceptPointView({[ViewConst.mainUpUi]:true});ViewMgr.gInst().showView(ViewConst.guildInfoUi);});
   await c.page.waitForFunction(()=>ViewMgr.gInst().viewIsVisible(ViewConst.guildInfoUi)&&ViewMgr.gInst().getViewByName(ViewConst.guildInfoUi)?.cp13);
   const info=await c.ask(18000),members=await c.ask(18001);assert.equal(info.post,expected[fixture.roles.findIndex(r=>r.rid===c.role.rid)]);
   for(let i=0;i<fixture.roles.length;i++)assert.equal(members.members.find(r=>Number(r.role_id)===fixture.roles[i].rid).post,expected[i]);
   await c.page.waitForFunction(expected=>{const g=ViewMgr.gInst().getViewByName(ViewConst.guildInfoUi).cp13,labels=[];
    for(let i=0;i<g.numChildren;i++){const r=g.getChildAt(i);if(r.data?.role_id)labels.push([Number(r.data.role_id.dataNum),r._guildPostLabel?.text]);}
    return expected.every(e=>labels.some(l=>l[0]===e[0]&&l[1]===e[1]));},fixture.roles.map((r,i)=>[r.rid,({100:'团长',80:'副团长',10:'成员'})[expected[i]]]));
  };
  const manage=async(c,rid,button)=>{
   await c.page.evaluate(({rid})=>{const g=ViewMgr.gInst().getViewByName(ViewConst.guildInfoUi).cp13;
    for(let i=0;i<g.numChildren;i++){const r=g.getChildAt(i);if(Number(r.data?.role_id?.dataNum)===rid){if(!r.cp6.visible)throw Error('Native management gear hidden');r.cp6.dispatchEventWith(egret.TouchEvent.TOUCH_TAP,true);return;}}throw Error('Native member row missing');},{rid});
   await c.page.waitForFunction(({rid,button})=>{const v=ViewMgr.gInst().getViewByName(ViewConst.gdMgerSetUi);return ViewMgr.gInst().viewIsVisible(ViewConst.gdMgerSetUi)&&Number(v?._roleDat?.role_id?.dataNum)===rid&&v?.[button]?.visible;},{rid,button});
  };
  if(!cold){
   const a=await login(fixture.roles[0]),b=await login(fixture.roles[1]);page=a.page;
   await list(a,[100,10,10]);await list(b,[100,10,10]);
   await manage(a,fixture.roles[1].rid,'cp5');assert.equal((await a.native(18008,()=>ViewMgr.gInst().getViewByName(ViewConst.gdMgerSetUi).cp5.dispatchEventWith(egret.TouchEvent.TOUCH_TAP,true))).res,1);
   await b.page.waitForFunction(()=>GuildCtrl.gInst()._gdInfo.post===80);await list(a,[100,80,10]);await a.page.waitForTimeout(800);await a.page.screenshot({path:path.join(output,'01-promoted.png')});
   await manage(a,fixture.roles[1].rid,'cp3');assert.equal((await a.native(18008,()=>ViewMgr.gInst().getViewByName(ViewConst.gdMgerSetUi).cp3.dispatchEventWith(egret.TouchEvent.TOUCH_TAP,true))).res,1);
   await b.page.waitForFunction(()=>GuildCtrl.gInst()._gdInfo.post===10);await list(a,[100,10,10]);
   await manage(a,fixture.roles[1].rid,'cp2');await a.page.evaluate(()=>ViewMgr.gInst().getViewByName(ViewConst.gdMgerSetUi).cp2.dispatchEventWith(egret.TouchEvent.TOUCH_TAP,true));
   await a.page.waitForFunction(()=>ViewMgr.gInst().getViewByName(ViewConst.aletNormalUi)?.itemData?.backFun);
   assert.equal((await a.native(18021,()=>ViewMgr.gInst().getViewByName(ViewConst.aletNormalUi).okBtn.dispatchEventWith(egret.TouchEvent.TOUCH_TAP,true))).res,1);
   await b.page.waitForFunction(()=>GuildCtrl.gInst()._gdInfo.post===100);await list(a,[10,100,10]);await list(b,[10,100,10]);
   assert.equal((await a.ask(18021,{role_id:{lowInt:fixture.roles[1].rid%4294967296,highInt:Math.floor(fixture.roles[1].rid/4294967296)}})).res,0);
   await manage(b,fixture.roles[2].rid,'cp5');assert.equal((await b.native(18008,()=>ViewMgr.gInst().getViewByName(ViewConst.gdMgerSetUi).cp5.dispatchEventWith(egret.TouchEvent.TOUCH_TAP,true))).res,1);
   await list(b,[10,100,80]);await b.page.waitForTimeout(800);await b.page.screenshot({path:path.join(output,'02-transferred-and-offline-officer.png')});
   fixture.state=state();assert.equal(fixture.state.leader,fixture.roles[1].rid);assert.deepEqual(fixture.state.jobs,[0,2,1]);assert.deepEqual(fixture.state.gold,[1000,1000,1000]);assert.equal(fixture.state.logs.length,4);
   await fs.writeFile(file,JSON.stringify(fixture));report.checks.push('Native gear/buttons promote80, demote10 and confirmed18021 transfer actual authority immediately in both clients; new leader promotes offline member, exact role labels render and no currency changes');
  }else{
   assert.deepEqual(state(),fixture.state);
   for(const role of fixture.roles){const c=await login(role);await list(c,[10,100,80]);await c.page.waitForTimeout(800);await c.page.screenshot({path:path.join(output,role.rid+'-cold-members.png')});
    const id=fixture.roles[1].rid;assert.equal((await c.ask(18021,{role_id:{lowInt:id%4294967296,highInt:Math.floor(id/4294967296)}})).res,0);assert.deepEqual(state(),fixture.state);await c.page.close();
    report.checks.push('Cold role '+role.rid+': leader and exact posts/labels persist, replay rejected, four notices and all wallets unchanged');}
  }
  assert.deepEqual(report.errors,[]);assert.deepEqual(report.resources,[]);report.passed=true;
 }catch(error){report.passed=false;report.error=error.stack;process.exitCode=1;if(page)await page.screenshot({path:path.join(output,'failure.png')}).catch(()=>{});}
 finally{await fs.writeFile(path.join(output,'report.json'),JSON.stringify(report,null,2));await browser.close();}
 console.log(JSON.stringify({output,passed:report.passed,checks:report.checks,error:report.error}));
}
main().catch(error=>{console.error(error);process.exitCode=1;});
