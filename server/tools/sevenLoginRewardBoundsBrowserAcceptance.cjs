// Native classic seven-day entry, actual claim buttons, exact rewards and cold login.
const assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path');
const {chromium,settings}=require('./browserRuntime.cjs');
async function main(){
 const rt=settings();assert.equal(rt.origin,'http://127.0.0.1:20450');assert.equal(process.env.WS_PORT,'20451');assert.ok(rt.dbFile.split(path.sep).includes('seven-login-reward-bounds'));
 const {Db}=await import('../src/db/db.ts'),{Repo}=await import('../src/db/repo.ts'),{Player}=await import('../src/game/player.ts');
 const {GameData}=await import('../src/data/configLoader.ts'),{createHero}=await import('../src/game/modules/hero.ts');
 const {countItem}=await import('../src/game/services/item.ts'),{getByLabel}=await import('../src/game/services/wallet.ts'),{resourceLabelOfItem}=await import('../src/game/services/attrs.ts');
 const {decode,ByteReader}=await import('../src/net/codec.ts');const recv=JSON.parse(await fs.readFile(path.join(__dirname,'../data/protocol/recv.json'))),data=new GameData(path.join(__dirname,'../data/config'));
 const stamp=Date.now(),output=path.join(rt.outputRoot,'seven-login-reward-bounds-browser-'+stamp);await fs.mkdir(output,{recursive:true});
 const dbCall=fn=>{const db=new Db(rt.dbFile);try{return fn(new Repo(db),db)}finally{db.close()}};
 const cold=process.argv.includes('--cold'),fixtureFile=path.join(rt.outputRoot,'seven-state-fixture.json');
 const roles=cold?JSON.parse(await fs.readFile(fixtureFile,'utf8')).roles:dbCall((repo,db)=>[0,1,2].map(i=>{const account='seven_login_'+stamp+'_'+i,a=repo.findOrCreateAccount({account,zoneId:1}),p=new Player(repo,repo.createRole({accountId:a.id,zoneId:1,name:'七日'+String(stamp).slice(-4)+i,lev:1,career:0,sex:1,realm:1,gold:0}));
  p.set('wallet',{res:i===0?{'-3':0xffffffff}:{},metadata:{keep:'seven-bounds'}});p.set('hero',{heroes:[createHero(105010,1,1,1)],next_id:2,max_num:100,buy_count:0});p.set('formation',{pos:{1:1}});if(i===2)p.set('sevenLogin',{claimed:[],metadata:{keep:'probe'}});assert.ok(p.flush(true));if(i)db.run('UPDATE role SET created_at=? WHERE rid=?',Math.floor(Date.now()/1000)-7*86400,p.rid);return{account,rid:p.rid};}));
 const state=i=>dbCall(repo=>{const p=new Player(repo,repo.getRole(roles[i].rid));return{save:p.read('sevenLogin'),bag:p.read('bag'),wallet:p.read('wallet')}});
 const balances=i=>dbCall(repo=>{const p=new Player(repo,repo.getRole(roles[i].rid)),out={};for(const r of data.records('seven_day_login_data','1'))for(const d of Object.values(r.award)){const label=resourceLabelOfItem(d.base_id);out[label?'asset:'+label:'bag:'+d.base_id]=label?getByLabel(p,label):countItem(p,d.base_id)}return out});
 const report={origin:rt.origin,roles,seededRegistrationAge:true,checks:[],errors:[],nativeErrors:[],failedRequests:[],packets:[]};const browser=await chromium.launch({headless:true});let page;
 const wait=async(start,cmd)=>{for(let n=0;n<400;n++){const p=report.packets.slice(start).find(p=>p.cmd===cmd);if(p)return p.data;await page.waitForTimeout(50)}throw Error('Missing '+cmd)};
 const ask=async(cmd,payload)=>{const start=report.packets.length;await page.evaluate(({cmd,payload})=>NetMgr.gInst().sendMsg(cmd,payload),{cmd,payload});return wait(start,cmd)};
 const tidy=()=>page.evaluate(()=>ViewMgr.gInst().closeExceptPointView({[ViewConst.mainUpUi]:true,[ViewConst.sevenLoginUi]:true}));
 async function login(i){if(page){report.nativeErrors.push(...await page.evaluate(()=>globalThis.__sevenErrors??[]));await page.close()}
  page=await browser.newPage({viewport:{width:900,height:1000}});page.setDefaultTimeout(120000);page.on('pageerror',e=>report.errors.push(e.stack||e.message));page.on('requestfailed',r=>report.failedRequests.push({url:r.url(),error:r.failure()?.errorText}));page.on('response',r=>{if(r.status()>=400)report.failedRequests.push({url:r.url(),status:r.status()})});
  page.on('websocket',ws=>{assert.equal(new URL(ws.url()).port,process.env.WS_PORT||'19181');ws.on('framereceived',f=>{if(typeof f.payload==='string')return;const b=Buffer.from(f.payload),cmd=b.readUInt16LE(4);if([30801,30802,17000,12011,17021,10110].includes(cmd))report.packets.push({cmd,data:decode(recv[cmd],new ByteReader(b.subarray(6)))})})});
  await page.goto(rt.origin+'/index.html');await page.waitForFunction(()=>globalThis.LoginCtrl?.gLoginCtrl?.m_sltPoy);await page.evaluate(a=>LoginCtrl.gInst().startLogin(a),roles[i].account);await page.waitForFunction(()=>!!LoginCtrl.gInst().m_curSelectServerData);await page.evaluate(()=>LoginCtrl.gInst().connectServer());await page.waitForFunction(()=>!!RoleCtrl.gInst().getRoleInfo()&&HangupCtrl.gInst().m_curStageId>0);
  await page.evaluate(()=>{globalThis.__sevenErrors=[];globalThis.__sevenDeleted=[];const n=NetMgr.gInst(),send=n.dispatchEvent;n.dispatchEvent=function(e){try{return send.apply(this,arguments)}catch(error){__sevenErrors.push(error.stack||String(error));throw error}};const c=CityCtrl.gInst(),del=c.delAcivityBtn;c.delAcivityBtn=function(id){__sevenDeleted.push(id);return del.apply(this,arguments)};ViewMgr.gInst().closeExceptPointView({[ViewConst.mainUpUi]:true})});
 }
 const open=async()=>{await page.evaluate(()=>SevenLoginCtrl.gInst().openSevenLoginUi());await page.waitForFunction(()=>{const v=ViewMgr.gInst().getViewByName(ViewConst.sevenLoginUi);return v?.visible&&v.info?.day_list?.length===7&&v.goodsGroup?.numChildren>0});};
 async function mouse(key){const point=await page.evaluate(key=>{const v=ViewMgr.gInst().getViewByName(ViewConst.sevenLoginUi),o=v[key],b=o.getTransformedBounds(o.stage),c=document.querySelector('canvas').getBoundingClientRect();return{x:c.left+(b.x+b.width/2)*c.width/o.stage.stageWidth,y:c.top+(b.y+b.height/2)*c.height/o.stage.stageHeight};},key);await page.mouse.click(point.x,point.y);}
 const select=async day=>{await tidy();await page.waitForTimeout(450);await mouse('dayGroup'+day);await page.waitForFunction(day=>ViewMgr.gInst().getViewByName(ViewConst.sevenLoginUi).select_day===day,day)};
 const shot=async name=>{await tidy();await page.waitForTimeout(900);await page.screenshot({path:path.join(output,name+'.png')})};
 async function claim(i,day,success=1){await select(day);assert.equal(await page.evaluate(()=>ViewMgr.gInst().getViewByName(ViewConst.sevenLoginUi).getBtn.enabled),true);const before=balances(i),start=report.packets.length;
  await page.evaluate(()=>{globalThis.__sevenBeforeRows=ViewMgr.gInst().getViewByName(ViewConst.sevenLoginUi).info.day_list});await mouse('getBtn');assert.equal((await wait(start,30802)).res,success);if(!success){assert.deepEqual(balances(i),before);assert.ok(!report.packets.slice(start).some(p=>[17000,12011,17021].includes(p.cmd)));return;}
  await wait(start,30801);await page.waitForFunction(day=>{const v=ViewMgr.gInst().getViewByName(ViewConst.sevenLoginUi);return v.info.day_list!==globalThis.__sevenBeforeRows&&v.info.day_list.find(r=>r.day===day)?.status===2},day);await page.waitForFunction(()=>ViewMgr.gInst().getViewByName(ViewConst.backpackGetAwardTipsUi)?.visible);await page.waitForTimeout(450);await tidy();
  const expected={...before};for(const d of Object.values(data.record('seven_day_login_data','1',day).award)){const label=resourceLabelOfItem(d.base_id),k=label?'asset:'+label:'bag:'+d.base_id;expected[k]+=d.num}assert.deepEqual(balances(i),expected);
  assert.equal(await page.evaluate(()=>{const v=RoleCtrl.gInst().getRoleInfo().gold;return Number(v?.dataNum??v)}),expected['asset:gold']);
 }
 try{
  if(!cold){
  await login(0);assert.equal((await ask(30801,{})).day,1);assert.equal(state(0).save,undefined);await open();await select(2);assert.equal(await page.evaluate(()=>ViewMgr.gInst().getViewByName(ViewConst.sevenLoginUi).getBtn.enabled),false);assert.equal((await ask(30802,{day:2})).res,0);await select(1);await shot('01-newborn-day-one');report.checks.push('A genuine level-one newborn receives the native seven-day entry; tomorrow is disabled and rejected without a claim save');
  const full=state(0);await claim(0,1,0);assert.deepEqual(state(0),full);await shot('00-overflow-refused');await page.waitForTimeout(26000);assert.deepEqual(state(0),full);await ask(10110,{cmd:'获得资源 -3 -200'});assert.equal(balances(0)['asset:gold'],0xffffffff-200);report.checks.push('Real original day-one button refuses full gold without claim, items or early success;26-second background remains exact, spending200 permits full original reward');
  await claim(0,1);assert.equal(await page.evaluate(()=>ViewMgr.gInst().getViewByName(ViewConst.sevenLoginUi).getBtn.enabled),false,'Future day button must remain disabled after the authoritative refresh');await select(1);await shot('02-day-one-claimed');const keep=state(0);assert.equal((await ask(30802,{day:1})).res,0);assert.deepEqual(state(0),keep);report.checks.push('The actual claim button grants exact original day-one wallet/bag rewards once and refreshes displayed gold and claimed state');
  await login(0);await open();await select(1);assert.equal(await page.evaluate(()=>ViewMgr.gInst().getViewByName(ViewConst.sevenLoginUi).getBtn.enabled),false);assert.deepEqual(state(0),keep);await shot('03-newborn-cold');report.checks.push('Cold login restores the real claimed day-one UI and exact durable inventory with no duplicate award');
  await login(1);assert.equal((await ask(30801,{})).day,8);await open();for(const day of [7,6,5,4,3,2,1])await claim(1,day);await shot('04-all-seven-claimed');assert.deepEqual(state(1).save.claimed,[1,2,3,4,5,6,7]);
  assert.ok(await page.evaluate(()=>__sevenDeleted.includes(NCityConst.EActivityId.sevenDays)));const complete=state(1);report.checks.push('An explicitly aged isolated role claims all seven original gifts through real buttons in reverse order; exact rewards persist and the native controller removes the completed entrance');
  await login(1);assert.deepEqual(state(1),complete);const panel=await ask(30801,{});assert.equal(panel.day,8);assert.equal(panel.day_list.length,7);await page.waitForFunction(()=>__sevenDeleted.includes(NCityConst.EActivityId.sevenDays));assert.equal((await ask(30802,{day:7})).res,0);assert.deepEqual(state(1),complete);report.checks.push('Cold login retains every claimed day, hides the expired completed entry and refuses another final-day reward');
  }else{
   const expected=JSON.parse(await fs.readFile(fixtureFile,'utf8')).states;
   await login(0);assert.deepEqual(state(0),expected[0]);await open();await select(1);assert.equal(await page.evaluate(()=>ViewMgr.gInst().getViewByName(ViewConst.sevenLoginUi).getBtn.enabled),false);await shot('06-real-restart-day-one');
   await login(1);assert.deepEqual(state(1),expected[1]);assert.equal((await ask(30801,{})).day_list.length,7);await page.waitForFunction(()=>__sevenDeleted.includes(NCityConst.EActivityId.sevenDays));assert.equal((await ask(30802,{day:7})).res,0);assert.deepEqual(state(1),expected[1]);
   report.checks.push('Actual server shutdown and same-DB restart restore day-one and all-seven rewards, original claimed UI and completed entry deletion');
  }
  await login(2);await page.waitForTimeout(3000);
  if(cold)assert.deepEqual(state(2),JSON.parse(await fs.readFile(fixtureFile,'utf8')).states[2]);
  const records=()=>dbCall((repo,db)=>db.all('SELECT module,data,updated_at FROM role_module WHERE rid=? ORDER BY module',roles[2].rid));
  for(const key of ['sevenLogin','wallet','bag']){
   const original=records().find(r=>r.module===key);assert.ok(original);
   try{dbCall((repo,db)=>db.run('UPDATE role_module SET data=? WHERE rid=? AND module=?','{broken',roles[2].rid,key));const before=records();
    if(key==='sevenLogin')assert.equal((await ask(30801,{})).day,0);
    assert.equal((await ask(30802,{day:cold?2:1})).res,0);assert.deepEqual(records(),before);
   }finally{dbCall((repo,db)=>db.run('UPDATE role_module SET data=?,updated_at=? WHERE rid=? AND module=?',original.data,original.updated_at,roles[2].rid,key));}
  }
  await ask(30801,{});
  if(!cold){await open();await claim(2,1);assert.deepEqual(state(2).save.metadata,{keep:'probe'});await shot('07-retry-preserves-metadata');await fs.writeFile(fixtureFile,JSON.stringify({roles,states:roles.map((_,i)=>state(i))}));}
  report.checks.push('Online broken claim ledger/wallet/bag all reject an otherwise unlocked gift without SQL changes; restoring only the injected rows preserves metadata and supports a legitimate native retry');
  report.nativeErrors.push(...await page.evaluate(()=>__sevenErrors));assert.deepEqual(report.errors,[]);assert.deepEqual(report.nativeErrors,[]);assert.deepEqual(report.failedRequests,[]);report.passed=true;
 }catch(error){report.passed=false;report.error=error.stack||String(error);report.debug=await page?.evaluate(()=>({ctrl:SevenLoginCtrl.gInst().info,views:Object.keys(ViewConst).filter(k=>typeof ViewConst[k]==='string'&&ViewMgr.gInst().getViewByName(ViewConst[k])?.visible)})).catch(()=>null);await page?.screenshot({path:path.join(output,'failure.png')}).catch(()=>{});process.exitCode=1}
 finally{await fs.writeFile(path.join(output,'report.json'),JSON.stringify(report,(_,v)=>typeof v==='bigint'?String(v):v,2));await browser.close()}
 console.log(JSON.stringify({output,passed:report.passed,checks:report.checks,error:report.error}));
}
main().catch(error=>{console.error(error);process.exitCode=1});
