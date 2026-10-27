const assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path');
const {chromium,settings}=require('./browserRuntime.cjs');
async function main(){
 const rt=settings(),cold=process.argv.includes('--cold'),signature=process.argv.includes('--signature'),stamp=Date.now();
 assert.ok(rt.dbFile.replaceAll('\\','/').includes(signature?'/runtime-verification/friend-signature/':'/runtime-verification/friend-profile/'));
 assert.equal(new URL(rt.origin).hostname,'127.0.0.1');
 assert.equal(new URL(rt.origin).port,signature?'19500':'19490');assert.equal(process.env.WS_PORT,signature?'19501':'19491');
 const {Db}=await import('../src/db/db.ts'),{Repo}=await import('../src/db/repo.ts'),{Player}=await import('../src/game/player.ts');
 const {createHero}=await import('../src/game/modules/hero.ts'),{getRoleSave,computeFightCapacity}=await import('../src/game/modules/role.ts');
 const {previewPlayer}=await import('../src/game/services/previewPlayer.ts'),{GameData}=await import('../src/data/configLoader.ts');
 const {decode,ByteReader}=await import('../src/net/codec.ts');
 const recv=JSON.parse(await fs.readFile(path.join(__dirname,'../data/protocol/recv.json'))),send=JSON.parse(await fs.readFile(path.join(__dirname,'../data/protocol/send.json')));
 const output=path.join(rt.outputRoot,'friend-profile-browser-'+stamp),fixtureFile=path.join(rt.outputRoot,'fixture.json');
 await fs.mkdir(output,{recursive:true});
 const dbCall=fn=>{const db=new Db(rt.dbFile);try{return fn(new Repo(db),db);}finally{db.close();}};
 let fixture;
 if(cold)fixture=JSON.parse(await fs.readFile(fixtureFile));
 else fixture=dbCall(repo=>{
  const roles=['查询','好友'].map((label,i)=>{
   const account='friend_profile_'+stamp+'_'+i,a=repo.findOrCreateAccount({account,zoneId:1});
   const p=new Player(repo,repo.createRole({accountId:a.id,zoneId:1,name:label+String(stamp).slice(-5),lev:200,career:1,sex:1,realm:1,gold:0}));
   p.set('hero',{heroes:[createHero(105010,10,40,6)],next_id:11,max_num:100,buy_count:0});p.set('formation',{pos:{1:10}});
   p.set('look',{cur:{title:0,frame:10000000,head:i?100002:100001,figure:0,bubble:20000001},owned:{title:[],frame:[10000000],head:[100001,100002],figure:[],bubble:[20000001]},expire:{title:{},frame:{},head:{},figure:{},bubble:{}}});
   getRoleSave(p).city=i?'杭州':'苏州';p.markDirty('role');p.flush(true);
   return{account,rid:p.rid,name:p.name,fc:computeFightCapacity(previewPlayer(p),new GameData('data/config'))};
  });
  const node=(other)=>({friends:[other],blocked:[],requests:[],given:[],accepted:[],inbox:[],signature:'原生资料验收',givenTotal:0});
  const day=new Date(Date.now()+8*3600000).toISOString().slice(0,10);
  repo.setGlobal('friend:1',JSON.stringify({day,users:{[roles[0].rid]:node(roles[1].rid),[roles[1].rid]:node(roles[0].rid)}}));
  return{owner:roles[0],target:roles[1]};
 });
 await fs.writeFile(fixtureFile,JSON.stringify(fixture));
 const report={origin:rt.origin,cold,signature,fixture,checks:[],packets:[],sent:[],errors:[],resources:[],nativeErrors:[]};
 const browser=await chromium.launch({headless:true}),pages=[];
 async function login(role,key){
  const page=await browser.newPage({viewport:{width:900,height:1000}});pages.push(page);
  page.on('pageerror',e=>report.errors.push(e.stack||e.message));
  page.on('requestfailed',r=>report.resources.push({url:r.url(),error:r.failure()?.errorText}));
  page.on('response',r=>{if(r.status()>=400)report.resources.push({url:r.url(),status:r.status()});});
  page.on('websocket',ws=>{assert.equal(new URL(ws.url()).port,signature?'19501':'19491');ws.on('framereceived',f=>{
   if(typeof f.payload==='string')return;const b=Buffer.from(f.payload),cmd=b.readUInt16LE(4);
   if([11800,11801,11802,11803,11808,11810,11811,12064].includes(cmd)&&recv[cmd])report.packets.push({key,cmd,data:decode(recv[cmd],new ByteReader(b.subarray(6)))});
  });ws.on('framesent',f=>{if(typeof f.payload==='string')return;const b=Buffer.from(f.payload),cmd=b.readUInt16LE(4);if([11802,11803].includes(cmd)&&send[cmd])report.sent.push({key,cmd,data:decode(send[cmd],new ByteReader(b.subarray(6)))});});});
  await page.goto(rt.origin+'/index.html');await page.waitForFunction(()=>globalThis.LoginCtrl?.gLoginCtrl?.m_sltPoy);
  await page.evaluate(a=>LoginCtrl.gInst().startLogin(a),role.account);await page.waitForFunction(()=>!!LoginCtrl.gInst().m_curSelectServerData);
  await page.evaluate(()=>LoginCtrl.gInst().connectServer());await page.waitForFunction(()=>!!RoleCtrl.gInst().getRoleInfo()&&HangupCtrl.gInst().m_curStageId>0);
  await page.evaluate(()=>{globalThis.__profileErrors=[];const n=NetMgr.gInst(),dispatch=n.dispatchEvent;n.dispatchEvent=function(){try{return dispatch.apply(this,arguments);}catch(e){__profileErrors.push(e.stack||String(e));throw e;}};});
  return page;
 }
 async function wait(start,cmd,key='owner'){
  for(let i=0;i<300;i++){const p=report.packets.slice(start).find(p=>p.cmd===cmd&&p.key===key);if(p)return p.data;await new Promise(r=>setTimeout(r,40));}throw Error('Missing '+cmd+' '+key);
 }
 async function ask(page,cmd,data={},key='owner'){const start=report.packets.length;await page.evaluate(({cmd,data})=>NetMgr.gInst().sendMsg(cmd,data),{cmd,data});return wait(start,cmd,key);}
 async function open(page){
  await page.evaluate(()=>{ViewMgr.gInst().closeExceptPointView({[ViewConst.mainUpUi]:true});FriendCtrl.gInst().openFriendFunc();});
  await page.waitForFunction(()=>{const root=ViewMgr.gInst().getViewByName(ViewConst.friendSystemUi);function walk(o){if(o instanceof FriendUi)return o;for(let i=0;i<(o?.numChildren||0);i++){const v=walk(o.getChildAt(i));if(v)return v;}}const v=walk(root);if(v)globalThis.__profileFriendUi=v;return !!v?.cp1?.getElementAt(0)?.headSolt;});
  await page.waitForTimeout(700);
 }
 const shot=(page,name)=>page.screenshot({path:path.join(output,name+'.png')});
 const snapshot=()=>dbCall((repo,db)=>({graph:repo.getGlobal('friend:1'),target:db.all('SELECT * FROM role_module WHERE rid=? ORDER BY module',fixture.target.rid)}));
 function checkProfile(r,online){assert.equal(Number(r.id),fixture.target.rid);assert.equal(r.name,fixture.target.name);assert.equal(r.fc,fixture.target.fc);assert.equal(r.online,online);assert.equal(r.city,'杭州');assert.equal(r.face,100002);assert.equal(r.looks.find(l=>l.key===1).val,100002);}
 try{
  const owner=await login(fixture.owner,'owner'),before=snapshot();
  const list=await ask(owner,11801);assert.equal(list.list.length,1);checkProfile(list.list[0],0);
  for(const cmd of [11800,11802,11808,11810,11811])await ask(owner,cmd,cmd===11808?{name:fixture.target.name}:{type:0});
  assert.deepEqual(snapshot(),before);
  await open(owner);await shot(owner,'01-offline-real-friend');
  const rendered=await owner.evaluate(()=>{const r=__profileFriendUi.cp1.getElementAt(0);return{name:r.cp9.text,power:r.cp6.text,head:r.data.looks.find(l=>l.key===1).val};});
  assert.equal(rendered.name,fixture.target.name);assert.equal(rendered.power,'战力：'+fixture.target.fc);assert.equal(rendered.head,100002);
  report.checks.push('Six original friend query protocols preserve offline target SQL and durable graph; real list renders saved avatar and combat power');
  let start=report.packets.length;
  const point=await owner.evaluate(()=>{const o=__profileFriendUi.cp1.getElementAt(0).cp0,b=o.getTransformedBounds(o.stage),c=document.querySelector('canvas').getBoundingClientRect();return{x:c.left+(b.x+b.width/2)*c.width/o.stage.stageWidth,y:c.top+(b.y+b.height/2)*c.height/o.stage.stageHeight};});
  await owner.mouse.click(point.x,point.y);const detail=await wait(start,12064);assert.equal(Number(detail.rid),fixture.target.rid);assert.equal(detail.fc,fixture.target.fc);
  await owner.waitForFunction(rid=>ViewMgr.gInst().getViewByName(ViewConst.roleInfoUi)?.roleData?.id?.dataNum===rid,fixture.target.rid);await shot(owner,'02-mouse-avatar-exact-profile');
  assert.deepEqual(snapshot(),before);report.checks.push('Actual friend portrait mouse click queries exact12064 and opens matching original player profile without writing inspected target');
  if(!cold){
   const target=await login(fixture.target,'target');await open(owner);const online=await ask(owner,11801);checkProfile(online.list[0],1);
   await shot(owner,'03-online-real-friend');report.checks.push('Second original client login switches real friend to online while retaining same saved avatar city and team combat power');
   if(signature){
    const update=async text=>{const start=report.packets.length,wire=report.sent.length;await owner.evaluate(text=>FriendCtrl.gInst().send11803Msg(text),text);const reply=await wait(start,11803);assert.equal(report.sent.slice(wire).filter(p=>p.cmd===11803).length,1);assert.equal(report.sent.slice(wire).some(p=>p.cmd===11802),false);return reply;};
    const graph=()=>dbCall(repo=>JSON.parse(repo.getGlobal('friend:1')));
    const text='并肩三国，好友同行'+String(stamp).slice(-4);assert.equal((await update('  '+text+'  ')).result,1);
    assert.equal((await ask(owner,11800)).signature,text);assert.equal((await ask(target,11801,{},'target')).list.find(r=>Number(r.id)===fixture.owner.rid).signature,text);
    const saved=graph();assert.equal(saved.users[fixture.owner.rid].signature,text);
    assert.equal((await update('签'.repeat(81))).result,0);assert.deepEqual(graph(),saved);
    assert.equal((await update('   ')).result,1);assert.equal((await ask(owner,11800)).signature,'');
    assert.equal((await update(text)).result,1);fixture.signature=text;await fs.writeFile(fixtureFile,JSON.stringify(fixture));
    report.checks.push('Real native send11803Msg sends exact11803 once, trims and durably saves signature, peer11801 sees it, overlong text rejects atomically and blank clears');
   }
  }else {report.checks.push('Actual service restart and cold original login retain reciprocal friendship and matching durable profile');
   if(signature){assert.ok(fixture.signature);assert.equal((await ask(owner,11800)).signature,fixture.signature);const target=await login(fixture.target,'target');assert.equal((await ask(target,11801,{},'target')).list.find(r=>Number(r.id)===fixture.owner.rid).signature,fixture.signature);report.checks.push('Actual restart cold original clients restore exact saved signature through11800 and reciprocal11801');}
  }
  for(const page of pages)report.nativeErrors.push(...await page.evaluate(()=>__profileErrors));
  assert.deepEqual(report.errors,[]);assert.deepEqual(report.resources,[]);assert.deepEqual(report.nativeErrors,[]);report.passed=true;
 }catch(e){report.passed=false;report.error=e.stack||String(e);process.exitCode=1;for(let i=0;i<pages.length;i++)await shot(pages[i],'failure-'+i).catch(()=>{});}
 finally{await fs.writeFile(path.join(output,'report.json'),JSON.stringify(report,(_,v)=>typeof v==='bigint'?String(v):v,2));await browser.close();}
 console.log(JSON.stringify({output,passed:report.passed,checks:report.checks,error:report.error}));
}
main().catch(e=>{console.error(e);process.exitCode=1;});
