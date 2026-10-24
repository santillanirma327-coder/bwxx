const assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path');
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright-core');
async function main(){
 const {Db}=await import('../src/db/db.ts'),{Repo}=await import('../src/db/repo.ts'),{Player}=await import('../src/game/player.ts');
 const {GameData}=await import('../src/data/configLoader.ts'),{addByLabel,getByLabel}=await import('../src/game/services/wallet.ts');
 const {decode,ByteReader}=await import('../src/net/codec.ts');
 const stamp=Date.now(),root=path.resolve(__dirname,'../data/runtime-verification'),output=path.join(root,'tax-browser-'+stamp);
 await fs.mkdir(output,{recursive:true});
 const report={isolatedFixture:true,checks:[],errors:[],failedRequests:[]},json=v=>JSON.stringify(v,(_,v)=>typeof v==='bigint'?String(v):v,2);
 const withRepo=fn=>{const db=new Db(path.join(root,'game.db'));try{return fn(new Repo(db));}finally{db.close();}};
 const data=new GameData(path.resolve(__dirname,'../data/config'));
 const roles=withRepo(repo=>[0,13].map(vip=>{
  const account='tax_native_'+stamp+'_'+vip,a=repo.findOrCreateAccount({account,zoneId:1});
  const p=new Player(repo,repo.createRole({accountId:a.id,zoneId:1,name:'征税'+String(stamp).slice(-5)+vip,lev:200,career:0,sex:1,realm:0,gold:0}));
  p.updateRole({vip_lev:vip});addByLabel(p,'gold',1000);assert.equal(p.flush(true),true);return{account,rid:p.rid,vip};
 }));report.roles=roles;
 const state=role=>withRepo(repo=>{const p=new Player(repo,repo.getRole(role.rid));return{gold:getByLabel(p,'gold'),coin:getByLabel(p,'coin'),tax:repo.loadModule(p.rid,'tax',{})};});
 const base=type=>Number(data.records('tax_data','2').find(r=>r.type===type&&r.level_lower===200).award[0].num);
 const recv=JSON.parse(await fs.readFile(path.join(__dirname,'../data/protocol/recv.json'))),packets=[];
 const browser=await chromium.launch({channel:'msedge',headless:true,args:['--disable-background-timer-throttling','--disable-renderer-backgrounding']});
 const page=await browser.newPage({viewport:{width:900,height:1000}});
 page.on('pageerror',e=>report.errors.push(e.stack||e.message));page.on('requestfailed',r=>report.failedRequests.push(r.url()));
 page.on('response',r=>{if(r.status()>=400)report.failedRequests.push(r.url());});
 page.on('websocket',ws=>ws.on('framereceived',f=>{if(typeof f.payload==='string')return;const b=Buffer.from(f.payload),cmd=b.readUInt16LE(4);if(recv[cmd])packets.push({cmd,data:decode(recv[cmd],new ByteReader(b.subarray(6)))});}));
 const wait=async(start,cmd)=>{const end=Date.now()+25000;while(Date.now()<end){const p=packets.slice(start).find(p=>p.cmd===cmd);if(p)return p.data;await page.waitForTimeout(50);}throw Error('Missing native response '+cmd);};
 const native=async(cmd,fn,args)=>{const start=packets.length;await page.evaluate(fn,args);return wait(start,cmd);};
 const ask=(cmd,data={})=>native(cmd,({cmd,data})=>NetMgr.gInst().sendMsg(cmd,data),{cmd,data});
 const clean=async(keep={})=>{await page.waitForTimeout(650);await page.evaluate(keep=>ViewMgr.gInst().closeExceptPointView({[ViewConst.mainUpUi]:true,...keep}),keep);};
 const login=async(role=roles[0])=>{
  await page.goto('http://127.0.0.1:19000/index.html');await page.waitForFunction(()=>globalThis.LoginCtrl?.gLoginCtrl?.m_sltPoy);
  await page.evaluate(account=>LoginCtrl.gInst().startLogin(account),role.account);await page.waitForFunction(()=>!!LoginCtrl.gInst().m_curSelectServerData);
  await page.evaluate(()=>LoginCtrl.gInst().connectServer());await page.waitForFunction(()=>!!RoleCtrl.gInst().getRoleInfo()&&HangupCtrl.gInst().m_curStageId>0);await clean();
 };
 const open=async()=>{
  await clean();await page.evaluate(()=>TaxLyCtrl.gInst().openTaxLyUi());
  await page.waitForFunction(()=>ViewMgr.gInst().getViewByName(ViewConst.taxesLevyUi)?.data?.taxList?.length===3);
  await clean({taxesLevyUi:true});
 };
 const query=()=>native(30701,()=>TaxLyCtrl.gInst().send30701());
 const click=type=>native(30702,type=>ViewMgr.gInst().getViewByName(ViewConst.taxesLevyUi)['cpB'+type].dispatchEventWith(egret.TouchEvent.TOUCH_TAP,true),type);
 const model=()=>page.evaluate(()=>({coin:RoleCtrl.gInst().getRoleInfo().coin,gold:RoleCtrl.gInst().getRoleInfo().gold,
  left:TaxLyCtrl.gInst().tDat.taxList.map(t=>t.times),labels:[1,2,3].map(i=>ViewMgr.gInst().getViewByName(ViewConst.taxesLevyUi)['cpN'+i].text),
  timer:ViewMgr.gInst().getViewByName(ViewConst.taxesLevyUi).cp2.text}));
 const wallet=async role=>{
  const s=state(role);await page.waitForFunction(s=>{const r=RoleCtrl.gInst().getRoleInfo();return Number(r.coin)===s.coin&&Number(r.gold)===s.gold;},s);return s;
 };
 let clockChanged=false;
 try{
  await login();clockChanged=true;await ask(10110,{cmd:'设服务器时间 2026-10-23 08:59:45'});await login();await open();
  assert.deepEqual((await query()).tax_list.map(t=>t.left_times),[1,1,1]);
  const before=state(roles[0]);
  for(const type of [1,2,3]){const r=await click(type);assert.equal(r.res,1);assert.equal(r.left_times,0);await clean({taxesLevyUi:true});}
  const after=await wallet(roles[0]);assert.equal(after.gold,before.gold-70);assert.equal(after.coin-before.coin,base(1)+base(2)+base(3));
  assert.deepEqual((await model()).left,[0,0,0]);
  assert.equal((await native(30702,()=>TaxLyCtrl.gInst().send30702(1))).res,0);assert.equal(state(roles[0]).coin,after.coin);
  await clean({taxesLevyUi:true});await page.screenshot({path:path.join(output,'01-three-real-claims.png')});
  await login();await open();assert.deepEqual((await query()).tax_list.map(t=>t.left_times),[0,0,0]);await wallet(roles[0]);
  report.checks.push('Native free/20/50 gold buttons grant exact configured coin, cost exactly 70 gold, update wallet/remaining counts, reject duplicate and survive relogin');
  // Re-login just before each boundary aligns the untouched native client clock to server time.
  for(const [beforeTime,boundary] of [
   ['2026-10-23 08:59:57','2026-10-23 09:00:00'],
   ['2026-10-23 18:59:57','2026-10-23 19:00:00'],
   ['2026-10-23 23:59:57','2026-10-24 00:00:00']
  ]){
   await ask(10110,{cmd:'设服务器时间 '+beforeTime});await login();
   const start=packets.length;await open();
   await page.waitForFunction(()=>TaxLyCtrl.gInst().tDat?.taxList[0]?.times===1);
   assert.ok(packets.slice(start).some(p=>p.cmd===30701&&p.data.tax_list[0].left_times===1),'Native timer did not observe refresh '+boundary);
   const old=state(roles[0]);assert.equal((await click(1)).res,1);const next=await wallet(roles[0]);assert.equal(next.coin-old.coin,base(1));assert.equal(next.gold,old.gold);
   report.checks.push('Native countdown refresh and free claim '+boundary);
  }
  const durable=state(roles[0]);await ask(10110,{cmd:'设服务器时间 2026-10-23 08:00:00'});await login();await open();
  assert.equal((await query()).tax_list[0].left_times,0);assert.equal((await native(30702,()=>TaxLyCtrl.gInst().send30702(1))).res,0);
  assert.deepEqual(state(roles[0]),durable);report.checks.push('Backwards server clock cannot reissue an already consumed refresh slot');
  await login(roles[1]);await open();const vb=state(roles[1]);assert.equal((await click(1)).res,1);const va=await wallet(roles[1]);
  assert.equal(va.coin-vb.coin,Math.floor(base(1)*3.2));assert.equal(va.gold,vb.gold);
  await clean({taxesLevyUi:true});await page.screenshot({path:path.join(output,'02-vip13-native-panel.png')});
  await login(roles[1]);await open();assert.equal((await query()).tax_list[0].left_times,0);assert.deepEqual(state(roles[1]),va);
  report.checks.push('Isolated VIP13 native free claim grants base x3.2 (highest tier, no stacking), wallet and quota persist after relogin');
  report.model=await model();assert.deepEqual(report.errors,[]);assert.deepEqual(report.failedRequests,[]);report.passed=true;
 }catch(e){report.passed=false;report.failure=e.stack||String(e);process.exitCode=1;await page.screenshot({path:path.join(output,'failure.png')}).catch(()=>{});}
 finally{
  if(clockChanged)try{await ask(10110,{cmd:'恢复服务器时间'});report.clockRestored=true;}catch(e){report.passed=false;report.clockFailure=String(e);process.exitCode=1;}
  await fs.writeFile(path.join(output,'report.json'),json(report));await fs.writeFile(path.join(output,'packets.json'),json(packets));
  await browser.close();console.log(json({output,...report}));
 }
}
main().catch(e=>{console.error(e);process.exitCode=1;});
