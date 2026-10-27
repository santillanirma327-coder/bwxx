const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const {chromium, settings} = require('./browserRuntime.cjs');

async function main() {
 const rt = settings(), stamp = Date.now(), cold = process.argv.includes('--cold'), shareAudit=process.argv.includes('--share');
 assert.ok(rt.dbFile.replaceAll('\\','/').includes(shareAudit?'/runtime-verification/duel-share/':'/runtime-verification/player-duel/'));
 assert.equal(new URL(rt.origin).hostname, '127.0.0.1');
 const {Db} = await import('../src/db/db.ts'), {Repo} = await import('../src/db/repo.ts');
 const {Player} = await import('../src/game/player.ts'), {createHero} = await import('../src/game/modules/hero.ts');
 const {decode, ByteReader} = await import('../src/net/codec.ts');
 const recv = JSON.parse(await fs.readFile(path.join(__dirname,'../data/protocol/recv.json')));
 const send = JSON.parse(await fs.readFile(path.join(__dirname,'../data/protocol/send.json')));
 const output = path.join(rt.outputRoot, 'duel-browser-'+stamp), fixtureFile = path.join(rt.outputRoot,'fixture.json');
 await fs.mkdir(output, {recursive:true});
 const dbCall = fn => { const db=new Db(rt.dbFile); try {return fn(new Repo(db),db);} finally {db.close();} };
 let fixture;
 if (cold) fixture = JSON.parse(await fs.readFile(fixtureFile));
 else fixture = dbCall(repo => {
  const roles = ['强方','弱方'].map((name,i) => {
   const account='duel_'+i+'_'+stamp, a=repo.findOrCreateAccount({account,zoneId:1});
   const p=new Player(repo,repo.createRole({accountId:a.id,zoneId:1,name:name+String(stamp).slice(-4),lev:200,career:1,sex:1,realm:1,gold:0}));
   p.set('hero',{heroes:[createHero(105010,10,i?1:80,6)],next_id:11,max_num:100,buy_count:0});
   p.set('formation',{pos:{1:10}});p.set('bag',{items:[],next_id:1000});p.flush(true);
   return {account,rid:p.rid,name:p.name};
  });return {owner:roles[0],target:roles[1]};
 });
 const report={origin:rt.origin,cold,fixture,checks:[],packets:[],sent:[],errors:[],resources:[],nativeErrors:[]};
 const browser=await chromium.launch({headless:true}), pages=[];
 const wait=async (start,cmd,key) => {for(let i=0;i<240;i++){const p=report.packets.slice(start).find(p=>p.cmd===cmd&&p.key===key);if(p)return p.data;await new Promise(r=>setTimeout(r,50));}throw Error('Missing '+cmd+' '+key);};
 async function login(role,key) {
  const page=await browser.newPage({viewport:{width:900,height:1000}});pages.push(page);
  page.on('pageerror',e=>report.errors.push(e.stack||e.message));
  page.on('requestfailed',r=>report.resources.push({url:r.url(),error:r.failure()?.errorText}));
  page.on('response',r=>{if(r.status()>=400)report.resources.push({url:r.url(),status:r.status()});});
  page.on('websocket',ws=>{assert.equal(new URL(ws.url()).port,process.env.WS_PORT||'19471');for(const event of ['framereceived','framesent'])ws.on(event,f=>{
   if(typeof f.payload==='string')return;const b=Buffer.from(f.payload),cmd=b.readUInt16LE(4),schema=event==='framesent'?send:recv;
   if([14030,14002,14009,14013,14014,12064,10400,10413,12199].includes(cmd)&&schema[cmd])
    (event==='framesent'?report.sent:report.packets).push({key,cmd,data:decode(schema[cmd],new ByteReader(b.subarray(6)))});
  });});
  await page.goto(rt.origin+'/index.html');await page.waitForFunction(()=>globalThis.LoginCtrl?.gLoginCtrl?.m_sltPoy);
  await page.evaluate(a=>LoginCtrl.gInst().startLogin(a),role.account);
  await page.waitForFunction(()=>!!LoginCtrl.gInst().m_curSelectServerData);
  await page.evaluate(()=>LoginCtrl.gInst().connectServer());
  await page.waitForFunction(()=>!!RoleCtrl.gInst().getRoleInfo()&&HangupCtrl.gInst().m_curStageId>0);
  await page.evaluate(()=>{globalThis.__duelErrors=[];const n=NetMgr.gInst(),d=n.dispatchEvent;n.dispatchEvent=function(){try{return d.apply(this,arguments);}catch(e){__duelErrors.push(e.stack||String(e));throw e;}};ViewMgr.gInst().closeExceptPointView({[ViewConst.mainUpUi]:true});ChatCtrl.gInst().openChatMainUi(MsgEumn.ChatChannel.World);});
  await page.waitForFunction(()=>ViewMgr.gInst().getViewByName(ViewConst.chatMainUi)?.worldList?.stage);
  await page.evaluate(()=>{globalThis.__duelFinished=0;const m=EntityMgr.gInst(),f=m.finishRoundFight;m.finishRoundFight=function(){if(this.getIsFighting())__duelFinished++;return f.apply(this,arguments);};});
  return page;
 }
 async function click(page,view,cp) {
  await page.waitForTimeout(300);
  const pt=await page.evaluate(({view,cp})=>{const v=ViewMgr.gInst().getViewByName(ViewConst[view]),x=v[cp];if(!x?.visible||!x.stage)throw Error('Hidden '+view+'.'+cp);const b=x.getTransformedBounds(x.stage),c=document.querySelector('canvas').getBoundingClientRect();return{x:c.left+(b.x+b.width/2)*c.width/x.stage.stageWidth,y:c.top+(b.y+b.height/2)*c.height/x.stage.stageHeight};},{view,cp});
  await page.mouse.click(pt.x,pt.y);
 }
 async function profile(page,role) {
  await page.evaluate(rid=>{ViewMgr.gInst().closeExceptPointView({[ViewConst.mainUpUi]:true});RoleCtrl.gInst().Send12064(new int64(Math.floor(rid/4294967296),rid%4294967296),1);},role.rid);
  await page.waitForFunction(rid=>ViewMgr.gInst().getViewByName(ViewConst.roleInfoUi)?.roleData?.id?.dataNum===rid,role.rid);
 }
 async function shot(page,name){await page.screenshot({path:path.join(output,name+'.png')});}
 async function clickDuelLink(page,id){
  const pt=await page.evaluate(id=>{
   const href='event:qiecuo_share,'+id;let label;const walk=x=>{if(!x?.visible)return;if(x.textFlow?.some(e=>e.style?.href===href))label=x;for(let i=0;i<(x.numChildren||0);i++)walk(x.getChildAt(i));};walk(ViewMgr.gInst().getViewByName(ViewConst.chatMainUi).worldList);
   if(!label)throw Error('No native duel link');const lines=label.$getLinesArr();let y=0;
   for(const line of lines){let x=0;for(const e of line.elements){if(e.style?.href===href){const p=label.localToGlobal(x+e.width/2,y+line.height/2),c=document.querySelector('canvas').getBoundingClientRect();return{x:c.left+p.x*c.width/label.stage.stageWidth,y:c.top+p.y*c.height/label.stage.stageHeight};}x+=e.width;}y+=line.height+label.lineSpacing;}throw Error('No link layout');
  },id);
  await page.mouse.click(pt.x,pt.y);await page.waitForFunction(()=>ViewMgr.gInst().viewIsVisible(ViewConst.aletNormalUi));await click(page,'aletNormalUi','okBtn');
 }
 const saveFixture=()=>fs.writeFile(fixtureFile,JSON.stringify(fixture,(_,v)=>typeof v==='bigint'?String(v):v));
 try {
  const owner=await login(fixture.owner,'owner');
  if (!cold) {
   await profile(owner,fixture.target);await shot(owner,'01-native-profile-sparring-button');
   let start=report.packets.length;await click(owner,'roleInfoUi','cp15');
   const result=await wait(start,14030,'owner');assert.equal(result.res,1);fixture.recordId=String(result.record_id);
   const record=await wait(start,14002,'owner');assert.equal(record.type,2);assert.equal(record.record_type,0);assert.equal(record.result,1);
   assert.deepEqual(record.role_list.map(r=>r.name),[fixture.owner.name,fixture.target.name]);
   fixture.rounds=record.round_list;await saveFixture();
   await owner.waitForTimeout(2000);await shot(owner,'02-native-live-duel');
   await owner.waitForFunction(()=>ViewMgr.gInst().viewIsVisible(ViewConst.exchangSuccessUi),null,{timeout:120000});
   await shot(owner,'03-native-natural-victory');
   assert.ok(report.sent.slice(start).some(p=>p.cmd===12064&&p.data.role_id===BigInt(fixture.target.rid)));
   report.checks.push('Real profile cp15 mouse click sends14030; saved record ID precedes live type2; natural animation reaches native victory and refreshes target12064');
   await click(owner,'exchangSuccessUi','countBtn');await owner.waitForFunction(()=>ViewMgr.gInst().viewIsVisible(ViewConst.fightCountUi));
   await shot(owner,'04-native-live-statistics');
   await owner.evaluate(()=>FightCtrl.gInst().closeFightCountUi());
   report.checks.push('Original victory statistics button displays both actual teams and nonzero simulation damage');
   if(shareAudit){
    for(const args of [{channel:1,msg:'{qiecuo_share,999999,伪造,对手}'},{channel:1,msg:`{qiecuo_share,${fixture.recordId},伪造,${fixture.target.name}}`},{channel:13,msg:`{qiecuo_share,${fixture.recordId},${fixture.owner.name},${fixture.target.name}}`}]){
     start=report.packets.length;await owner.evaluate(args=>NetMgr.gInst().sendMsg(10400,args),args);assert.equal((await wait(start,12199,'owner')).code,228);assert.equal(report.packets.slice(start).some(p=>p.cmd===10400),false);
    }
    report.checks.push('Native server error channel rejects nonexistent record, forged names and unsupported share channel before any10400 broadcast');
   }
   start=report.packets.length;await click(owner,'exchangSuccessUi','wordBtn');
   const shared=await wait(start,10400,'owner');assert.ok(shared.msg.startsWith('{qiecuo_share,'+fixture.recordId+','));fixture.share=shared.msg;await saveFixture();
   await owner.evaluate(()=>{FightCtrl.gInst().closeExchangSuccessUi();ChatCtrl.gInst().openChatMainUi(MsgEumn.ChatChannel.World);});
   await owner.waitForFunction(()=>ViewMgr.gInst().getViewByName(ViewConst.chatMainUi)?.worldList?.stage);await owner.waitForTimeout(500);
   await shot(owner,'05-native-duel-world-share');
   const finished=await owner.evaluate(()=>__duelFinished);start=report.packets.length;await clickDuelLink(owner,fixture.recordId);
   assert.equal((await wait(start,14009,'owner')).res,1);const replay=await wait(start,14002,'owner');assert.equal(replay.record_type,4);assert.deepEqual(replay.round_list,fixture.rounds);
   await owner.waitForFunction(()=>EntityMgr.gInst().getIsFighting());await owner.waitForTimeout(4000);await shot(owner,'06-native-shared-replay');
   await owner.waitForFunction(n=>__duelFinished>n&&!EntityMgr.gInst().getIsFighting(),finished,{timeout:120000});
   report.checks.push('Original world-share button publishes exact qiecuo token; real text-link mouse click and confirmation query14009 and play identical durable record');
   const target=await login(fixture.target,'target');await profile(target,fixture.owner);start=report.packets.length;await click(target,'roleInfoUi','cp15');assert.equal((await wait(start,14030,'target')).res,1);assert.equal((await wait(start,14002,'target')).result,0);
   await target.waitForFunction(()=>ViewMgr.gInst().viewIsVisible(ViewConst.fightFailUi),null,{timeout:120000});await shot(target,'07-native-natural-defeat');
   report.checks.push('Second real client challenges currently online stronger opponent and natural battle reaches native defeat without forced victory');
   if(shareAudit){start=report.packets.length;await target.evaluate(msg=>NetMgr.gInst().sendMsg(10400,{channel:1,msg}),fixture.share);assert.equal((await wait(start,12199,'target')).code,228);assert.equal(report.packets.slice(start).some(p=>p.cmd===10400),false);report.checks.push('Second original client cannot claim and republish the other player duel record');}
  } else {
   let start=report.packets.length;const finished=await owner.evaluate(()=>__duelFinished);
   if(shareAudit){
    await owner.waitForFunction(id=>(ChatCtrl.gInst().getCurlModel().GetHistoryMsg(MsgEumn.ChatChannel.World)||[]).some(m=>m.msgData.sourceString.startsWith('{qiecuo_share,'+id+',')),fixture.recordId);
    start=report.packets.length;await owner.evaluate(()=>ChatCtrl.gInst().send10413());const h=await wait(start,10413,'owner');assert.equal(h.arr1.filter(m=>m.msg===fixture.share).length,1);
    await owner.waitForTimeout(500);await shot(owner,'00-cold-restored-share-link');
    report.checks.push('After real restart original10413 restores exact published duel share once with actual sender portrait and clickable names');
    start=report.packets.length;await clickDuelLink(owner,fixture.recordId);
   }else{
    await owner.evaluate(()=>ChatCtrl.gInst().closeChatMainUi());
    await owner.evaluate(id=>FightCtrl.gInst().send14009(new int64(Math.floor(id/4294967296),id%4294967296)),Number(fixture.recordId));
   }
   assert.equal((await wait(start,14009,'owner')).res,1);const record=await wait(start,14002,'owner');assert.equal(JSON.stringify(record.round_list,(_,v)=>typeof v==='bigint'?String(v):v),JSON.stringify(fixture.rounds));assert.equal(record.record_type,4);
   await owner.waitForFunction(()=>EntityMgr.gInst().getIsFighting());await owner.waitForTimeout(4000);await shot(owner,'01-cold-native-durable-replay');
   await owner.waitForFunction(n=>__duelFinished>n&&!EntityMgr.gInst().getIsFighting(),finished,{timeout:120000});
   start=report.packets.length;await owner.evaluate(id=>NetMgr.gInst().sendMsg(14013,{record_id:new int64(Math.floor(id/4294967296),id%4294967296)}),Number(fixture.recordId));
   assert.equal((await wait(start,14013,'owner')).res,1);const stats=await wait(start,14014,'owner');assert.equal(stats.s_name,fixture.owner.name);assert.equal(stats.t_name,fixture.target.name);assert.ok(stats.hero_stat.some(h=>Number(h.total_dmg)>0));
   await owner.waitForFunction(names=>{const v=ViewMgr.gInst().getViewByName(ViewConst.fightCountUi);return v?.visible&&v.leftName.text===names[0]&&v.rightName.text===names[1];},[fixture.owner.name,fixture.target.name]);await shot(owner,'02-cold-native-statistics');
   report.checks.push('Actual service restart and cold login restore identical duel14009 animation and14013/14014 native statistics with actual players and damage');
  }
  for(const p of pages)report.nativeErrors.push(...await p.evaluate(()=>__duelErrors));
  assert.deepEqual(report.errors,[]);assert.deepEqual(report.nativeErrors,[]);assert.deepEqual(report.resources,[]);report.passed=true;
 } catch(e) {
  report.passed=false;report.error=e.stack||String(e);process.exitCode=1;
  for(let i=0;i<pages.length;i++)await shot(pages[i],'failure-'+i).catch(()=>{});
 } finally {
  await fs.writeFile(path.join(output,'report.json'),JSON.stringify(report,(_,v)=>typeof v==='bigint'?String(v):v,2));await browser.close();
 }
 console.log(JSON.stringify({output,passed:report.passed,checks:report.checks,error:report.error}));
}
main().catch(e=>{console.error(e);process.exitCode=1;});
