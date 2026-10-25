// Reuse a completed isolated war fixture to exercise response-before-skin award reloads.
const assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path');
const {chromium,settings}=require('./browserRuntime.cjs');
async function main(){
 const rt=settings(),input=path.resolve(process.env.GUILD_WAR_FIXTURE_REPORT||'');assert.ok(rt.dbFile.replaceAll('\\','/').includes('/runtime-verification/guild-war/'));assert.ok(input.replaceAll('\\','/').includes('/runtime-verification/guild-war/'));
 const fixture=JSON.parse(await fs.readFile(input));assert.equal(fixture.passed,true);assert.equal(fixture.origin,rt.origin);
 const {Db}=await import('../src/db/db.ts'),{Repo}=await import('../src/db/repo.ts'),{Player}=await import('../src/game/player.ts'),{decode,ByteReader}=await import('../src/net/codec.ts');
 const recv=JSON.parse(await fs.readFile(path.join(__dirname,'../data/protocol/recv.json'))),output=path.join(rt.outputRoot,'guild-war-award-reload-'+Date.now());await fs.mkdir(output,{recursive:true});
 const dbCall=fn=>{const db=new Db(rt.dbFile);try{return fn(new Repo(db))}finally{db.close()}},state=()=>dbCall(repo=>{const p=new Player(repo,repo.getRole(fixture.rid));return{war:p.read('guildWar'),global:repo.getGlobal('guildWar'),bag:p.read('bag'),wallet:p.read('wallet')}});
 const report={origin:rt.origin,input,rid:fixture.rid,checks:[],errors:[],nativeErrors:[],failedRequests:[],packets:[]};const browser=await chromium.launch({headless:true});let page,changed=false;
 const wait=async(start,cmd)=>{for(let n=0;n<400;n++){const r=report.packets.slice(start).find(p=>p.cmd===cmd);if(r)return r.data;await page.waitForTimeout(50)}throw Error('Missing '+cmd)};
 const ask=async(cmd,payload)=>{const start=report.packets.length;await page.evaluate(({cmd,payload})=>NetMgr.gInst().sendMsg(cmd,payload),{cmd,payload});return wait(start,cmd)};
 async function login(){
  if(page){report.nativeErrors.push(...await page.evaluate(()=>globalThis.__awardErrors??[]));await page.close()}
  page=await browser.newPage({viewport:{width:900,height:1000}});page.on('pageerror',e=>report.errors.push(e.stack||e.message));page.on('requestfailed',r=>report.failedRequests.push({url:r.url(),error:r.failure()?.errorText}));page.on('response',r=>{if(r.status()>=400)report.failedRequests.push({url:r.url(),status:r.status()})});
  page.on('websocket',ws=>{assert.equal(new URL(ws.url()).port,process.env.WS_PORT||'19151');ws.on('framereceived',f=>{if(typeof f.payload==='string')return;const b=Buffer.from(f.payload),cmd=b.readUInt16LE(4);if([10110,18131].includes(cmd))report.packets.push({cmd,data:decode(recv[cmd],new ByteReader(b.subarray(6)))})})});
  await page.goto(rt.origin+'/index.html');await page.waitForFunction(()=>globalThis.LoginCtrl?.gLoginCtrl?.m_sltPoy);await page.evaluate(a=>LoginCtrl.gInst().startLogin(a),fixture.account);await page.waitForFunction(()=>!!LoginCtrl.gInst().m_curSelectServerData);await page.evaluate(()=>LoginCtrl.gInst().connectServer());await page.waitForFunction(()=>!!RoleCtrl.gInst().getRoleInfo()&&HangupCtrl.gInst().m_curStageId>0);
  await page.evaluate(()=>{globalThis.__awardErrors=[];const n=NetMgr.gInst(),dispatch=n.dispatchEvent;n.dispatchEvent=function(e){try{return dispatch.apply(this,arguments)}catch(error){__awardErrors.push(error.stack||String(error));throw error}};ViewMgr.gInst().closeExceptPointView({[ViewConst.mainUpUi]:true})});
 }
 const award=async(name)=>{
  // The authoritative response is deliberately cached BEFORE opening its skin.
  await ask(18131,{});await page.waitForFunction(()=>GldWrCtrl.gInst().awardInfo?.boxLs?.[0]?.isDone);await page.evaluate(()=>GldWrCtrl.gInst().showAward());
  await page.waitForFunction(()=>{const v=ViewMgr.gInst().getViewByName(ViewConst.gldWrAward);return v?.visible&&v.awardCltn?.source?.[0]?.isDone&&v.lsAward?.numChildren>0&&v.lsAward.getChildAt(0).data?.isDone});
  assert.equal(await page.evaluate(()=>ViewMgr.gInst().getViewByName(ViewConst.gldWrAward).lbTitle.text),'军团战冠军宝箱');await page.waitForTimeout(900);
  await page.evaluate(()=>ViewMgr.gInst().closeExceptPointView({[ViewConst.mainUpUi]:true,[ViewConst.gldWrUi]:true,[ViewConst.gldWrAward]:true}));await page.screenshot({path:path.join(output,name+'.png')});
 };
 try{
  await login();changed=true;const set=await ask(10110,{cmd:'设服务器时间 '+(fixture.warStart+12*3600+5)});assert.match(set.msg,/已设/);await login();const keep=state();
  await page.evaluate(()=>GldWrCtrl.gInst().showMainUi());await page.waitForFunction(()=>ViewMgr.gInst().getViewByName(ViewConst.gldWrUi)?.visible);await award('01-cached-before-skin');assert.deepEqual(state(),keep);report.checks.push('A claimed authoritative response cached before skin load renders the actual champion title, collection and reward renderer');
  await page.evaluate(()=>ViewMgr.gInst().getViewByName(ViewConst.gldWrAward).closeBackFunc());await award('02-reopened');assert.deepEqual(state(),keep);report.checks.push('Closing and reopening renders the claimed box again without another grant or ledger change');
  await login();await page.evaluate(()=>GldWrCtrl.gInst().showMainUi());await page.waitForFunction(()=>ViewMgr.gInst().getViewByName(ViewConst.gldWrUi)?.visible);await award('03-cold-login');assert.deepEqual(state(),keep);report.checks.push('A fresh browser login displays the real claimed-box renderer and retains exact durable rewards and round state');
  report.nativeErrors.push(...await page.evaluate(()=>__awardErrors));assert.deepEqual(report.errors,[]);assert.deepEqual(report.nativeErrors,[]);assert.deepEqual(report.failedRequests,[]);report.passed=true;
 }catch(error){report.passed=false;report.error=error.stack||String(error);await page?.screenshot({path:path.join(output,'failure.png')}).catch(()=>{})}
 finally{if(changed)try{await ask(10110,{cmd:'恢复服务器时间'});report.clockRestored=true}catch(error){report.clockRestored=false;report.passed=false;report.clockError=String(error)}await fs.writeFile(path.join(output,'report.json'),JSON.stringify(report,(_,v)=>typeof v==='bigint'?String(v):v,2));await browser.close()}
 console.log(JSON.stringify({output,passed:report.passed,clockRestored:report.clockRestored,checks:report.checks,error:report.error}));if(!report.passed)process.exitCode=1;
}
main().catch(error=>{console.error(error);process.exitCode=1});
