// Isolated native collection ranking, both worship buttons and durable privacy.
const assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path');
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright-core');
async function main(){
 const {Db}=await import('../src/db/db.ts'),{Repo}=await import('../src/db/repo.ts'),{Player}=await import('../src/game/player.ts');
 const {createHero}=await import('../src/game/modules/hero.ts'),{getArtifactSave}=await import('../src/game/modules/artifact.ts');
 const {GameData}=await import('../src/data/configLoader.ts'),{heroCollectionScore,artifactCollectionScore}=await import('../src/game/services/crossRank.ts');
 const {decode,ByteReader}=await import('../src/net/codec.ts'),{RES_ATTR}=await import('../src/game/services/attrs.ts');
 const stamp=Date.now(),root=path.resolve(__dirname,'../data/runtime-verification'),output=path.join(root,'cross-rank-browser-'+stamp),dbFile=path.join(root,'game.db');
 await fs.mkdir(output,{recursive:true});const report={isolatedFixture:true,account:'cross_rank_native_'+stamp,checks:[],errors:[],failedRequests:[]};
 const withRepo=fn=>{const db=new Db(dbFile);try{return fn(new Repo(db));}finally{db.close();}};
 const data=new GameData('data/config');
 withRepo(repo=>{
  const existing=repo.crossRankRoles().map(row=>new Player(repo,row));
  const count=Math.max(3,...existing.map(p=>heroCollectionScore(p,data)?.order[0]??0))+1;
  const spare=Math.max(10,...existing.map(p=>artifactCollectionScore(p,data)?.order[7]??0))+1;
  for(let i=0;i<2;i++){
   const zone=i+1,a=repo.findOrCreateAccount({account:report.account+(i?'_offline':''),zoneId:zone});
   const p=new Player(repo,repo.createRole({accountId:a.id,zoneId:zone,name:'跨榜'+String(stamp).slice(-5)+i,lev:200,career:0,sex:1,realm:0,gold:1000}));
   const heroes=Array.from({length:count-i},(_,j)=>createHero([105010,105060,105040][j%3],j+1,100,12));
   p.set('hero',{heroes,next_id:heroes.length+1,max_num:Math.max(100,heroes.length),buy_count:0});p.set('formation',{pos:{'4':1}});
   const s=getArtifactSave(p);
   for(let j=1;j<=7;j++){const id=13040000+j*10;s.owned[id]=j===1?spare:1;s.progress[id]={lev:100,star:i?6:7,change_lev:j===1?1:0};}
   p.markDirty('artifact');assert.equal(p.flush(true),true);
   if(!i){report.rid=p.rid;report.heroCount=count;report.artifactVal1=spare-1;report.artifactVal2=7000000;}
   else report.offlineRid=p.rid;
  }
 });
 const durable=()=>withRepo(repo=>({settings:repo.loadModule(report.rid,'systemSettings',{}),worship:repo.loadModule(report.rid,'rankWorship',{}),wallet:repo.loadModule(report.rid,'wallet',{})}));
 const recv=JSON.parse(await fs.readFile(path.join(__dirname,'../data/protocol/recv.json'))),packets=[];
 const browser=await chromium.launch({channel:'msedge',headless:true,args:['--disable-background-timer-throttling','--disable-renderer-backgrounding']});
 const page=await browser.newPage({viewport:{width:900,height:1000}});
 page.on('pageerror',e=>report.errors.push(e.stack||e.message));page.on('requestfailed',r=>report.failedRequests.push(r.url()));
 page.on('response',r=>{if(r.status()>=400)report.failedRequests.push(r.url());});
 page.on('websocket',ws=>ws.on('framereceived',f=>{if(typeof f.payload==='string')return;const b=Buffer.from(f.payload),cmd=b.readUInt16LE(4);if(recv[cmd])packets.push({cmd,data:decode(recv[cmd],new ByteReader(b.subarray(6)))});}));
 const wait=async(start,cmd,predicate=()=>true)=>{
  const end=Date.now()+25000;while(Date.now()<end){const p=packets.slice(start).find(p=>p.cmd===cmd&&predicate(p.data));if(p)return p.data;await page.waitForTimeout(40);}
  throw Error('Missing native response '+cmd);
 };
 const native=async(cmd,fn,args,predicate)=>{const start=packets.length;await page.evaluate(fn,args);return wait(start,cmd,predicate);};
 const query=type=>native(15001,type=>RankCtrl.gInst().send15001(type,1,50),type,r=>r.type===type&&r.num===50);
 const login=async()=>{
  await page.goto('http://127.0.0.1:19000/index.html');await page.waitForFunction(()=>globalThis.LoginCtrl?.gLoginCtrl?.m_sltPoy);
  await page.evaluate(a=>LoginCtrl.gInst().startLogin(a),report.account);await page.waitForFunction(()=>!!LoginCtrl.gInst().m_curSelectServerData);
  await page.evaluate(()=>LoginCtrl.gInst().connectServer());await page.waitForFunction(()=>!!RoleCtrl.gInst().getRoleInfo()&&HangupCtrl.gInst().m_curStageId>0);
  await page.waitForFunction(()=>!!SettingCtrl.gInst().m_settingInfo);
  await page.waitForTimeout(1000);await page.evaluate(()=>ViewMgr.gInst().closeExceptPointView({[ViewConst.mainUpUi]:true}));
 };
 const open=async()=>{
  await page.evaluate(()=>RankCtrl.gInst().showRankMainView());await page.waitForFunction(()=>!!ViewMgr.gInst().getViewByName(ViewConst.rankUi)?.crossWoshipBtn1);
  await page.evaluate(()=>ViewMgr.gInst().getViewByName(ViewConst.rankUi).tabGroup.getChildByName('itemGroup2').dispatchEventWith(egret.TouchEvent.TOUCH_TAP,true));
  await page.waitForFunction(()=>ViewMgr.gInst().getViewByName(ViewConst.rankUi)?.crossServerRankGroup.visible);
  await page.waitForTimeout(700);
 };
 const closeOverlays=async(detail)=>{
  await page.evaluate(detail=>ViewMgr.gInst().closeExceptPointView({[ViewConst.mainUpUi]:true,[ViewConst.rankUi]:true,...(detail?{[ViewConst[detail]]:true}:{})}),detail);
 };
 const detail=async(type)=>{
  const key=type===18?'rankCrossHeroViewUi':'rankCrossGodAnimalViewUi',group=type===18?'crossRankGroup1':'crossRankGroup2';
  await page.evaluate(group=>ViewMgr.gInst().getViewByName(ViewConst.rankUi)[group].dispatchEventWith(egret.TouchEvent.TOUCH_TAP,true),group);
  await page.waitForFunction(key=>!!ViewMgr.gInst().getViewByName(ViewConst[key])?.first_data,key);
  await page.waitForTimeout(1000);await closeOverlays(key);return key;
 };
 try{
  await login();await open();
  for(const type of [18,20]){
   const r=await query(type);assert.equal(Number(r.list[0].role_id),report.rid);assert.equal(r.is_worship,0);
   assert.ok(r.list.some(row=>Number(row.role_id)===report.offlineRid&&row.zone_id===2));
   if(type===18){assert.equal(Number(r.self_val1),12);assert.equal(r.self_val2,report.heroCount);assert.equal(r.list[0].extra.length,report.heroCount);}
   else {assert.equal(Number(r.self_val1),report.artifactVal1);assert.equal(r.self_val2,report.artifactVal2);assert.equal(r.list[0].extra.length,7);assert.equal(r.list[0].extra[0].extra4,1);}
  }
  report.checks.push('Both populated native boards have exact collection counts, real offline zone2 identity and correct rank1 details');
  const initial=await page.evaluate(()=>RoleCtrl.gInst().getRoleInfo().prestige);
  for(const [i,type]of [[1,18],[2,20]]){
   await page.waitForFunction(i=>ViewMgr.gInst().getViewByName(ViewConst.rankUi)['crossWoshipBtn'+i].visible,i);
   const reply=await native(15006,i=>ViewMgr.gInst().getViewByName(ViewConst.rankUi)['crossWoshipBtn'+i].dispatchEventWith(egret.TouchEvent.TOUCH_TAP,true),i);assert.equal(reply.res,1);
   assert.equal((await query(type)).is_worship,1);
  }
  await page.waitForFunction(value=>RoleCtrl.gInst().getRoleInfo().prestige===value,initial+100);
  assert.equal(durable().wallet.res[RES_ATTR.prestige],initial+100);
  await closeOverlays();await page.waitForTimeout(500);await page.screenshot({path:path.join(output,'01-two-cross-worshipped.png')});
  report.checks.push('Two actual native cross worship buttons grant exactly 100 provisional prestige in total and persist separate board markers');
  for(const type of [18,20]){
   const key=await detail(type);
   await page.waitForFunction(key=>ViewMgr.gInst().getViewByName(ViewConst[key]).tabListCollection.length>0,key);
   report.checks.push(await page.evaluate(key=>{
    const v=ViewMgr.gInst().getViewByName(ViewConst[key]);return{view:key,score:v.progressLab.text,own:v.myScoreLab.text,detailCount:v.tabListCollection.length,rendered:v.tabList.numChildren,listRendered:v.list.numChildren};
   },key));
   await page.screenshot({path:path.join(output,'02-details-'+type+'.png')});
   const saved=await native(11102,key=>{
    const checkbox=ViewMgr.gInst().getViewByName(ViewConst[key]).infoCk1;checkbox.selected=true;checkbox.dispatchEventWith(egret.Event.CHANGE);
   },key);assert.equal(saved.res,1);assert.equal(durable().settings['kf_rank_'+type],'hidden');
   await page.evaluate(key=>ViewMgr.gInst().getViewByName(ViewConst[key]).closeBtn.dispatchEventWith(egret.TouchEvent.TOUCH_TAP,true),key);
   await page.waitForFunction(key=>!ViewMgr.gInst().getViewByName(ViewConst[key]),key);
   const hidden=await query(type);assert.equal(hidden.list[0].desc,'hidden');assert.deepEqual(hidden.list[0].extra,[]);
  }
  const before=durable();
  for(const type of [18,20])assert.equal((await native(15006,type=>RankCtrl.gInst().send15006(type),type)).res,0);
  assert.deepEqual(durable(),before);
  await login();await open();
  for(const type of [18,20]){
   const r=await query(type);assert.equal(r.is_worship,1);assert.equal(r.list[0].desc,'hidden');assert.deepEqual(r.list[0].extra,[]);
   const key=await detail(type);
   assert.equal(await page.evaluate(key=>{const v=ViewMgr.gInst().getViewByName(ViewConst[key]);return v.infoCk1.selected&&v.hiddenImg.visible&&!v.tabScroll.visible;},key),true);
   await page.screenshot({path:path.join(output,'03-hidden-relogin-'+type+'.png')});
   await page.evaluate(key=>ViewMgr.gInst().getViewByName(ViewConst[key]).closeBtn.dispatchEventWith(egret.TouchEvent.TOUCH_TAP,true),key);
   await page.waitForFunction(key=>!ViewMgr.gInst().getViewByName(ViewConst[key]),key);
  }
  assert.deepEqual(durable(),before);report.checks.push('Native privacy checkboxes redact hero/artifact extras on the wire and stay hidden after relogin; duplicate worship cannot pay twice');
  assert.deepEqual(report.errors,[]);assert.deepEqual(report.failedRequests,[]);report.passed=true;
 }catch(e){report.passed=false;report.failure=e.stack||String(e);process.exitCode=1;await page.screenshot({path:path.join(output,'failure.png')}).catch(()=>{});}
 finally{
  await fs.writeFile(path.join(output,'report.json'),JSON.stringify(report,null,2));
  await fs.writeFile(path.join(output,'packets.json'),JSON.stringify(packets,(_,v)=>typeof v==='bigint'?String(v):v,2));
  await browser.close();console.log(JSON.stringify({output,...report},null,2));
 }
}
main().catch(e=>{console.error(e);process.exitCode=1;});
