'use strict';
const fs=require('node:fs/promises'),path=require('node:path'),assert=require('node:assert/strict');
const {chromium,settings}=require('./browserRuntime.cjs');
async function main(){
 const rt=settings(),cold=process.argv.includes('--cold');assert.equal(rt.origin,'http://127.0.0.1:19910');assert.equal(process.env.WS_PORT,'19911');
 assert.ok(rt.dbFile.replaceAll('\\','/').includes('/runtime-verification/guild-recruit-contract/'));
 const {Db}=await import('../src/db/db.ts'),{Repo}=await import('../src/db/repo.ts'),{Player}=await import('../src/game/player.ts');
 const {createHero}=await import('../src/game/modules/hero.ts'),{decode,ByteReader}=await import('../src/net/codec.ts');
 const {guildRecruitKey,guildRecruitHistoryKey}=await import('../src/game/services/guildRecruitState.ts');
 const recv=JSON.parse(await fs.readFile(path.join(__dirname,'../data/protocol/recv.json'))),file=path.join(rt.outputRoot,'fixture.json');
 const output=path.join(rt.outputRoot,'guild-recruit-browser-'+Date.now());await fs.mkdir(output,{recursive:true});
 const inDb=fn=>{const db=new Db(rt.dbFile);try{return fn(new Repo(db));}finally{db.close();}};
 const fixture=cold?JSON.parse(await fs.readFile(file,'utf8')):inDb(repo=>{
  assert.equal(repo.allRoles(1).length,0);const now=Math.floor(Date.now()/1000),members={};
  const roles=Array.from({length:4},(_,i)=>{const account='guild_recruit_'+Date.now()+'_'+i,a=repo.findOrCreateAccount({account,zoneId:1});
   const p=new Player(repo,repo.createRole({accountId:a.id,zoneId:1,name:['招募团长','招募副团','普通团员','公屏旁观'][i],lev:160,career:1,sex:1,realm:1,gold:0}));
   if(i<3){p.updateRole({guild_id:8101,guild_name:'共享招募',guild_job:2-i});members[p.rid]={rid:p.rid,post:2-i,value:0,dailyValue:0,enterTime:now,lastLogin:now};}
   p.set('hero',{heroes:[createHero(105010,1,100,5)],next_id:2,max_num:100,buy_count:0});p.set('formation',{pos:{1:1}});p.set('wallet',{res:{'-3':1000,'-58':1000}});assert.equal(p.flush(true),true);return{account,rid:p.rid};});
  repo.saveGuild({id:8101,name:'共享招募',lev:1,exp:0,board:'招募原生验收',banner:'',flagId:1,joinType:1,joinLev:20,leaderId:roles[0].rid,createTime:now-10,members,
   applies:[{rid:roles[3].rid,name:'公屏旁观',lev:160,fc:0,time:now}],skills:{},logs:[]});return{roles,createdAt:now-10};
 });
 const state=()=>inDb(repo=>{const g=repo.allGuilds().find(g=>g.guild_id===8101),raw=repo.getGlobal(guildRecruitKey(1,8101,fixture.createdAt));return{
  count:raw?JSON.parse(raw).count:0,counter:raw??null,posts:JSON.parse(repo.getGlobal(guildRecruitHistoryKey(1))??'{"posts":[]}').posts,
  applies:g.applies,logs:JSON.parse(g.logs).map(l=>l.content),gold:fixture.roles.map(r=>repo.loadModule(r.rid,'wallet',null).res['-3'])};});
 const report={cold,checks:[],errors:[],resources:[],nativeErrors:[]},browser=await chromium.launch({headless:true}),clients=[];let page;
 try{
  const login=async index=>{
   const p=page=await browser.newPage({viewport:{width:900,height:1000}}),packets=[],role=fixture.roles[index];
   p.on('pageerror',e=>report.errors.push(e.message));p.on('requestfailed',r=>report.resources.push(new URL(r.url()).pathname));p.on('response',r=>{if(r.status()>=400)report.resources.push(new URL(r.url()).pathname);});
   p.on('websocket',ws=>{assert.equal(new URL(ws.url()).port,'19911');ws.on('framereceived',frame=>{if(typeof frame.payload==='string')return;const b=Buffer.from(frame.payload),cmd=b.readUInt16LE(4);if([10400,10402,10413,18000,18020].includes(cmd))packets.push({cmd,data:decode(recv[cmd],new ByteReader(b.subarray(6)))});});});
   const wait=async(start,cmd)=>{const end=Date.now()+15000;while(Date.now()<end){const r=packets.slice(start).find(r=>r.cmd===cmd);if(r)return r.data;await p.waitForTimeout(50);}throw Error('Missing response '+cmd);};
   const native=async(cmd,fn,arg)=>{const start=packets.length;await p.evaluate(fn,arg);return wait(start,cmd);};
   const ask=(cmd,data={})=>native(cmd,({cmd,data})=>NetMgr.gInst().sendMsg(cmd,data),{cmd,data});
   await p.goto(rt.origin+'/index.html');await p.waitForFunction(()=>globalThis.LoginCtrl?.gLoginCtrl?.m_sltPoy);await p.evaluate(a=>LoginCtrl.gInst().startLogin(a),role.account);
   await p.waitForFunction(()=>!!LoginCtrl.gInst().m_curSelectServerData);await p.evaluate(()=>LoginCtrl.gInst().connectServer());await p.waitForFunction(()=>!!RoleCtrl.gInst().getRoleInfo()&&HangupCtrl.gInst().m_curStageId>0);
   await p.evaluate(()=>{globalThis.__recruitErrors=[];const n=NetMgr.gInst(),dispatch=n.dispatchEvent;n.dispatchEvent=function(){try{return dispatch.apply(this,arguments);}catch(e){__recruitErrors.push(e.stack||String(e));throw e;}};});
   const client={page:p,packets,wait,native,ask,index,role};clients.push(client);return client;
  };
  const info=async c=>{
   page=c.page;
   await c.page.evaluate(()=>{ViewMgr.gInst().closeExceptPointView({[ViewConst.mainUpUi]:true});ViewMgr.gInst().showView(ViewConst.guildInfoUi);});
   await c.page.waitForFunction(()=>ViewMgr.gInst().getViewByName(ViewConst.guildInfoUi)?._listC);const r=await c.ask(18000);
   await c.page.waitForFunction(()=>ViewMgr.gInst().viewIsVisible(ViewConst.guildInfoUi)&&ViewMgr.gInst().getViewByName(ViewConst.guildInfoUi)?._gdInfo?.name==='共享招募');return r;
  };
  const recruit=async(c,free)=>{
   const value=await info(c);assert.equal(value.recruit_count===0,free);
   await c.page.evaluate(()=>ViewMgr.gInst().getViewByName(ViewConst.guildInfoUi).cp9.dispatchEventWith(egret.TouchEvent.TOUCH_TAP,true));
   await c.page.waitForFunction(free=>{const v=ViewMgr.gInst().getViewByName(ViewConst.gdRecruitUi);return ViewMgr.gInst().viewIsVisible(ViewConst.gdRecruitUi)&&v?.cp4&&v.cp1.visible===free&&v.cp2.visible===!free;},free);
   if(free)await c.page.waitForFunction(()=>{const g=ViewMgr.gInst().getViewByName(ViewConst.gdRecruitUi).cp1;for(let i=0;i<g.numChildren;i++){const label=g.getChildAt(i);if(label.text==='（本军团每日首次发布免费）'&&label.visible)return true;}return false;});
   else await c.page.waitForFunction(()=>ViewMgr.gInst().getViewByName(ViewConst.gdRecruitUi).cp3.text.includes('20'));
  };
  const publish=async c=>{const r=await c.native(18020,()=>ViewMgr.gInst().getViewByName(ViewConst.gdRecruitUi).cp4.dispatchEventWith(egret.TouchEvent.TOUCH_TAP,true));assert.equal(r.res,1,r.msg);};
  const chat=async(c,count)=>{
   page=c.page;
   await c.page.evaluate(()=>{ViewMgr.gInst().closeExceptPointView({[ViewConst.mainUpUi]:true});ChatCtrl.gInst().openChatMainUi(MsgEumn.ChatChannel.World);});
   await c.page.waitForFunction(()=>ViewMgr.gInst().getViewByName(ViewConst.chatMainUi)?.worldList?.stage);
   const history=await c.native(10413,()=>ChatCtrl.gInst().send10413());assert.equal(history.arr1.filter(m=>m.msg.startsWith('【军团招募】')).length,count);
   await c.page.waitForFunction(count=>{const v=ViewMgr.gInst().getViewByName(ViewConst.chatMainUi),model=ChatCtrl.gInst().getCurlModel();return(model.GetHistoryMsg(MsgEumn.ChatChannel.World)||[]).filter(m=>m.msgData.sourceString.startsWith('【军团招募】')).length===count&&v.worldList.numChildren>=count;},count);
  };
  if(!cold){
   const observer=await login(3);await chat(observer,0);const member=await login(2);
   await member.native(10402,rid=>ChatCtrl.gInst().Send10402({id:{lowInt:rid%4294967296,highInt:Math.floor(rid/4294967296)},platform:'release',zone_id:1},'招募前私聊'),observer.role.rid);
   await observer.page.waitForFunction(()=>ChatCtrl.gInst().getCurlModel().chat_num_dic[MsgEumn.ChatChannel.Private]>0);const privateUnread=await observer.page.evaluate(()=>ChatCtrl.gInst().getCurlModel().chat_num_dic[MsgEumn.ChatChannel.Private]);
   const vice=await login(1);await recruit(vice,true);
   const leader=await login(0);await recruit(leader,true);await leader.page.waitForTimeout(1000);await leader.page.screenshot({path:path.join(output,'01-guild-shared-free.png')});
   const start=observer.packets.length;await publish(leader);const notice=(await observer.wait(start,10413)).arr1[0];assert.equal(notice.channel,1);assert.match(notice.msg,/共享招募/);
   assert.equal(state().count,1);assert.deepEqual(state().gold,[1000,1000,1000,1000]);
   await vice.page.waitForFunction(()=>{const v=ViewMgr.gInst().getViewByName(ViewConst.gdRecruitUi);return v?.cp2.visible&&!v.cp1.visible&&v.cp3.text.includes('20');});
   await vice.page.waitForTimeout(1100);await vice.page.screenshot({path:path.join(output,'02-other-admin-paid20.png')});
   report.checks.push('Original recruit button is free despite a pending application; shared first publication reaches an actual world-chat observer and updates an already-open vice dialog to20gold');
   await publish(vice);assert.equal(state().count,2);assert.deepEqual(state().gold,[1000,980,1000,1000]);
   await recruit(leader,false);await leader.page.waitForTimeout(1100);await publish(leader);assert.equal(state().count,3);assert.deepEqual(state().gold,[980,980,1000,1000]);
   report.checks.push('Actual vice and leader confirmation buttons each pay exactly20 after the same shared free slot; three durable announcements and logs match the shared count');
   const before=state();assert.equal((await member.ask(18020)).res,0);assert.equal((await observer.ask(18020)).res,0);assert.deepEqual(state(),before);
   report.checks.push('Ordinary member and unguilded observer cannot forge a recruitment request or affect guild applications, counter, posts or wallets');
   await chat(observer,3);assert.equal(await observer.page.evaluate(()=>ChatCtrl.gInst().getCurlModel().chat_num_dic[MsgEumn.ChatChannel.Private]),privateUnread);
   await observer.page.waitForTimeout(1800);await observer.page.screenshot({path:path.join(output,'03-visible-world-announcements.png')});
   fixture.state=state();assert.equal(fixture.state.posts.length,3);assert.equal(fixture.state.logs.length,3);await fs.writeFile(file,JSON.stringify(fixture));
   report.checks.push('Native visible world tab renders exactly three canonical announcements after live delivery plus requery, retains real private unread count, and restores exact profile snapshots');
  }else{
   assert.deepEqual(state(),fixture.state);
   for(const index of [0,1,2,3]){const c=await login(index);page=c.page;
    if(index<2){await recruit(c,false);await c.page.waitForTimeout(1000);await c.page.screenshot({path:path.join(output,index+'-cold-paid20.png')});}
    else{assert.equal((await c.ask(18020)).res,0);await chat(c,3);await c.page.waitForTimeout(3200);await c.page.screenshot({path:path.join(output,index+'-cold-history.png')});}
    assert.deepEqual(state(),fixture.state);await c.page.close();report.checks.push('Cold native role '+c.role.rid+': shared count3, original exact wallets and three durable announcements survive; daily free slot is not restored');
   }
  }
  for(const c of clients)if(!c.page.isClosed())report.nativeErrors.push(...await c.page.evaluate(()=>__recruitErrors));
  assert.deepEqual(report.errors,[]);assert.deepEqual(report.nativeErrors,[]);assert.deepEqual(report.resources,[]);report.passed=true;
 }catch(error){report.passed=false;report.error=error.stack;process.exitCode=1;if(page){
  report.renderState=await page.evaluate(()=>{const v=ViewMgr.gInst().getViewByName(ViewConst.chatMainUi),model=ChatCtrl.gInst().getCurlModel();return{visible:ViewMgr.gInst().viewIsVisible(ViewConst.chatMainUi),channel:model.curChannel,history:(model.GetHistoryMsg(MsgEumn.ChatChannel.World)||[]).map(m=>({msg:m.msgData?.sourceString,time:m.timeInfo,rid:Number(m.rid?.dataNum)})),children:v?.worldList?.numChildren,provider:v?.worldList?.dataProvider?.length};}).catch(()=>null);
  await page.screenshot({path:path.join(output,'failure.png')}).catch(()=>{});}}
 finally{await fs.writeFile(path.join(output,'report.json'),JSON.stringify(report,null,2));await browser.close();}
 console.log(JSON.stringify({output,passed:report.passed,checks:report.checks,error:report.error}));
}
main().catch(error=>{console.error(error);process.exitCode=1;});
