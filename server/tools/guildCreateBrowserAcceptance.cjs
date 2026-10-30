'use strict';
const fs=require('node:fs/promises'),path=require('node:path'),assert=require('node:assert/strict');
const {chromium,settings}=require('./browserRuntime.cjs');
async function main(){
 const rt=settings(),cold=process.argv.includes('--cold');assert.equal(rt.origin,'http://127.0.0.1:19870');assert.equal(process.env.WS_PORT,'19871');
 assert.ok(rt.dbFile.replaceAll('\\','/').includes('/runtime-verification/guild-create-atomic/'));
 const {Db}=await import('../src/db/db.ts'),{Repo}=await import('../src/db/repo.ts'),{Player}=await import('../src/game/player.ts');
 const {createHero}=await import('../src/game/modules/hero.ts'),{getRechargeSave}=await import('../src/game/services/rechargeState.ts'),{decode,ByteReader}=await import('../src/net/codec.ts');
 const {RES_ATTR}=await import('../src/game/services/attrs.ts');
 const recv=JSON.parse(await fs.readFile(path.join(__dirname,'../data/protocol/recv.json'))),send=JSON.parse(await fs.readFile(path.join(__dirname,'../data/protocol/send.json')));
 const file=path.join(rt.outputRoot,'fixture.json'),output=path.join(rt.outputRoot,'guild-create-browser-'+Date.now());await fs.mkdir(output,{recursive:true});
 const inDb=fn=>{const db=new Db(rt.dbFile);try{return fn(new Repo(db));}finally{db.close();}};
 const fixture=cold?JSON.parse(await fs.readFile(file,'utf8')):inDb(repo=>{
  assert.equal(repo.allRoles(1).length,0);
  return{roles:Array.from({length:5},(_,i)=>{const account='create_'+Date.now()+'_'+i,a=repo.findOrCreateAccount({account,zoneId:1});
   const p=new Player(repo,repo.createRole({accountId:a.id,zoneId:1,name:['自由创建者','审批创建者','自由新成员','审批新成员','未满三十元'][i],lev:160,career:1,sex:1,realm:1,gold:0}));
   p.set('hero',{heroes:[createHero(105010,1,100,5)],next_id:2,max_num:100,buy_count:0});p.set('formation',{pos:{1:1}});p.set('wallet',{res:{'-3':3000,[RES_ATTR.money]:i===4?29:30}});
   getRechargeSave(p).total_yuan=i===4?29:30;p.markDirty('recharge');assert.equal(p.flush(true),true);return{account,rid:p.rid};})};
 });
 const state=()=>inDb(repo=>({guilds:repo.allGuilds().map(g=>({id:g.guild_id,name:g.name,mode:g.join_type,leader:Number(g.leader_id),members:Object.keys(JSON.parse(g.members)).map(Number).sort(),applies:JSON.parse(g.applies).map(a=>a.rid),logs:JSON.parse(g.logs).map(l=>l.content)})).sort((a,b)=>a.id-b.id),
  roles:fixture.roles.map(r=>{const p=repo.getRole(r.rid);return{id:p.guild_id,name:p.guild_name,job:p.guild_job,gold:repo.loadModule(r.rid,'wallet',null).res['-3']};})}));
 const report={cold,checks:[],errors:[],resources:[]},browser=await chromium.launch({headless:true});let page;
 try{
  const login=async index=>{
   const p=page=await browser.newPage({viewport:{width:900,height:1000}}),packets=[],sent=[],role=fixture.roles[index];
   p.on('pageerror',e=>report.errors.push(e.message));p.on('requestfailed',r=>report.resources.push(new URL(r.url()).pathname));p.on('response',r=>{if(r.status()>=400)report.resources.push(new URL(r.url()).pathname);});
   p.on('websocket',ws=>{assert.equal(new URL(ws.url()).port,'19871');
    ws.on('framereceived',frame=>{if(typeof frame.payload==='string')return;const b=Buffer.from(frame.payload),cmd=b.readUInt16LE(4);if([12011,18000,18001,18003,18004,18006,18014,18015].includes(cmd))packets.push({cmd,data:decode(recv[cmd],new ByteReader(b.subarray(6)))});});
    ws.on('framesent',frame=>{if(typeof frame.payload==='string')return;const b=Buffer.from(frame.payload),cmd=b.readUInt16LE(4);if(cmd===18003)sent.push(decode(send[cmd],new ByteReader(b.subarray(6))));});
   });
   const wait=async(start,cmd)=>{const end=Date.now()+15000;while(Date.now()<end){const r=packets.slice(start).find(r=>r.cmd===cmd);if(r)return r.data;await p.waitForTimeout(50);}throw Error('Missing response '+cmd);};
   const native=async(cmd,fn,arg)=>{const start=packets.length;await p.evaluate(fn,arg);return wait(start,cmd);};
   const ask=(cmd,data={})=>{data={...data};for(const key of ['id','role_id'])if(typeof data[key]==='number')data[key]={lowInt:data[key]%4294967296,highInt:Math.floor(data[key]/4294967296)};return native(cmd,({cmd,data})=>NetMgr.gInst().sendMsg(cmd,data),{cmd,data});};
   await p.goto(rt.origin+'/index.html');await p.waitForFunction(()=>globalThis.LoginCtrl?.gLoginCtrl?.m_sltPoy);await p.evaluate(a=>LoginCtrl.gInst().startLogin(a),role.account);
   await p.waitForFunction(()=>!!LoginCtrl.gInst().m_curSelectServerData);await p.evaluate(()=>LoginCtrl.gInst().connectServer());await p.waitForFunction(()=>!!RoleCtrl.gInst().getRoleInfo()&&HangupCtrl.gInst().m_curStageId>0);
   return{page:p,packets,sent,wait,native,ask,index,role};
  };
  const list=async c=>{
   await c.page.evaluate(()=>{ViewMgr.gInst().closeExceptPointView({[ViewConst.mainUpUi]:true});GuildCtrl.gInst().openGuildMainFunc();});
   await c.page.waitForFunction(()=>ViewMgr.gInst().getViewByName(ViewConst.guildUi)?.m_pageGroup?.[0]?.listC);return c.ask(18006);
  };
  const info=async c=>{
   await c.page.evaluate(()=>{ViewMgr.gInst().closeExceptPointView({[ViewConst.mainUpUi]:true});ViewMgr.gInst().showView(ViewConst.guildInfoUi);});
   await c.page.waitForFunction(()=>ViewMgr.gInst().getViewByName(ViewConst.guildInfoUi)?._listC);const r=await c.ask(18000);await c.ask(18001);
   await c.page.waitForFunction(r=>{const v=ViewMgr.gInst().getViewByName(ViewConst.guildInfoUi);return v?._gdInfo?.name===r.name&&v.cp1.text.includes(r.name)&&v.cp13.numChildren===r.mem_num;},r);return r;
  };
  const create=async(c,name,approve)=>{
   await list(c);await c.page.evaluate(()=>ViewMgr.gInst().getViewByName(ViewConst.guildUi).selectTab(1));
   await c.page.waitForFunction(()=>ViewMgr.gInst().getViewByName(ViewConst.guildUi)?.m_pageGroup?.[1]?.cp3);
   await c.page.waitForFunction(gated=>ViewMgr.gInst().getViewByName(ViewConst.guildUi).m_pageGroup[1].cp2.text===(gated?'充值30元可创建军团':''),c.index===4);
   await c.page.evaluate(({name,approve})=>{const v=ViewMgr.gInst().getViewByName(ViewConst.guildUi).m_pageGroup[1];v.cp0.text=name;v.cp1.text='原生创建验收';if(approve)v.cp5.dispatchEventWith(egret.TouchEvent.TOUCH_TAP,true);},{name,approve});
   await c.page.waitForTimeout(500);await c.page.screenshot({path:path.join(output,c.index+'-create-form.png')});
   const r=await c.native(18003,()=>ViewMgr.gInst().getViewByName(ViewConst.guildUi).m_pageGroup[1].cp3.dispatchEventWith(egret.TouchEvent.TOUCH_TAP,true));
   assert.equal(c.sent.at(-1).join_type,approve?2:1);
   if(r.res===1)await c.page.waitForFunction(()=>ViewMgr.gInst().viewIsVisible(ViewConst.guildMainUi)&&ViewMgr.gInst().getViewByName(ViewConst.guildMainUi)?.cp3&&!ViewMgr.gInst().viewIsVisible(ViewConst.guildUi));
   return r;
  };
  const apply=async(c,id,free)=>{
   await list(c);await c.page.waitForFunction(id=>{const list=ViewMgr.gInst().getViewByName(ViewConst.guildUi).m_pageGroup[0].cp1;for(let i=0;i<list.numChildren;i++)if(Number(list.getChildAt(i).data?.guild_id?.dataNum)===id)return true;return false;},id);
   const r=await c.native(18004,({id,free})=>{const list=ViewMgr.gInst().getViewByName(ViewConst.guildUi).m_pageGroup[0].cp1;for(let i=0;i<list.numChildren;i++){const row=list.getChildAt(i);if(Number(row.data?.guild_id?.dataNum)===id){if(row.cp5.visible!==free||row.cp4.visible===free)throw Error('Wrong native apply button');(free?row.cp5:row.cp4).dispatchEventWith(egret.TouchEvent.TOUCH_TAP,true);return;}}throw Error('Guild row missing');},{id,free});assert.equal(r.res,1,r.msg);
  };
  if(!cold){
   const gate=await login(4),before=state();assert.equal((await create(gate,'门槛拒绝',false)).res,0);assert.deepEqual(state(),before);await gate.page.close();
   report.checks.push('Original create tab/button preserves the thirty-yuan requirement: 29 yuan cannot create or lose gold');
   const free=await login(0);assert.equal((await create(free,'自由创建',false)).res,1);fixture.freeId=state().guilds.find(g=>g.name==='自由创建').id;
   assert.equal(state().guilds[0].mode,0);assert.equal(state().roles[0].gold,2900);assert.equal((await info(free)).join_type,1);
   const member=await login(2);await apply(member,fixture.freeId,true);await member.page.waitForFunction(()=>!RoleCtrl.gInst().getRoleInfo().guild_id.isEqualNum('0'));
   assert.equal(state().roles[2].id,fixture.freeId);await member.page.close();
   await info(free);await free.page.waitForTimeout(700);await free.page.screenshot({path:path.join(output,'01-free-created-and-joined.png')});
   report.checks.push('Native default mode1 creates stored free0 for exactly100 gold, and another client joins immediately through the real free button');
   const approve=await login(1);assert.equal((await create(approve,'审批创建',true)).res,1);fixture.approveId=state().guilds.find(g=>g.name==='审批创建').id;
   assert.equal(state().guilds.find(g=>g.id===fixture.approveId).mode,1);assert.equal((await info(approve)).join_type,2);
   const applicant=await login(3);await apply(applicant,fixture.approveId,false);assert.equal(state().roles[3].id,0);
   assert.deepEqual(state().guilds.find(g=>g.id===fixture.approveId).applies,[applicant.role.rid]);
   await approve.page.evaluate(()=>ViewMgr.gInst().showView(ViewConst.gdApproveUi));await approve.page.waitForFunction(()=>ViewMgr.gInst().getViewByName(ViewConst.gdApproveUi)?.cp1);await approve.ask(18014);
   await approve.page.waitForFunction(()=>ViewMgr.gInst().getViewByName(ViewConst.gdApproveUi)?.cp1?.numChildren===1);
   assert.equal((await approve.native(18015,()=>ViewMgr.gInst().getViewByName(ViewConst.gdApproveUi).cp1.getChildAt(0).cp2.dispatchEventWith(egret.TouchEvent.TOUCH_TAP,true))).res,1);
   await applicant.page.waitForFunction(()=>!RoleCtrl.gInst().getRoleInfo().guild_id.isEqualNum('0'));await applicant.page.close();
   await info(approve);await approve.page.waitForTimeout(700);await approve.page.screenshot({path:path.join(output,'02-approval-created-and-joined.png')});
   report.checks.push('Native approval selector sends2, stores approval1, and the real applicant button waits for the actual leader approval before membership');
   const saved=state();for(const c of [free,approve])assert.equal((await c.ask(18003,{name:'重复创建',board:'',join_type:1,need_lev:1,flag_id:1,banner:'重复'})).res,0);
   assert.deepEqual(state(),saved);assert.deepEqual(saved.roles.map(r=>r.gold),[2900,2900,3000,3000,3000]);
   fixture.state=state();await fs.writeFile(file,JSON.stringify(fixture));report.checks.push('Repeated create requests cannot create another guild or repeat the exact100-gold charge');
  }else{
   assert.deepEqual(state(),fixture.state);
   for(const index of [0,1,2,3,4]){const c=await login(index);page=c.page;const expected=fixture.state.roles[index];
    await c.page.waitForFunction(expected=>Number(RoleCtrl.gInst().getRoleInfo().guild_id.dataNum)===expected.id&&Number(RoleCtrl.gInst().getRoleInfo().gold)===expected.gold,expected);
    if(index<4){const value=await info(c);assert.equal(Number(value.guild_id),expected.id);assert.equal(value.join_type,[0,2].includes(index)?1:2);assert.equal(value.mem_num,2);
     const members=(await c.ask(18001)).members;assert.equal(members.filter(m=>m.post===100).length,1);assert.equal(members.find(m=>Number(m.role_id)===fixture.roles[index].rid).post,index<2?100:10);
     assert.equal((await c.ask(18003,{name:'冷重复创建',board:'',join_type:1,need_lev:1,flag_id:1,banner:'重复'})).res,0);
    }else{const value=await list(c);assert.deepEqual(value.guild_list.map(g=>g.join_type).sort(),[1,2]);
     await c.page.waitForFunction(()=>ViewMgr.gInst().getViewByName(ViewConst.guildUi)?.m_pageGroup?.[0]?.cp1?.numChildren===2);
    }
    assert.deepEqual(state(),fixture.state);await c.page.waitForTimeout(700);await c.page.screenshot({path:path.join(output,index+'-cold.png')});await c.page.close();
    report.checks.push('Cold native role '+c.role.rid+': guild identity, native mode, leader/member position and exact wallet survive; duplicate creation has no effect');
   }
  }
  assert.deepEqual(report.errors,[]);assert.deepEqual(report.resources,[]);report.passed=true;
 }catch(error){report.passed=false;report.error=error.stack;process.exitCode=1;if(page){
  report.renderState=await page.evaluate(()=>{const v=ViewMgr.gInst().getViewByName(ViewConst.guildInfoUi);return{visible:ViewMgr.gInst().viewIsVisible(ViewConst.guildInfoUi),name:v?._gdInfo?.name,text:v?.cp1?.text,count:v?.cp13?.numChildren,source:v?._listC?.source?.length,main:ViewMgr.gInst().viewIsVisible(ViewConst.guildMainUi)};}).catch(()=>null);
  await page.screenshot({path:path.join(output,'failure.png')}).catch(()=>{});}}
 finally{await fs.writeFile(path.join(output,'report.json'),JSON.stringify(report,null,2));await browser.close();}
 console.log(JSON.stringify({output,passed:report.passed,checks:report.checks,error:report.error}));
}
main().catch(error=>{console.error(error);process.exitCode=1;});
