'use strict';
const fs=require('node:fs/promises'),path=require('node:path'),assert=require('node:assert/strict');
const {chromium,settings}=require('./browserRuntime.cjs');
async function main(){
 const rt=settings(),cold=process.argv.includes('--cold');assert.equal(rt.origin,'http://127.0.0.1:19920');assert.equal(process.env.WS_PORT,'19921');assert.ok(rt.dbFile.replaceAll('\\','/').includes('/runtime-verification/guild-fete-members/'));
 const {Db}=await import('../src/db/db.ts'),{Repo}=await import('../src/db/repo.ts'),{Player}=await import('../src/game/player.ts'),{createHero}=await import('../src/game/modules/hero.ts');
 const {guildFeteDay,guildFetePersonalKey}=await import('../src/game/services/guildFeteState.ts'),{decode,ByteReader}=await import('../src/net/codec.ts');
 const recv=JSON.parse(await fs.readFile(path.join(__dirname,'../data/protocol/recv.json'))),fixtureFile=path.join(rt.outputRoot,'fixture.json'),output=path.join(rt.outputRoot,'guild-fete-members-browser-'+Date.now());await fs.mkdir(output,{recursive:true});
 const inDb=fn=>{const db=new Db(rt.dbFile);try{return fn(new Repo(db));}finally{db.close();}};
 const fixture=cold?JSON.parse(await fs.readFile(fixtureFile,'utf8')):inDb(repo=>{
  assert.equal(repo.allRoles(1).length,0);const now=Math.floor(Date.now()/1000),day=guildFeteDay(now),members={};
  const roles=Array.from({length:17},(_,i)=>{const account='fete_members_'+Date.now()+'_'+i,a=repo.findOrCreateAccount({account,zoneId:1}),p=new Player(repo,repo.createRole({accountId:a.id,zoneId:1,name:['祭祀团长','祭祀副团','祭祀成员'][i]??(i===16?'无团旁观':'已祭祀'+i),lev:160,career:1,sex:1,realm:1,gold:0}));
   const paid=i>=3&&i<16,post=i===0?2:i===1?1:0;
   if(i<16){p.updateRole({guild_id:8301,guild_name:'多人祭祀',guild_job:post,contribution:paid?800:0});members[p.rid]={rid:p.rid,post,value:paid?800:0,dailyValue:paid?800:0,enterTime:now-10,lastLogin:now};}
   p.set('hero',{heroes:[createHero(105010,1,100,5)],next_id:2,max_num:100,buy_count:0});p.set('formation',{pos:{1:1}});p.set('wallet',{res:{'-2':100000,'-3':paid?700:1000,'-49':paid?800:0,'-58':1000}});assert.equal(p.flush(true),true);
   if(paid)repo.setGlobal(guildFetePersonalKey(1,p.rid),JSON.stringify({version:1,day,type:3,claimed:[]}));return{account,rid:p.rid};});
  // Thirteen offline members already paid tier3; both live managers must still be eligible personally.
  repo.saveGuild({id:8301,name:'多人祭祀',lev:2,exp:2600,board:'个人次数共享进度',banner:'',flagId:1,joinType:1,joinLev:1,leaderId:roles[0].rid,createTime:now-20,members,applies:[],skills:{},logs:[],fete:{version:2,day,num:2600}});return{roles};
 });
 const state=()=>inDb(repo=>{const g=repo.allGuilds().find(g=>g.guild_id===8301);return{fete:JSON.parse(g.fete),exp:g.exp,people:fixture.roles.map(role=>{const member=JSON.parse(g.members)[role.rid];return{personal:repo.getGlobal(guildFetePersonalKey(1,role.rid))??null,wallet:repo.loadModule(role.rid,'wallet',null),contribution:repo.getRole(role.rid).contribution,value:member?.value??null,dailyValue:member?.dailyValue??null};})};});
 const report={cold,checks:[],errors:[],resources:[],nativeErrors:[]},browser=await chromium.launch({headless:true}),clients=[];let page;
 try{
  const login=async index=>{const p=page=await browser.newPage({viewport:{width:900,height:1000}}),packets=[],role=fixture.roles[index];p.on('pageerror',e=>report.errors.push(e.message));p.on('requestfailed',r=>report.resources.push(new URL(r.url()).pathname));p.on('response',r=>{if(r.status()>=400)report.resources.push(new URL(r.url()).pathname);});
   p.on('websocket',ws=>{assert.equal(new URL(ws.url()).port,'19921');ws.on('framereceived',frame=>{if(typeof frame.payload==='string')return;const b=Buffer.from(frame.payload),cmd=b.readUInt16LE(4);if([18035,18036,18037,17021,12011].includes(cmd))packets.push({cmd,data:decode(recv[cmd],new ByteReader(b.subarray(6)))});});});
   const wait=async(start,cmd)=>{const end=Date.now()+15000;while(Date.now()<end){const r=packets.slice(start).find(r=>r.cmd===cmd);if(r)return r.data;await p.waitForTimeout(50);}throw Error('Missing response '+cmd);};
   const native=async(cmd,fn,arg)=>{const start=packets.length;await p.evaluate(fn,arg);return wait(start,cmd);},ask=(cmd,data={})=>native(cmd,({cmd,data})=>NetMgr.gInst().sendMsg(cmd,data),{cmd,data});
   await p.goto(rt.origin+'/index.html');await p.waitForFunction(()=>globalThis.LoginCtrl?.gLoginCtrl?.m_sltPoy);await p.evaluate(a=>LoginCtrl.gInst().startLogin(a),role.account);await p.waitForFunction(()=>!!LoginCtrl.gInst().m_curSelectServerData);await p.evaluate(()=>LoginCtrl.gInst().connectServer());await p.waitForFunction(()=>!!RoleCtrl.gInst().getRoleInfo()&&HangupCtrl.gInst().m_curStageId>0);
   await p.evaluate(()=>{globalThis.__feteErrors=[];const n=NetMgr.gInst(),dispatch=n.dispatchEvent;n.dispatchEvent=function(){try{return dispatch.apply(this,arguments);}catch(e){__feteErrors.push(e.stack||String(e));throw e;}};});
   const c={page:p,packets,wait,native,ask,index,role};clients.push(c);return c;
  };
  const open=async c=>{page=c.page;await c.page.evaluate(()=>{ViewMgr.gInst().closeExceptPointView({[ViewConst.mainUpUi]:true});GuildCtrl.gInst().openGuildFeteUi();});await c.page.waitForFunction(()=>ViewMgr.gInst().viewIsVisible(ViewConst.gdFeteUi)&&ViewMgr.gInst().getViewByName(ViewConst.gdFeteUi)?.info?.levInfo?.length===3);};
  const ui=async(c,type,num,status)=>{page=c.page;await c.page.waitForFunction(({type,num,status})=>{const v=ViewMgr.gInst().getViewByName(ViewConst.gdFeteUi);return v?.info?.fate_type===type&&v.info.fate_num===num&&v.info.raward_list.every((r,i)=>r.status===status[i]);},{type,num,status});};
  const donate=async(c,type)=>{const r=await c.native(18036,type=>ViewMgr.gInst().getViewByName(ViewConst.gdFeteUi).cp0.getChildByName('feteGroup'+(type-1)).getChildByName('feteBtnGroup').dispatchEventWith(egret.TouchEvent.TOUCH_TAP,true),type);assert.equal(r.res,1,r.msg);};
  const clearPopup=async c=>{await c.page.evaluate(()=>{if(ViewMgr.gInst().viewIsVisible(ViewConst.backpackGetAwardTipsUi))ViewMgr.gInst().getViewByName(ViewConst.backpackGetAwardTipsUi).group.dispatchEventWith(egret.TouchEvent.TOUCH_TAP,true);});await c.page.waitForFunction(()=>!ViewMgr.gInst().viewIsVisible(ViewConst.backpackGetAwardTipsUi));};
  const claim=async(c,index)=>{await clearPopup(c);const r=await c.native(18037,index=>ViewMgr.gInst().getViewByName(ViewConst.gdFeteUi).cp0.getChildByName('boxGroup'+index).dispatchEventWith(egret.TouchEvent.TOUCH_TAP,true),index);assert.equal(r.res,1,r.msg);assert.equal(r.num,(index+1)*1000);await c.page.waitForFunction(()=>ViewMgr.gInst().viewIsVisible(ViewConst.backpackGetAwardTipsUi));await c.page.waitForFunction(index=>ViewMgr.gInst().getViewByName(ViewConst.gdFeteUi)?.info.raward_list[index].status===2,index);};
  if(!cold){
   const vice=await login(1);await open(vice);await ui(vice,0,2600,[1,1,0]);
   const member=await login(2);await open(member);await ui(member,0,2600,[1,1,0]);
   const leader=await login(0);await open(leader);await donate(leader,3);await ui(leader,3,2800,[1,1,0]);await ui(vice,0,2800,[1,1,0]);await ui(member,0,2800,[1,1,0]);
   await vice.page.waitForTimeout(1000);await vice.page.screenshot({path:path.join(output,'01-other-member-still-eligible.png')});
   report.checks.push('An original tier3 payment increases shared progress2600→2800 while already-open other members retain their own unspent daily choice');
   await donate(vice,3);await ui(vice,3,3000,[1,1,1]);await ui(member,0,3000,[1,1,1]);await member.page.waitForTimeout(1000);await member.page.screenshot({path:path.join(output,'02-member-all-chests-ready.png')});
   report.checks.push('Two actual managers each pay300gold and add200guild experience; the ordinary member has shared3000 and all three original chest buttons ready');
   for(const c of [leader,vice,member])for(const index of [0,1,2]){await claim(c,index);if(c===leader&&index===0){await c.page.waitForTimeout(1000);await c.page.screenshot({path:path.join(output,'03-first-chest-exact-popup.png')});}}
   for(const c of [leader,vice,member])await clearPopup(c);await ui(leader,3,3000,[2,2,2]);await ui(vice,3,3000,[2,2,2]);await ui(member,0,3000,[2,2,2]);
   let saved=state();for(const index of [0,1]){assert.equal(saved.people[index].wallet.res['-2'],145000);assert.equal(saved.people[index].wallet.res['-3'],700);assert.equal(saved.people[index].wallet.res['-49'],1150);assert.equal(saved.people[index].contribution,1150);assert.equal(saved.people[index].value,1150);}
   assert.equal(saved.people[2].wallet.res['-2'],145000);assert.equal(saved.people[2].wallet.res['-49'],350);report.checks.push('Each of three real members independently claims all original1000/2000/3000buttons for exact total45000coin and350contribution, without consuming another member’s claim');
   await donate(member,1);await ui(member,1,3050,[2,2,2]);await ui(leader,3,3050,[2,2,2]);await member.page.waitForTimeout(1000);await member.page.screenshot({path:path.join(output,'04-personal-paid-and-claimed.png')});
   saved=state();assert.equal(saved.fete.num,3050);assert.equal(saved.exp,3050);assert.equal(saved.people[2].wallet.res['-2'],125000);assert.equal(saved.people[2].wallet.res['-3'],1000);assert.equal(saved.people[2].wallet.res['-49'],450);assert.equal(saved.people[2].contribution,450);assert.equal(saved.people[2].value,450);
   for(const c of [leader,vice,member]){for(const type of [1,2,3])assert.equal((await c.ask(18036,{type})).res,0);for(const num of [1000,2000,3000])assert.equal((await c.ask(18037,{num})).res,0);}assert.deepEqual(state(),saved);
   report.checks.push('A member may claim before their own first sacrifice; original tier1 then costs20000coin and adds50progress, while all later daily payments and chest replays reject');
   const observer=await login(16);assert.equal((await observer.ask(18036,{type:3})).res,0);assert.equal((await observer.ask(18037,{num:1000})).res,0);assert.deepEqual(state(),saved);fixture.state=saved;await fs.writeFile(fixtureFile,JSON.stringify(fixture));report.checks.push('A real unguilded role cannot forge either sacrifice or chest requests; offline member resources and personal records remain unchanged');
  }else{
   assert.deepEqual(state(),fixture.state);for(const index of [0,1,2,16]){const c=await login(index);if(index<3){await open(c);await ui(c,index===2?1:3,3050,[2,2,2]);await c.page.waitForTimeout(1000);await c.page.screenshot({path:path.join(output,index+'-cold-personal-state.png')});for(const type of [1,2,3])assert.equal((await c.ask(18036,{type})).res,0);for(const num of [1000,2000,3000])assert.equal((await c.ask(18037,{num})).res,0);}else{assert.equal((await c.ask(18036,{type:3})).res,0);assert.equal((await c.ask(18037,{num:1000})).res,0);}assert.deepEqual(state(),fixture.state);report.checks.push('Cold native role '+c.role.rid+': exact personal tier/three claims, shared3050 and original resources survive; forged or replayed requests do not change SQL');}
  }
  for(const c of clients)report.nativeErrors.push(...await c.page.evaluate(()=>__feteErrors));assert.deepEqual(report.errors,[]);assert.deepEqual(report.resources,[]);assert.deepEqual(report.nativeErrors,[]);report.passed=true;
 }catch(error){report.passed=false;report.error=error.stack;process.exitCode=1;if(page){report.ui=await page.evaluate(()=>{const v=ViewMgr.gInst().getViewByName(ViewConst.gdFeteUi);return{visible:ViewMgr.gInst().viewIsVisible(ViewConst.gdFeteUi),info:v?.info,text:v?.cp2?.text};}).catch(()=>null);await page.screenshot({path:path.join(output,'failure.png')}).catch(()=>{});}}
 finally{await fs.writeFile(path.join(output,'report.json'),JSON.stringify(report,null,2));await browser.close();}
 console.log(JSON.stringify({output,passed:report.passed,checks:report.checks,error:report.error}));
}
main().catch(error=>{console.error(error);process.exitCode=1;});
