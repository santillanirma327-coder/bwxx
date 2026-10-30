'use strict';
const fs=require('node:fs/promises'),path=require('node:path'),assert=require('node:assert/strict');
const {chromium,settings}=require('./browserRuntime.cjs');
async function main(){
 const rt=settings(),cold=process.argv.includes('--cold');assert.equal(rt.origin,'http://127.0.0.1:19860');assert.equal(process.env.WS_PORT,'19861');
 assert.ok(rt.dbFile.replaceAll('\\','/').includes('/runtime-verification/guild-membership-atomic/'));
 const {Db}=await import('../src/db/db.ts'),{Repo}=await import('../src/db/repo.ts'),{Player}=await import('../src/game/player.ts');
 const {createHero}=await import('../src/game/modules/hero.ts'),{decode,ByteReader}=await import('../src/net/codec.ts');
 const recv=JSON.parse(await fs.readFile(path.join(__dirname,'../data/protocol/recv.json'))),file=path.join(rt.outputRoot,'fixture.json');
 const output=path.join(rt.outputRoot,'guild-membership-browser-'+Date.now());await fs.mkdir(output,{recursive:true});
 const inDb=fn=>{const db=new Db(rt.dbFile);try{return fn(new Repo(db));}finally{db.close();}};
 const fixture=cold?JSON.parse(await fs.readFile(file,'utf8')):inDb(repo=>{
  assert.equal(repo.allRoles(1).length,0);const now=Math.floor(Date.now()/1000),members={},free={};
  const roles=Array.from({length:9},(_,i)=>{const account='membership_'+Date.now()+'_'+i,a=repo.findOrCreateAccount({account,zoneId:1});
   const p=new Player(repo,repo.createRole({accountId:a.id,zoneId:1,name:['审批团长','普通退出','审批副团','在线申请','离线申请','离线移除','自由入退','自由团长','旧团残留'][i],lev:160,career:1,sex:1,realm:1,gold:0}));
   if([0,1,2,5,7].includes(i)){const id=i===7?7602:7601,post=i===0||i===7?2:i===2?1:0;p.updateRole({guild_id:id,guild_name:i===7?'自由团':'审批团',guild_job:post});
    (i===7?free:members)[p.rid]={rid:p.rid,post,value:0,dailyValue:0,enterTime:now,lastLogin:now};}
   if(i===8)p.updateRole({guild_id:7999,guild_name:'旧已解散',guild_job:0});
   p.set('hero',{heroes:[createHero(105010,1,100,5)],next_id:2,max_num:100,buy_count:0});p.set('formation',{pos:{1:1}});p.set('wallet',{res:{'-3':3000}});assert.equal(p.flush(true),true);return{account,rid:p.rid};});
  for(const [id,name,joinType,leader,group]of [[7601,'审批团',1,0,members],[7602,'自由团',0,7,free]])repo.saveGuild({id,name,lev:1,exp:0,board:'入退团验收',banner:'',flagId:1,joinType,joinLev:0,leaderId:roles[leader].rid,createTime:now,members:group,applies:[],skills:{},logs:[]});
  return{roles};
 });
 const state=()=>inDb(repo=>({guilds:repo.allGuilds().map(g=>({id:g.guild_id,name:g.name,members:Object.keys(JSON.parse(g.members)).map(Number).sort(),applies:JSON.parse(g.applies).map(a=>a.rid),logs:JSON.parse(g.logs).map(l=>l.content)})).sort((a,b)=>a.id-b.id),
  roles:fixture.roles.map(r=>{const p=repo.getRole(r.rid);return{rid:r.rid,id:p.guild_id,name:p.guild_name,job:p.guild_job,gold:repo.loadModule(r.rid,'wallet',null).res['-3']};})}));
 const report={cold,checks:[],errors:[],resources:[]},browser=await chromium.launch({headless:true});let page;
 try{
  const login=async(index)=>{
   page=await browser.newPage({viewport:{width:900,height:1000}});const p=page,packets=[],role=fixture.roles[index];
   p.on('pageerror',e=>report.errors.push(e.message));p.on('requestfailed',r=>report.resources.push(new URL(r.url()).pathname));p.on('response',r=>{if(r.status()>=400)report.resources.push(new URL(r.url()).pathname);});
   p.on('websocket',ws=>{assert.equal(new URL(ws.url()).port,'19861');ws.on('framereceived',frame=>{if(typeof frame.payload==='string')return;const b=Buffer.from(frame.payload),cmd=b.readUInt16LE(4);if([12011,18000,18001,18004,18005,18006,18009,18014,18015].includes(cmd))packets.push({cmd,data:decode(recv[cmd],new ByteReader(b.subarray(6)))});});});
   const wait=async(start,cmd)=>{const deadline=Date.now()+15000;while(Date.now()<deadline){const r=packets.slice(start).find(r=>r.cmd===cmd);if(r)return r.data;await p.waitForTimeout(50);}throw Error('Missing response '+cmd);};
   const native=async(cmd,fn,arg)=>{const start=packets.length;await p.evaluate(fn,arg);return wait(start,cmd);};
   const ask=(cmd,data={})=>{data={...data};for(const key of ['id','role_id'])if(typeof data[key]==='number')data[key]={lowInt:data[key]%4294967296,highInt:Math.floor(data[key]/4294967296)};return native(cmd,({cmd,data})=>NetMgr.gInst().sendMsg(cmd,data),{cmd,data});};
   await p.goto(rt.origin+'/index.html');await p.waitForFunction(()=>globalThis.LoginCtrl?.gLoginCtrl?.m_sltPoy);await p.evaluate(a=>LoginCtrl.gInst().startLogin(a),role.account);
   await p.waitForFunction(()=>!!LoginCtrl.gInst().m_curSelectServerData);await p.evaluate(()=>LoginCtrl.gInst().connectServer());await p.waitForFunction(()=>!!RoleCtrl.gInst().getRoleInfo()&&HangupCtrl.gInst().m_curStageId>0);
   return{page:p,packets,wait,native,ask,index,role};
  };
  const info=async c=>{
   await c.page.evaluate(()=>{ViewMgr.gInst().closeExceptPointView({[ViewConst.mainUpUi]:true});ViewMgr.gInst().showView(ViewConst.guildInfoUi);});
   await c.page.waitForFunction(()=>ViewMgr.gInst().viewIsVisible(ViewConst.guildInfoUi)&&ViewMgr.gInst().getViewByName(ViewConst.guildInfoUi)?.cp7);
   const value=await c.ask(18000);await c.ask(18001);return value;
  };
  const apply=async(c,id)=>{
   await c.page.evaluate(()=>{ViewMgr.gInst().closeExceptPointView({[ViewConst.mainUpUi]:true});GuildCtrl.gInst().openGuildMainFunc();});
   await c.page.waitForFunction(()=>ViewMgr.gInst().getViewByName(ViewConst.guildUi)?.m_pageGroup?.[0]?.listC);await c.ask(18006);
   await c.page.waitForFunction(id=>{const list=ViewMgr.gInst().getViewByName(ViewConst.guildUi).m_pageGroup[0].cp1;for(let i=0;i<list.numChildren;i++)if(Number(list.getChildAt(i).data?.guild_id?.dataNum)===id)return true;return false;},id);
   const result=await c.native(18004,id=>{const list=ViewMgr.gInst().getViewByName(ViewConst.guildUi).m_pageGroup[0].cp1;for(let i=0;i<list.numChildren;i++){const row=list.getChildAt(i);if(Number(row.data?.guild_id?.dataNum)===id){const button=row.cp4.visible?row.cp4:row.cp5;button.dispatchEventWith(egret.TouchEvent.TOUCH_TAP,true);return;}}throw Error('Guild apply row missing');},id);
   assert.equal(result.res,1,result.msg);
  };
  const deal=async(c,index,accept)=>{
   const rid=fixture.roles[index].rid;await c.page.evaluate(()=>{ViewMgr.gInst().closeExceptPointView({[ViewConst.mainUpUi]:true});ViewMgr.gInst().showView(ViewConst.gdApproveUi);});
   await c.page.waitForFunction(()=>ViewMgr.gInst().getViewByName(ViewConst.gdApproveUi)?.cp1);await c.ask(18014);
   await c.page.waitForFunction(rid=>{const list=ViewMgr.gInst().getViewByName(ViewConst.gdApproveUi).cp1;for(let i=0;i<list.numChildren;i++)if(Number(list.getChildAt(i).info?.role_id?.dataNum)===rid)return true;return false;},rid);
   const result=await c.native(18015,({rid,accept})=>{const list=ViewMgr.gInst().getViewByName(ViewConst.gdApproveUi).cp1;for(let i=0;i<list.numChildren;i++){const row=list.getChildAt(i);if(Number(row.info?.role_id?.dataNum)===rid){(accept?row.cp2:row.cp3).dispatchEventWith(egret.TouchEvent.TOUCH_TAP,true);return;}}throw Error('Approval row missing');},{rid,accept});
   assert.equal(result.res,1,result.msg);assert.equal(Number(result.role_id),rid);assert.equal(result.type,accept?1:0);
  };
  const leave=async c=>{
   await info(c);await c.page.evaluate(()=>ViewMgr.gInst().getViewByName(ViewConst.guildInfoUi).cp7.dispatchEventWith(egret.TouchEvent.TOUCH_TAP,true));
   await c.page.waitForFunction(()=>ViewMgr.gInst().getViewByName(ViewConst.aletNormalUi)?.itemData?.backFun);
   const result=await c.native(18005,()=>ViewMgr.gInst().getViewByName(ViewConst.aletNormalUi).okBtn.dispatchEventWith(egret.TouchEvent.TOUCH_TAP,true));assert.equal(result.res,1,result.msg);
   await c.page.waitForFunction(()=>RoleCtrl.gInst().getRoleInfo().guild_id.isEqualNum('0')&&ViewMgr.gInst().viewIsVisible(ViewConst.guildUi));
  };
  const kick=async(c,index)=>{
   const rid=fixture.roles[index].rid;await info(c);
   await c.page.waitForFunction(rid=>{const g=ViewMgr.gInst().getViewByName(ViewConst.guildInfoUi).cp13;for(let i=0;i<g.numChildren;i++)if(Number(g.getChildAt(i).data?.role_id?.dataNum)===rid)return true;return false;},rid);
   await c.page.evaluate(rid=>{const g=ViewMgr.gInst().getViewByName(ViewConst.guildInfoUi).cp13;for(let i=0;i<g.numChildren;i++){const row=g.getChildAt(i);if(Number(row.data?.role_id?.dataNum)===rid){row.cp6.dispatchEventWith(egret.TouchEvent.TOUCH_TAP,true);return;}}},rid);
   await c.page.waitForFunction(rid=>ViewMgr.gInst().viewIsVisible(ViewConst.gdMgerSetUi)&&Number(ViewMgr.gInst().getViewByName(ViewConst.gdMgerSetUi)?._roleDat?.role_id?.dataNum)===rid,rid);
   const result=await c.native(18009,()=>ViewMgr.gInst().getViewByName(ViewConst.gdMgerSetUi).cp7.dispatchEventWith(egret.TouchEvent.TOUCH_TAP,true));assert.equal(result.res,1,result.msg);
  };
  if(!cold){
   const applicant=await login(3);await apply(applicant,7601);
   const offline=await login(4);await apply(offline,7601);await offline.page.close();
   const leader=await login(0);page=leader.page;
   assert.deepEqual(state().guilds.find(g=>g.id===7601).applies,fixture.roles.slice(3,5).map(r=>r.rid));
   await deal(leader,4,true);let current=state();assert.equal(current.roles[4].id,7601);assert.equal(current.roles[3].id,0);assert.deepEqual(current.guilds.find(g=>g.id===7601).applies,[fixture.roles[3].rid]);
   await deal(leader,3,false);assert.deepEqual(state().guilds.find(g=>g.id===7601).applies,[]);assert.equal(state().roles[3].id,0);
   await apply(applicant,7601);await deal(leader,3,true);await applicant.page.waitForFunction(()=>RoleCtrl.gInst().getRoleInfo().guild_id.isEqualNum('7601'));
   assert.equal(state().roles[3].id,7601);assert.deepEqual((await applicant.ask(18014)).list,[]);
   await info(applicant);await applicant.page.waitForTimeout(800);await applicant.page.screenshot({path:path.join(output,'01-approved-online-member.png')});
   report.checks.push('Original guild-list and approval-row buttons select the second offline request, reject the first, then approve its resubmission online; role identity changes immediately and ordinary members cannot read applications');
   const quitter=await login(1);await leave(quitter);await quitter.page.close();
   assert.equal(state().roles[1].id,0);assert.equal(state().roles[3].id,7601);assert.deepEqual(state().guilds.find(g=>g.id===7601).applies,[]);
   await kick(leader,5);assert.equal(state().roles[5].id,0);
   const free=await login(6);await apply(free,7602);assert.equal(state().roles[6].id,7602);await leave(free);assert.equal(state().roles[6].id,0);await free.page.close();
   current=state();assert.equal(current.guilds.find(g=>g.id===7601).logs.length,7);assert.equal(current.guilds.find(g=>g.id===7602).logs.length,2);
   await info(leader);await leader.page.waitForTimeout(800);await leader.page.screenshot({path:path.join(output,'02-before-disband.png')});
   report.checks.push('Original 18005 confirmed member exit leaves approvals untouched, native management kick clears an offline role, and free join plus native exit preserves the unrelated guild');
   const orphan=await login(8);await leave(orphan);assert.equal(state().roles[8].id,0);await orphan.page.close();
   report.checks.push('Native explicit exit safely clears a legacy reference to an absent guild while preserving every valid guild');
   const start=applicant.packets.length;await leave(leader);assert.equal((await applicant.wait(start,18005)).res,1);
   await applicant.page.waitForFunction(()=>RoleCtrl.gInst().getRoleInfo().guild_id.isEqualNum('0')&&ViewMgr.gInst().viewIsVisible(ViewConst.guildUi));
   fixture.state=state();assert.deepEqual(fixture.state.guilds.map(g=>g.id),[7602]);assert.deepEqual(fixture.state.roles.map(r=>r.id),[0,0,0,0,0,0,0,7602,0]);assert.ok(fixture.state.roles.every(r=>r.gold===3000));
   await leader.page.waitForTimeout(800);await leader.page.screenshot({path:path.join(output,'03-disbanded-guild-list.png')});
   await fs.writeFile(file,JSON.stringify(fixture));report.checks.push('Original leader disband button and confirmation remove the guild once, notify the live accepted member through native leave UI, and clear all offline identities without currency changes');
  }else{
   assert.deepEqual(state(),fixture.state);
   for(const index of [0,1,3,4,5,6,8]){const c=await login(index);page=c.page;
    await c.page.waitForFunction(()=>RoleCtrl.gInst().getRoleInfo().guild_id.isEqualNum('0'));
    await c.page.evaluate(()=>{ViewMgr.gInst().closeExceptPointView({[ViewConst.mainUpUi]:true});GuildCtrl.gInst().openGuildMainFunc();});
    await c.page.waitForFunction(()=>ViewMgr.gInst().viewIsVisible(ViewConst.guildUi)&&ViewMgr.gInst().getViewByName(ViewConst.guildUi)?.m_pageGroup?.[0]?.listC);
    assert.deepEqual((await c.ask(18006)).guild_list.map(g=>Number(g.guild_id)),[7602]);const empty=await c.ask(18000);assert.equal(Number(empty.guild_id),0);
    assert.equal((await c.ask(18005)).res,0);assert.deepEqual(state(),fixture.state);
    await c.page.waitForFunction(()=>{const list=ViewMgr.gInst().getViewByName(ViewConst.guildUi)?.m_pageGroup?.[0]?.cp1;for(let i=0;i<(list?.numChildren||0);i++)if(Number(list.getChildAt(i).data?.guild_id?.dataNum)===7602)return true;return false;});
    await c.page.waitForTimeout(800);await c.page.screenshot({path:path.join(output,c.role.rid+'-cold-unguilded.png')});await c.page.close();
    report.checks.push('Cold native role '+c.role.rid+': no revived membership, old guild absent, unrelated free guild intact, repeat exit rejected without state or wallet changes');}
  }
  assert.deepEqual(report.errors,[]);assert.deepEqual(report.resources,[]);report.passed=true;
 }catch(error){report.passed=false;report.error=error.stack;process.exitCode=1;if(page){
  report.renderState=await page.evaluate(()=>{const v=ViewMgr.gInst().getViewByName(ViewConst.guildUi)?.m_pageGroup?.[0];return{visible:ViewMgr.gInst().viewIsVisible(ViewConst.guildUi),provider:v?.listC?.source?.map(r=>({id:Number(r.guild_id?.dataNum),name:r.name})),viewData:v?._gdInfo?.gdInfo?.map(r=>({id:Number(r.guild_id?.dataNum),name:r.name})),children:v?.cp1?.numChildren,selected:v?.selected};}).catch(()=>null);
  await page.screenshot({path:path.join(output,'failure.png')}).catch(()=>{});
 }}
 finally{await fs.writeFile(path.join(output,'report.json'),JSON.stringify(report,null,2));await browser.close();}
 console.log(JSON.stringify({output,passed:report.passed,checks:report.checks,error:report.error}));
}
main().catch(error=>{console.error(error);process.exitCode=1;});
