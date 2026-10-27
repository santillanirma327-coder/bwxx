// Dedicated native mouse worship, exact uint32 currency ceiling and restart recovery.
const assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path');
const {chromium,settings}=require('./browserRuntime.cjs');
async function main(){
 const rt=settings(),cold=process.argv.includes('--cold'),stamp=Date.now();
 assert.equal(rt.origin,'http://127.0.0.1:19520');assert.equal(process.env.WS_PORT,'19521');
 assert.ok(rt.dbFile.replaceAll('\\','/').includes('/runtime-verification/rank-worship/'));
 const output=path.join(rt.outputRoot,'rank-worship-browser-'+stamp),fixturePath=path.join(rt.outputRoot,'fixture.json');await fs.mkdir(output,{recursive:true});
 const {Db}=await import('../src/db/db.ts'),{Repo}=await import('../src/db/repo.ts'),{Player}=await import('../src/game/player.ts');
 const {createHero}=await import('../src/game/modules/hero.ts'),{decode,ByteReader}=await import('../src/net/codec.ts');
 const recv=JSON.parse(await fs.readFile(path.join(__dirname,'../data/protocol/recv.json')));
 const dbCall=fn=>{const db=new Db(rt.dbFile);try{return fn(new Repo(db),db);}finally{db.close();}};
 let fixture;
 if(cold||process.argv.includes('--resume'))fixture=JSON.parse(await fs.readFile(fixturePath));
 else fixture=dbCall(repo=>Object.fromEntries(['owner','ceiling'].map((key,i)=>{
  const account='rank_worship_'+stamp+'_'+key,a=repo.findOrCreateAccount({account,zoneId:1});
  const p=new Player(repo,repo.createRole({accountId:a.id,zoneId:1,name:(i?'上限':'膜拜')+String(stamp).slice(-5),lev:200,career:1,sex:1,realm:1,gold:0}));
  const hero=createHero(105010,10,40,10);hero.stage=2;p.set('hero',{heroes:[hero],next_id:11,max_num:100,buy_count:0});p.set('formation',{pos:{1:10}});
  p.set('wallet',{res:{'-46':i?0xffffffff-50:0}});assert.equal(p.flush(true),true);return[key,{rid:p.rid,account}];
 })));
 await fs.writeFile(fixturePath,JSON.stringify(fixture));
 const report={cold,origin:rt.origin,checks:[],packets:[],errors:[],nativeErrors:[],resources:[]};
 const browser=await chromium.launch({headless:true,args:['--disable-background-timer-throttling','--disable-renderer-backgrounding']}),pages=[];
 const saved=role=>dbCall(repo=>({wallet:repo.loadModule(role.rid,'wallet',{}),worship:repo.loadModule(role.rid,'rankWorship',null)}));
 async function login(role,key){
  const page=await browser.newPage({viewport:{width:900,height:1000}});pages.push(page);
  page.on('pageerror',e=>report.errors.push(e.stack||e.message));page.on('requestfailed',r=>report.resources.push(r.url()));page.on('response',r=>{if(r.status()>=400)report.resources.push(r.url());});
  page.on('websocket',ws=>{assert.equal(new URL(ws.url()).port,'19521');ws.on('framereceived',f=>{if(typeof f.payload==='string')return;const b=Buffer.from(f.payload),cmd=b.readUInt16LE(4);if([12011,15001,15006,17021].includes(cmd))report.packets.push({key,cmd,data:decode(recv[cmd],new ByteReader(b.subarray(6)))});});});
  await page.goto(rt.origin+'/index.html');await page.waitForFunction(()=>globalThis.LoginCtrl?.gLoginCtrl?.m_sltPoy);await page.evaluate(a=>LoginCtrl.gInst().startLogin(a),role.account);await page.waitForFunction(()=>!!LoginCtrl.gInst().m_curSelectServerData);await page.evaluate(()=>LoginCtrl.gInst().connectServer());await page.waitForFunction(()=>!!RoleCtrl.gInst().getRoleInfo()&&HangupCtrl.gInst().m_curStageId>0);
  await page.evaluate(()=>{globalThis.__worshipErrors=[];const n=NetMgr.gInst(),dispatch=n.dispatchEvent;n.dispatchEvent=function(){try{return dispatch.apply(this,arguments);}catch(e){__worshipErrors.push(e.stack||String(e));throw e;}};});
  await page.waitForFunction(()=>!!RankCtrl.gInst().getCurlModel().getRankDataByType(2),null,{timeout:90000});return page;
 }
 const wait=async(start,cmd,key,predicate=()=>true)=>{const until=Date.now()+15000;while(Date.now()<until){const packet=report.packets.slice(start).find(p=>p.cmd===cmd&&p.key===key&&predicate(p.data));if(packet)return packet.data;await new Promise(r=>setTimeout(r,40));}throw Error('Missing '+cmd+' '+key);};
 const open=async page=>{await page.evaluate(()=>{ViewMgr.gInst().closeExceptPointView({[ViewConst.mainUpUi]:true});RankCtrl.gInst().showRankMainView();});await page.waitForFunction(()=>!!ViewMgr.gInst().getViewByName(ViewConst.rankUi)?.woshipBtn5);await page.waitForTimeout(800);};
 const shot=async(page,name)=>{await page.waitForTimeout(700);await page.screenshot({path:path.join(output,name+'.png')});};
 async function click(page,type){
  const cp=type===2?'woshipBtn5':'woshipBtn1';
  await page.waitForFunction(cp=>ViewMgr.gInst().getViewByName(ViewConst.rankUi)?.[cp]?.visible,cp);
  const point=await page.evaluate(cp=>{const v=ViewMgr.gInst().getViewByName(ViewConst.rankUi),o=v[cp],b=o.getTransformedBounds(o.stage),c=document.querySelector('canvas').getBoundingClientRect();return{x:c.left+(b.x+b.width/2)*c.width/o.stage.stageWidth,y:c.top+(b.y+b.height/2)*c.height/o.stage.stageHeight};},cp);
  assert.ok(point.x>0&&point.x<900&&point.y>0&&point.y<1000);await page.mouse.click(point.x,point.y);
 }
 const request=async(page,key,type)=>{const start=report.packets.length;await page.evaluate(type=>RankCtrl.gInst().send15006(type),type);return wait(start,15006,key);};
 async function success(page,role,key,type,expected,name){
  await open(page);const start=report.packets.length;await click(page,type);const reply=await wait(start,15006,key);assert.equal(reply.res,1);assert.equal(reply.type,type);
  const reward=await wait(start,17021,key);assert.equal(reward.notice_type,1);assert.deepEqual(reward.list,[{base_id:6,num:50}]);
  await wait(start,12011,key,r=>r.prestige===expected);await page.waitForFunction(expected=>RoleCtrl.gInst().getRoleInfo().prestige===expected,expected);
  await page.waitForFunction(()=>{const v=ViewMgr.gInst().getViewByName(ViewConst.backpackGetAwardTipsUi);return v?.visible&&v.itemDataGroup?.length===1&&v.index===1&&v.itemList?.[0]?.visible;});
  assert.deepEqual(await page.evaluate(()=>ViewMgr.gInst().getViewByName(ViewConst.backpackGetAwardTipsUi).itemDataGroup.map(i=>({base_id:i.base_id,num:i.num}))),reward.list);await shot(page,name+'-reward');
  assert.equal(saved(role).wallet.res['-46'],expected);assert.ok(saved(role).worship.types.includes(type));
  await page.evaluate(()=>ViewMgr.gInst().closeExceptPointView({[ViewConst.mainUpUi]:true,[ViewConst.rankUi]:true}));
  await page.waitForFunction(type=>{const v=ViewMgr.gInst().getViewByName(ViewConst.rankUi),i=type===2?5:1;return !v['woshipBtn'+i].visible&&!v['btnRedImg'+i].visible&&v['rankGroup'+i].getChildByName('woshipImg').visible;},type);await shot(page,name+'-claimed');
 }
 try{
  const owner=await login(fixture.owner,'owner');
  if(!cold){
   assert.equal(saved(fixture.owner).wallet.res['-46'],0);
   await success(owner,fixture.owner,'owner',2,50,'01-power');const before=saved(fixture.owner),start=report.packets.length;
   assert.equal((await request(owner,'owner',2)).res,0);assert.deepEqual(saved(fixture.owner),before);assert.equal(report.packets.slice(start).filter(p=>p.cmd===17021&&p.key==='owner').length,0);
   report.checks.push('Actual FC mouse button grants exactly50 persisted prestige, real rendered reward, live12011 and claimed red-dot state; duplicate request grants nothing');
   await success(owner,fixture.owner,'owner',3,100,'02-campaign');assert.deepEqual(saved(fixture.owner).worship.types,[2,3]);
   report.checks.push('Independent campaign mouse button grants another50, keeps FC claimed and persists exactly two daily markers');
  }else{
   await open(owner);await owner.waitForFunction(()=>{const v=ViewMgr.gInst().getViewByName(ViewConst.rankUi);return !v.woshipBtn5.visible&&!v.woshipBtn1.visible&&RoleCtrl.gInst().getRoleInfo().prestige===100;});
   const before=saved(fixture.owner);for(const type of [2,3])assert.equal((await request(owner,'owner',type)).res,0);assert.deepEqual(saved(fixture.owner),before);await shot(owner,'01-cold-claimed');
   report.checks.push('Actual service restart restores both claimed native buttons and100 prestige; both duplicate requests leave SQL unchanged');
  }
  const ceiling=await login(fixture.ceiling,'ceiling');
  if(!cold){await success(ceiling,fixture.ceiling,'ceiling',2,0xffffffff,'03-exact-ceiling');report.checks.push('Actual FC mouse grants the exact uint32 ceiling4294967295 without wrapping in12011 or persistent wallet');}
  await open(ceiling);const before=saved(fixture.ceiling),start=report.packets.length;await click(ceiling,3);const rejected=await wait(start,15006,'ceiling');assert.equal(rejected.res,0);assert.match(rejected.msg,/上限/);await ceiling.waitForTimeout(700);
  assert.deepEqual(saved(fixture.ceiling),before);assert.deepEqual(before.worship.types,[2]);assert.equal(before.wallet.res['-46'],0xffffffff);assert.equal(report.packets.slice(start).filter(p=>p.cmd===17021&&p.key==='ceiling').length,0);
  assert.equal(await ceiling.evaluate(()=>RoleCtrl.gInst().getRoleInfo().prestige),0xffffffff);assert.equal(await ceiling.evaluate(()=>ViewMgr.gInst().getViewByName(ViewConst.rankUi).woshipBtn1.visible),true);await shot(ceiling,cold?'02-cold-overflow-rejected':'04-overflow-rejected');
  report.checks.push('Native campaign mouse at full prestige receives real cap error, grants no reward and leaves campaign eligibility and exact wallet unchanged'+(cold?' after real restart':''));
  for(const page of pages)report.nativeErrors.push(...await page.evaluate(()=>__worshipErrors));assert.deepEqual(report.errors,[]);assert.deepEqual(report.nativeErrors,[]);assert.deepEqual(report.resources,[]);report.passed=true;
 }catch(error){report.passed=false;report.error=error.stack||String(error);process.exitCode=1;for(let i=0;i<pages.length;i++){report.nativeErrors.push(...await pages[i].evaluate(()=>globalThis.__worshipErrors||[]).catch(()=>[]));await shot(pages[i],'failure-'+i).catch(()=>{});}}
 finally{await fs.writeFile(path.join(output,'report.json'),JSON.stringify(report,(_,v)=>typeof v==='bigint'?String(v):v,2));await browser.close();}
 console.log(JSON.stringify({output,passed:report.passed,checks:report.checks,error:report.error}));
}
main().catch(error=>{console.error(error);process.exitCode=1;});
