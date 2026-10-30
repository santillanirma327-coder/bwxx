'use strict';
const fs=require('node:fs/promises'),path=require('node:path'),assert=require('node:assert/strict');
const {chromium,settings}=require('./browserRuntime.cjs');
async function main(){
 const rt=settings(),cold=process.argv.includes('--cold'),audit=process.env.GUILD_AUTHORITY_AUDIT==='1',httpPort=audit?19950:19880,wsPort=String(httpPort+1),directory=audit?'guild-authoritative-settings':'guild-join-settings';
 assert.equal(rt.origin,'http://127.0.0.1:'+httpPort);assert.equal(process.env.WS_PORT,wsPort);
 assert.ok(rt.dbFile.replaceAll('\\','/').includes('/runtime-verification/'+directory+'/'));
 const {Db}=await import('../src/db/db.ts'),{Repo}=await import('../src/db/repo.ts'),{Player}=await import('../src/game/player.ts');
 const {createHero}=await import('../src/game/modules/hero.ts'),{decode,ByteReader}=await import('../src/net/codec.ts');
 const recv=JSON.parse(await fs.readFile(path.join(__dirname,'../data/protocol/recv.json'))),file=path.join(rt.outputRoot,'fixture.json');
 const output=path.join(rt.outputRoot,'guild-settings-browser-'+Date.now());await fs.mkdir(output,{recursive:true});
 const inDb=fn=>{const db=new Db(rt.dbFile);try{return fn(new Repo(db));}finally{db.close();}};
 const fixture=cold?JSON.parse(await fs.readFile(file,'utf8')):inDb(repo=>{
  assert.equal(repo.allRoles(1).length,0);const now=Math.floor(Date.now()/1000),members={};
  const roles=Array.from({length:5},(_,i)=>{const account='settings_'+Date.now()+'_'+i,a=repo.findOrCreateAccount({account,zoneId:1});
   const p=new Player(repo,repo.createRole({accountId:a.id,zoneId:1,name:['设置团长','设置副团','设置团员','低级申请','直接加入'][i],lev:i===0?30:i===3?18:160,career:1,sex:1,realm:1,gold:0}));
   if(i<3){p.updateRole({guild_id:7901,guild_name:'入团设置',guild_job:2-i});members[p.rid]={rid:p.rid,post:2-i,value:0,dailyValue:0,enterTime:now,lastLogin:now};}
   p.set('hero',{heroes:[createHero(105010,1,100,5)],next_id:2,max_num:100,buy_count:0});p.set('formation',{pos:{1:1}});p.set('wallet',{res:{'-3':3000,'-2':100000000,'-49':1000000,'-58':1000}});assert.equal(p.flush(true),true);return{account,rid:p.rid};});
  repo.saveGuild({id:7901,name:'入团设置',lev:1,exp:0,board:'设置原生验收',banner:'',flagId:1,joinType:2,joinLev:20,leaderId:roles[0].rid,createTime:now,members,applies:[],skills:{'1:1':2},logs:[]});return{roles};
 });
 const state=()=>inDb(repo=>{const g=repo.allGuilds().find(g=>g.guild_id===7901);return{mode:g.join_type,level:g.join_lev,skills:JSON.parse(g.skills),active:g.active,members:Object.keys(JSON.parse(g.members)).map(Number).sort(),applies:JSON.parse(g.applies).map(a=>a.rid),logs:JSON.parse(g.logs).map(l=>l.content),
  roles:fixture.roles.map(r=>{const p=repo.getRole(r.rid);return{id:p.guild_id,job:p.guild_job,wallet:repo.loadModule(r.rid,'wallet',null).res};})};});
 const report={cold,checks:[],errors:[],resources:[]},browser=await chromium.launch({headless:true});let page;
 try{
  const login=async index=>{
   const p=page=await browser.newPage({viewport:{width:900,height:1000}}),packets=[],role=fixture.roles[index];
   p.on('pageerror',e=>report.errors.push(e.message));p.on('requestfailed',r=>report.resources.push(new URL(r.url()).pathname));p.on('response',r=>{if(r.status()>=400)report.resources.push(new URL(r.url()).pathname);});
   p.on('websocket',ws=>{assert.equal(new URL(ws.url()).port,wsPort);ws.on('framereceived',frame=>{if(typeof frame.payload==='string')return;const b=Buffer.from(frame.payload),cmd=b.readUInt16LE(4);if([12011,18000,18001,18004,18006,18008,18013,18014,18015,18024,18030].includes(cmd))packets.push({cmd,data:decode(recv[cmd],new ByteReader(b.subarray(6)))});});});
   const wait=async(start,cmd)=>{const end=Date.now()+15000;while(Date.now()<end){const r=packets.slice(start).find(r=>r.cmd===cmd);if(r)return r.data;await p.waitForTimeout(50);}throw Error('Missing response '+cmd);};
   const native=async(cmd,fn,arg)=>{const start=packets.length;await p.evaluate(fn,arg);return wait(start,cmd);};
   const ask=(cmd,data={})=>{data={...data};for(const key of ['id','role_id'])if(typeof data[key]==='number')data[key]={lowInt:data[key]%4294967296,highInt:Math.floor(data[key]/4294967296)};return native(cmd,({cmd,data})=>NetMgr.gInst().sendMsg(cmd,data),{cmd,data});};
   await p.goto(rt.origin+'/index.html');await p.waitForFunction(()=>globalThis.LoginCtrl?.gLoginCtrl?.m_sltPoy);await p.evaluate(a=>LoginCtrl.gInst().startLogin(a),role.account);
   await p.waitForFunction(()=>!!LoginCtrl.gInst().m_curSelectServerData);await p.evaluate(()=>LoginCtrl.gInst().connectServer());await p.waitForFunction(()=>!!RoleCtrl.gInst().getRoleInfo()&&HangupCtrl.gInst().m_curStageId>0);return{page:p,packets,wait,native,ask,index,role};
  };
  const info=async c=>{
   await c.page.evaluate(()=>{ViewMgr.gInst().closeExceptPointView({[ViewConst.mainUpUi]:true});ViewMgr.gInst().showView(ViewConst.guildInfoUi);});
   await c.page.waitForFunction(()=>ViewMgr.gInst().getViewByName(ViewConst.guildInfoUi)?._listC);const r=await c.ask(18000);await c.ask(18001);
   await c.page.waitForFunction(r=>{const v=ViewMgr.gInst().getViewByName(ViewConst.guildInfoUi);return ViewMgr.gInst().viewIsVisible(ViewConst.guildInfoUi)&&v?._gdInfo?.name===r.name&&v.cp1.text.includes(r.name)&&v.cp13.numChildren===r.mem_num;},r);return r;
  };
  const open=async c=>{
   const current=await info(c);await c.page.evaluate(()=>ViewMgr.gInst().getViewByName(ViewConst.guildInfoUi).cp10.dispatchEventWith(egret.TouchEvent.TOUCH_TAP,true));
   await c.page.waitForFunction(()=>ViewMgr.gInst().viewIsVisible(ViewConst.gdJoinSetUi)&&ViewMgr.gInst().getViewByName(ViewConst.gdJoinSetUi)?.cp6);
   // No compensating query: a real first open must show the current settings itself.
   await c.page.waitForFunction(expected=>{const v=ViewMgr.gInst().getViewByName(ViewConst.gdJoinSetUi);return v?._vFlag===expected.join_type&&v.curLevel===expected.join_lev&&v.cp6.text===expected.join_lev+'级';},current);
  };
  const change=async(c,type,lev)=>{
   await open(c);await c.page.evaluate(({type,lev})=>{const v=ViewMgr.gInst().getViewByName(ViewConst.gdJoinSetUi);(type===1?v.cp5:v.cp4).dispatchEventWith(egret.TouchEvent.TOUCH_TAP,true);
    for(let i=0;i<10&&v.curLevel!==lev;i++)(v.curLevel<lev?v.cp7:v.cp8).dispatchEventWith(egret.TouchEvent.TOUCH_TAP,true);if(v.curLevel!==lev)throw Error('Native level selector mismatch');},{type,lev});
   const r=await c.native(18013,()=>ViewMgr.gInst().getViewByName(ViewConst.gdJoinSetUi).cp2.dispatchEventWith(egret.TouchEvent.TOUCH_TAP,true));assert.equal(r.res,1,r.msg);assert.equal(r.type,type);assert.equal(r.lev,lev);
   await c.page.waitForFunction(()=>!ViewMgr.gInst().viewIsVisible(ViewConst.gdJoinSetUi));assert.equal(state().mode,type===1?0:1);assert.equal(state().level,lev);
  };
  const list=async c=>{
   await c.page.evaluate(()=>{ViewMgr.gInst().closeExceptPointView({[ViewConst.mainUpUi]:true});GuildCtrl.gInst().openGuildMainFunc();});await c.page.waitForFunction(()=>ViewMgr.gInst().getViewByName(ViewConst.guildUi)?.m_pageGroup?.[0]?.listC);const r=await c.ask(18006);
   await c.page.waitForFunction(()=>ViewMgr.gInst().getViewByName(ViewConst.guildUi).m_pageGroup[0].cp1.numChildren===1);return r.guild_list[0];
  };
  const apply=async(c,free)=>{
   await list(c);const r=await c.native(18004,free=>{const row=ViewMgr.gInst().getViewByName(ViewConst.guildUi).m_pageGroup[0].cp1.getChildAt(0);if(row.cp5.visible!==free||row.cp4.visible===free)throw Error('Native join mode mismatch');(free?row.cp5:row.cp4).dispatchEventWith(egret.TouchEvent.TOUCH_TAP,true);},free);assert.equal(r.res,1,r.msg);
  };
  const approve=async(c,success)=>{
   await info(c);await c.page.evaluate(()=>ViewMgr.gInst().getViewByName(ViewConst.guildInfoUi).cp8.dispatchEventWith(egret.TouchEvent.TOUCH_TAP,true));
   await c.page.waitForFunction(()=>ViewMgr.gInst().getViewByName(ViewConst.gdApproveUi)?.cp1);await c.ask(18014);await c.page.waitForFunction(()=>ViewMgr.gInst().getViewByName(ViewConst.gdApproveUi).cp1.numChildren===1);
   const r=await c.native(18015,()=>ViewMgr.gInst().getViewByName(ViewConst.gdApproveUi).cp1.getChildAt(0).cp2.dispatchEventWith(egret.TouchEvent.TOUCH_TAP,true));assert.equal(r.res,success?1:0,r.msg);
  };
  if(!cold){
   const initial=state(),leader=await login(0);await open(leader);await leader.page.waitForTimeout(1000);await leader.page.screenshot({path:path.join(output,'01-first-open-legacy-approval.png')});
   await change(leader,1,10);assert.deepEqual(state().skills,initial.skills);assert.deepEqual(state().roles.map(r=>r.wallet),initial.roles.map(r=>r.wallet));assert.equal(state().active,initial.active);
   report.checks.push('Actual first-open settings recover legacy mode2/level20; native free1/level10 save repairs stored mode0 without changing skills, active progress or any wallet');
   const direct=await login(4);await apply(direct,true);await direct.page.waitForFunction(()=>!RoleCtrl.gInst().getRoleInfo().guild_id.isEqualNum('0'));await direct.page.close();
   const vice=await login(1);await change(vice,2,20);const low=await login(3);let listed=await list(low);assert.equal(listed.join_type,2);assert.equal(listed.join_lev,20);
   assert.equal(await low.page.evaluate(()=>ViewMgr.gInst().getViewByName(ViewConst.guildUi).m_pageGroup[0].cp1.getChildAt(0).cp4.enabled),false);
   const before=state();assert.equal((await low.ask(18004,{id:7901})).res,0);assert.deepEqual(state(),before);
   report.checks.push('Vice native settings immediately switch to approval2/level20; real free join works before the change and the low-level row is disabled afterward');
   await change(vice,2,10);await apply(low,false);listed=await list(low);assert.equal(listed.in_apply,1);
   await low.page.waitForFunction(()=>ViewMgr.gInst().getViewByName(ViewConst.guildUi).m_pageGroup[0].cp1.getChildAt(0).cp4.label==='已申请');await low.page.waitForTimeout(1600);await low.page.screenshot({path:path.join(output,'02-personal-pending-row.png')});
   await change(leader,2,20);await approve(leader,false);assert.equal(state().roles[3].id,0);assert.deepEqual(state().applies,[low.role.rid]);
   await change(leader,2,10);await approve(leader,true);await low.page.waitForFunction(()=>!RoleCtrl.gInst().getRoleInfo().guild_id.isEqualNum('0'));await low.page.close();
   report.checks.push('Personal pending row displays already-applied; raising requirements preserves the request but blocks low-level approval, and lowering again permits the actual approval button');
   const member=await login(2),saved=state();assert.equal((await member.ask(18013,{type:1,lev:1})).res,0);assert.deepEqual(state(),saved);await member.page.close();
   await open(vice);assert.equal((await leader.ask(18008,{role_id:vice.role.rid,post:10})).res,1);await vice.page.waitForFunction(()=>!ViewMgr.gInst().viewIsVisible(ViewConst.gdJoinSetUi));
   const unchanged=state();assert.equal((await vice.ask(18013,{type:1,lev:1})).res,0);assert.deepEqual(state(),unchanged);
   report.checks.push('An already-open vice settings window closes on authoritative demotion, and subsequent settings requests are rejected');
   await open(leader);await leader.page.waitForTimeout(1600);await leader.page.screenshot({path:path.join(output,'03-final-approval10.png')});
   fixture.state=state();assert.equal(fixture.state.members.length,5);assert.deepEqual(fixture.state.applies,[]);assert.deepEqual(fixture.state.skills,initial.skills);assert.equal(fixture.state.active,initial.active);assert.deepEqual(fixture.state.roles.map(r=>r.wallet),initial.roles.map(r=>r.wallet));
   await fs.writeFile(file,JSON.stringify(fixture));report.checks.push('Ordinary member cannot forge18013; all five identities, every wallet, skill levels and active progress retain the expected state');
  }else{
   assert.deepEqual(state(),fixture.state);
   for(const index of [0,1,2,3,4]){const c=await login(index);page=c.page;const value=await info(c);assert.equal(value.join_type,2);assert.equal(value.join_lev,10);assert.equal(value.mem_num,5);
    if(index===0){await open(c);await c.page.waitForTimeout(1000);await c.page.screenshot({path:path.join(output,index+'-cold-settings.png')});assert.equal((await c.ask(18013,{type:2,lev:10})).res,1);}
    else assert.equal((await c.ask(18013,{type:1,lev:1})).res,0);
    assert.deepEqual(state(),fixture.state);await c.page.close();report.checks.push('Cold native role '+c.role.rid+': approval2/level10, five members, original skills and wallets survive; unchanged or unauthorized request has no effect');
   }
  }
  assert.deepEqual(report.errors,[]);assert.deepEqual(report.resources,[]);report.passed=true;
 }catch(error){report.passed=false;report.error=error.stack;process.exitCode=1;if(page){report.renderState=await page.evaluate(()=>{const v=ViewMgr.gInst().getViewByName(ViewConst.gdJoinSetUi);return{visible:ViewMgr.gInst().viewIsVisible(ViewConst.gdJoinSetUi),mode:v?._vFlag,level:v?.curLevel,text:v?.cp6?.text,info:GuildCtrl.gInst()._gdInfo&&{mode:GuildCtrl.gInst()._gdInfo.join_type,level:GuildCtrl.gInst()._gdInfo.join_lev}};}).catch(()=>null);await page.screenshot({path:path.join(output,'failure.png')}).catch(()=>{});}}
 finally{await fs.writeFile(path.join(output,'report.json'),JSON.stringify(report,null,2));await browser.close();}
 console.log(JSON.stringify({output,passed:report.passed,checks:report.checks,error:report.error}));
}
main().catch(error=>{console.error(error);process.exitCode=1;});
