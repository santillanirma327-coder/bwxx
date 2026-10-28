// Original tax UI at uint32 balance: actual overflow rejection, exact paid/free limits and real cold persistence.
const assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path');
const {chromium,settings}=require('./browserRuntime.cjs');
async function main(){
 const rt=settings(),cold=process.argv.includes('--cold'),stamp=Date.now();
 assert.equal(rt.origin,'http://127.0.0.1:29760');assert.equal(process.env.WS_PORT,'29761');
 assert.ok(rt.dbFile.split(path.sep).join('/').includes('/runtime-verification/tax-balance-boundary/'));
 const {Db}=await import('../src/db/db.ts'),{Repo}=await import('../src/db/repo.ts'),{Player}=await import('../src/game/player.ts');
 const {GameData}=await import('../src/data/configLoader.ts'),{createHero}=await import('../src/game/modules/hero.ts'),{ByteReader,decode}=await import('../src/net/codec.ts');
 const data=new GameData('data/config'),recv=JSON.parse(await fs.readFile('data/protocol/recv.json','utf8'));
 const output=path.join(rt.outputRoot,'tax-boundary-browser-'+stamp),fixtureFile=path.join(rt.outputRoot,'fixture-'+path.basename(rt.dbFile,'.db')+'.json');
 await fs.mkdir(output,{recursive:true});
 const sql=fn=>{const db=new Db(rt.dbFile);try{return fn(new Repo(db),db);}finally{db.close();}};
 const gift=data.records('welfare_data','4'),maxTime=gift.reduce((n,r)=>n+Math.max(0,Number(r.ol_time)),0);
 const taxBase=type=>Number(data.records('tax_data','2').find(r=>r.type===type&&r.level_lower===200).award[0].num);
 let fixture;
 if(cold||process.argv.includes('--resume'))fixture=JSON.parse(await fs.readFile(fixtureFile,'utf8'));
 else fixture=sql(repo=>{assert.equal(repo.allRoles(1).length,0);return [13,13,0].map((vip,i)=>{
  const account='tax_query_'+stamp+'_'+i,a=repo.findOrCreateAccount({account,zoneId:1});
  const p=new Player(repo,repo.createRole({accountId:a.id,zoneId:1,name:['溢出','精确','免费'][i]+String(stamp).slice(-4),lev:200,career:1,sex:1,realm:1,gold:0}));
  p.updateRole({vip_lev:vip});p.set('wallet',{res:{'-2':0xffffffff-(i===0?taxBase(2):i===1?Math.floor(taxBase(2)*3.2):taxBase(1)),'-3':i===2?0:100}});
  p.set('hero',{heroes:[105010,205010].map((id,n)=>createHero(id,n+1,200,1)),next_id:3,max_num:100,buy_count:0});p.set('formation',{pos:{1:1}});
  p.set('olGift',{loginTime:Math.floor(stamp/1000),onlineTime:maxTime,lastTick:Math.floor(stamp/1000),claimed:gift.map(r=>Number(r.id)),version:2});
  assert.ok(p.flush(true));return {account,rid:p.rid,vip};
 });});
 await fs.writeFile(fixtureFile,JSON.stringify(fixture));
 const report={cold,origin:rt.origin,checks:[],packets:[],sent:[],errors:[],resources:[],nativeErrors:[]},pages=[];
 const browser=await chromium.launch({headless:true,args:['--disable-background-timer-throttling','--disable-renderer-backgrounding']});
 const state=role=>sql((repo,db)=>({row:repo.getRole(role.rid),modules:db.all('SELECT * FROM role_module WHERE rid=? ORDER BY module',role.rid)}));
 const business=role=>sql(repo=>({wallet:repo.loadModule(role.rid,'wallet',null),tax:repo.loadModule(role.rid,'tax',null)}));
 const base=type=>Number(data.records('tax_data','2').find(r=>r.type===type&&r.level_lower===200).award[0].num);
 async function login(role,key){
  const page=await browser.newPage({viewport:{width:900,height:1000}});page.setDefaultTimeout(30000);pages.push(page);
  page.on('pageerror',e=>report.errors.push(e.stack||e.message));page.on('requestfailed',r=>report.resources.push(r.url()));page.on('response',r=>{if(r.status()>=400)report.resources.push(r.url());});
  page.on('websocket',ws=>{assert.equal(new URL(ws.url()).port,'29761');ws.on('framereceived',f=>{if(typeof f.payload==='string')return;const b=Buffer.from(f.payload),cmd=b.readUInt16LE(4);if([30701,30702,17021,12011,11102].includes(cmd))report.packets.push({key,cmd,data:decode(recv[cmd],new ByteReader(b.subarray(6)))});});ws.on('framesent',f=>{if(typeof f.payload==='string')return;const b=Buffer.from(f.payload),cmd=b.readUInt16LE(4);if(cmd===11102)report.sent.push({key,cmd});});});
  await page.goto(rt.origin+'/index.html');await page.waitForFunction(()=>globalThis.LoginCtrl?.gLoginCtrl?.m_sltPoy);
  await page.evaluate(a=>LoginCtrl.gInst().startLogin(a),role.account);await page.waitForFunction(()=>!!LoginCtrl.gInst().m_curSelectServerData);await page.evaluate(()=>LoginCtrl.gInst().connectServer());
  await page.waitForFunction(()=>!!RoleCtrl.gInst().getRoleInfo()&&!!TaxLyCtrl.gInst().tDat?.taxList?.length,null,{timeout:90000});
  await page.waitForTimeout(23000);await page.evaluate(()=>{globalThis.__taxErrors=[];const n=NetMgr.gInst(),dispatch=n.dispatchEvent;n.dispatchEvent=function(){try{return dispatch.apply(this,arguments);}catch(e){__taxErrors.push(e.stack||String(e));throw e;}};});return page;
 }
 async function wait(start,key,cmd){for(let i=0;i<1000;i++){const packet=report.packets.slice(start).find(p=>p.key===key&&p.cmd===cmd);if(packet)return packet.data;await new Promise(r=>setTimeout(r,30));}throw Error('Missing '+key+':'+cmd);}
 async function query(page,key){const start=report.packets.length;await page.evaluate(()=>TaxLyCtrl.gInst().send30701());return wait(start,key,30701);}
 async function open(page){await page.evaluate(()=>{ViewMgr.gInst().closeExceptPointView({[ViewConst.mainUpUi]:true});TaxLyCtrl.gInst().openTaxLyUi();});await page.waitForFunction(()=>ViewMgr.gInst().getViewByName(ViewConst.taxesLevyUi)?.data?.taxList?.length===3);await page.waitForTimeout(900);}
 async function mouse(page,type){const point=await page.evaluate(type=>{const o=ViewMgr.gInst().getViewByName(ViewConst.taxesLevyUi)['cpB'+type],b=o.getTransformedBounds(o.stage),c=document.querySelector('canvas').getBoundingClientRect();return{x:c.left+(b.x+b.width/2)*c.width/o.stage.stageWidth,y:c.top+(b.y+b.height/2)*c.height/o.stage.stageHeight};},type);await page.mouse.click(point.x,point.y);}
 async function claim(page,key,type,actualMouse=true){if(actualMouse){await page.waitForTimeout(800);await page.evaluate(()=>ViewMgr.gInst().closeExceptPointView({[ViewConst.mainUpUi]:true,[ViewConst.taxesLevyUi]:true}));await page.waitForTimeout(250);}const start=report.packets.length;if(actualMouse)await mouse(page,type);else await page.evaluate(type=>TaxLyCtrl.gInst().send30702(type),type);return wait(start,key,30702);}
 async function wallet(page,role){report.checkpoint='wallet';const s=business(role).wallet.res;await page.waitForFunction(s=>{const r=RoleCtrl.gInst().getRoleInfo();return Number(r.coin)===Number(s['-2']||0)&&Number(r.gold)===Number(s['-3']||0);},s);await page.waitForTimeout(200);for(let i=0;i<1000;i++){if(report.packets.filter(p=>p.key===keyOf(role)&&p.cmd===11102).length>=report.sent.filter(p=>p.key===keyOf(role)&&p.cmd===11102).length)return;await new Promise(r=>setTimeout(r,30));}throw Error('Pending original speed-settings save');}
 const keyOf=role=>['over','exact','free'][fixture.findIndex(r=>r.rid===role.rid)];
 async function labels(page,expected){report.checkpoint='labels '+expected;await page.waitForFunction(expected=>{const v=ViewMgr.gInst().getViewByName(ViewConst.taxesLevyUi),m=TaxLyCtrl.gInst().tDat;return expected.every((n,i)=>m.taxList[i].times===n&&v['cpN'+(i+1)].text==='剩余：'+n)&&!!v.cp2.text;},expected);}
 async function shot(page,name){await page.waitForTimeout(800);await page.evaluate(()=>ViewMgr.gInst().closeExceptPointView({[ViewConst.mainUpUi]:true,[ViewConst.taxesLevyUi]:true}));await page.waitForTimeout(250);await page.screenshot({path:path.join(output,name+'.png')});}
 async function finish(page){report.nativeErrors.push(...await page.evaluate(()=>__taxErrors));await page.close();pages.splice(pages.indexOf(page),1);}
 try{
  const over=await login(fixture[0],'over');await open(over);
  const overBefore=state(fixture[0]);assert.equal(business(fixture[0]).tax,null);
  for(const type of [1,2,3]){const start=report.packets.length,r=await claim(over,'over',type);assert.equal(r.res,0);assert.match(r.msg,/铜钱/);assert.equal(r.left_times,1);assert.ok(!report.packets.slice(start).some(p=>p.key==='over'&&[17021,12011].includes(p.cmd)));}
  assert.deepEqual((await query(over,'over')).tax_list.map(r=>r.left_times),[1,1,1]);await labels(over,[1,1,1]);assert.deepEqual(state(fixture[0]),overBefore);
  await shot(over,cold?'05-cold-overflow-rejected':'01-original-overflow-rejected');await finish(over);
  report.checks.push('Original three actual button mice reject complete VIP13 overflow before any gold cost, quota, default tax save, asset packet or SQL change; no reward is clamped to fit');
  for(const [index,key,type,left,gold] of [[1,'exact',2,[1,0,1],80],[2,'free',1,[0,1,1],0]]){
   const role=fixture[index],page=await login(role,key);await open(page);
   if(!cold){
    const gain=index===1?Math.floor(base(2)*3.2):base(1),original=business(role);assert.equal(original.tax,null);assert.equal(original.wallet.res['-2'],0xffffffff-gain);
    const start=report.packets.length;assert.equal((await claim(page,key,type)).res,1);await wallet(page,role);await labels(page,left);
    assert.equal(business(role).wallet.res['-2'],0xffffffff);assert.equal(business(role).wallet.res['-3'],gold);
    assert.deepEqual(report.packets.slice(start).find(p=>p.key===key&&p.cmd===17021).data.list,[{base_id:4,num:gain}]);
    await shot(page,index===1?'02-original-paid-exact-limit':'03-original-free-exact-limit');
   }
   const before=state(role),value=business(role);assert.equal(value.wallet.res['-2'],0xffffffff);assert.equal(value.wallet.res['-3'],gold);
   assert.deepEqual((await query(page,key)).tax_list.map(r=>r.left_times),left);await labels(page,left);await wallet(page,role);
   const start=report.packets.length,available=left.findIndex(n=>n===1)+1;assert.equal((await claim(page,key,available)).res,0);assert.equal((await claim(page,key,type,false)).res,0);
   assert.ok(!report.packets.slice(start).some(p=>p.key===key&&[17021,12011].includes(p.cmd)));assert.deepEqual(state(role),before);
   await shot(page,cold?(index===1?'06-cold-paid-max-kept':'07-cold-free-max-kept'):'04-original-max-rejections-'+key);await finish(page);
  }
  if(!cold)report.checks.push('Actual original paid20 gold VIP13 button and free VIP0 button each reach exactly4294967295 durably; native balances, configured popup amounts856320/133800 and independent remaining labels remain correct');
  report.checks.push(cold?'Actual same-DB cold restart preserves both exact uint32 balances, paid gold and independent slots; repeated queries, actual available buttons and replay rejection leave all SQL unchanged':'At full balance actual available buttons and used-slot replays reject without another reward, charge, quota or any role/module SQL change');
  assert.deepEqual(report.errors,[]);assert.deepEqual(report.nativeErrors,[]);assert.deepEqual(report.resources,[]);report.passed=true;
 }catch(e){report.passed=false;report.error=e.stack||String(e);report.debug=[];for(const page of pages)report.debug.push(await page.evaluate(()=>{const r=RoleCtrl.gInst().getRoleInfo(),v=ViewMgr.gInst().getViewByName(ViewConst.taxesLevyUi);return {coin:String(r.coin),gold:String(r.gold),labels:[1,2,3].map(i=>v?.['cpN'+i]?.text),tax:TaxLyCtrl.gInst().tDat};}).catch(()=>null));process.exitCode=1;for(let i=0;i<pages.length;i++)await shot(pages[i],'failure-'+i).catch(()=>{});}
 finally{try{await fs.writeFile(path.join(output,'report.json'),JSON.stringify(report,(_,v)=>typeof v==='bigint'?String(v):v,2));}finally{await browser.close();}}
 console.log(JSON.stringify({output,passed:report.passed,checks:report.checks,error:report.error}));
}
main().catch(e=>{console.error(e);process.exitCode=1;});
