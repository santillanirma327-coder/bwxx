// Original city entry, gallery controls and video chat links via real mouse, real default WS/SQLite, real restart.
'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path');
const {chromium,settings}=require('./browserRuntime.cjs');
async function main(){
 const rt=settings(),cold=process.argv.includes('--cold'),expired=process.argv.includes('--expired');assert.equal(rt.origin,'http://127.0.0.1:21420');assert.equal(process.env.WS_PORT,'21421');assert.ok(rt.dbFile.replaceAll('\\','/').includes('/runtime-verification/video-gallery-native/'));
 const {Db}=await import('../src/db/db.ts'),{Repo}=await import('../src/db/repo.ts'),{Player}=await import('../src/game/player.ts'),{GameData}=await import('../src/data/configLoader.ts');
 const {createHero}=await import('../src/game/services/heroState.ts'),{decode,ByteReader}=await import('../src/net/codec.ts'),{WORLD_DEPS}=await import('./testEnv.ts');
 const {startDuanMatch,settleDuanMatch}=await import('../src/game/services/duanMatches.ts');
 const recv=JSON.parse(await fs.readFile(path.join(__dirname,'../data/protocol/recv.json'))),send=JSON.parse(await fs.readFile(path.join(__dirname,'../data/protocol/send.json'))),data=new GameData(path.join(__dirname,'../data/config'));
 const output=path.join(rt.outputRoot,'video-gallery-browser-'+Date.now()),fixtureFile=path.join(rt.outputRoot,'fixture.json');await fs.mkdir(output,{recursive:true});
 const dbCall=fn=>{const db=new Db(rt.dbFile);try{return fn(new Repo(db));}finally{db.close();}};
 const fixture=cold||expired?JSON.parse(await fs.readFile(fixtureFile,'utf8')):dbCall(repo=>{
  assert.equal(repo.allRoles(1).length,0);const roles=['录像真实主攻','录像真实防守','录像真实观众','录像段位参赛'].map((name,i)=>{
   const account='video_native_'+i+'_'+Date.now(),a=repo.findOrCreateAccount({account,zoneId:1}),p=new Player(repo,repo.createRole({accountId:a.id,zoneId:1,name,lev:200,career:0,sex:1,realm:1,gold:0}));
   p.set('hero',{heroes:[createHero(105010,1,[80,1,40,120][i],6)],next_id:2,max_num:100,buy_count:0});p.set('formation',{pos:{1:1}});p.set('wallet',{res:{'-3':10000}});p.set('bag',{next_id:1000,items:[]});
   const tiers=data.records('welfare_data','4'),now=Math.floor(Date.now()/1000);p.set('olGift',{loginTime:now,lastTick:now,onlineTime:tiers.reduce((n,r)=>n+r.ol_time,0),claimed:tiers.map(r=>r.id),version:2});assert.ok(p.flush(true));return{account,rid:p.rid,name};
  });
  let now=Math.floor(Date.now()/1000)-4;const p=new Player(repo,repo.getRole(roles[3].rid),()=>now),world={deps:{...WORLD_DEPS(data),repo,config:{zoneId:1,openTime:Number(process.env.OPEN_TIME),worldLevel:200}},now:()=>now,getOnline(){},log:{error(){}}},ctx={world,session:{player:p},cmd:14302,data:{type:0,is_skip:0,sys_type:1},reply(){}};
  startDuanMatch(ctx);now+=3;const battle=settleDuanMatch(ctx);assert.ok(battle);return{roles,rankedId:battle.recordIds[0],rankedSource:repo.getBattleRecord(1,battle.recordIds[0]),rankedState:repo.loadModule(p.rid,'kfLol',null)};
 });
 const report={passed:false,cold,expired,checks:[],packets:[],requests:[],errors:[],nativeErrors:[],resources:[]},browser=await chromium.launch({headless:true,args:['--disable-background-timer-throttling','--disable-renderer-backgrounding']});let page,key;
 const save=()=>fs.writeFile(fixtureFile,JSON.stringify(fixture,(_k,v)=>typeof v==='bigint'?String(v):v));
 const wait=async(start,cmd)=>{for(let n=0;n<600;n++){const p=report.packets.slice(start).find(p=>p.cmd===cmd&&p.key===key);if(p)return p.data;await page.waitForTimeout(50);}throw Error('Missing packet '+cmd+' for '+key);};
 const ask=async(cmd,args={})=>{const start=report.packets.length;await page.evaluate(({cmd,args})=>{if(typeof args.record_id==='number')args.record_id=new int64(Math.floor(args.record_id/4294967296),args.record_id%4294967296);NetMgr.gInst().sendMsg(cmd,args);},{cmd,args});return wait(start,cmd);};
 const shot=async name=>{await page.waitForTimeout(500);await page.screenshot({path:path.join(output,name+'.png')});};
 async function login(index){
  if(page){report.nativeErrors.push(...await page.evaluate(()=>globalThis.__videoErrors??[]));await page.close();}key=String(index);page=await browser.newPage({viewport:{width:900,height:1100}});
  page.on('pageerror',e=>report.errors.push(e.stack||e.message));page.on('requestfailed',r=>report.resources.push({url:r.url(),error:r.failure()?.errorText}));page.on('response',r=>{if(r.status()>=400)report.resources.push({url:r.url(),status:r.status()});});
  page.on('websocket',ws=>{assert.equal(new URL(ws.url()).port,'21421');for(const event of ['framesent','framereceived'])ws.on(event,f=>{if(typeof f.payload==='string')return;const b=Buffer.from(f.payload),cmd=b.readUInt16LE(4),schema=event==='framesent'?send:recv;
   if([14030,14002,14040,14041,14042,14043,14044,14045,14046,10400,10413,12199].includes(cmd)&&schema[cmd])(event==='framesent'?report.requests:report.packets).push({key,cmd,data:decode(schema[cmd],new ByteReader(b.subarray(6)))});
  });});
  await page.goto(rt.origin+'/index.html');await page.waitForFunction(()=>globalThis.LoginCtrl?.gLoginCtrl?.m_sltPoy);await page.evaluate(()=>{globalThis.__videoErrors=[];const n=NetMgr.gInst(),d=n.dispatchEvent;n.dispatchEvent=function(){try{return d.apply(this,arguments);}catch(e){__videoErrors.push(e.stack||String(e));throw e;}};});
  await page.evaluate(a=>LoginCtrl.gInst().startLogin(a),fixture.roles[index].account);await page.waitForFunction(()=>!!LoginCtrl.gInst().m_curSelectServerData);await page.evaluate(()=>LoginCtrl.gInst().connectServer());await page.waitForFunction(()=>!!RoleCtrl.gInst().getRoleInfo()&&HangupCtrl.gInst().m_curStageId>0,null,{timeout:120000});await page.waitForTimeout(1200);
  await page.evaluate(()=>ViewMgr.gInst().closeExceptPointView({[ViewConst.mainUpUi]:true}));
 }
 async function mouse(target){await page.waitForTimeout(500);const pt=await page.evaluate(target=>{
  const mgr=ViewMgr.gInst(),v=mgr.getViewByName(ViewConst.vdoMainUi);let control;
  if(target.kind==='view')control=mgr.getViewByName(ViewConst[target.view])?.[target.cp];
  if(target.kind==='entry')control=mgr.getViewByName(ViewConst.cityMainUi)?.actBtnList[NCityConst.EActType.video-1];
  if(target.kind==='tab')control=v.tabList.getElementAt(target.index)?.tabBtn;
  if(target.kind==='bottom')control=v.winBtm[target.cp];
  if(target.kind==='row'){
   const list=target.collection?mgr.getViewByName(ViewConst.vdoClctUi)?.cp3:target.personal?mgr.getViewByName(ViewConst.vdoRcrdUi)?.cp2:v.m_pageGroup.find(c=>c?.visible)?.cp5;
   for(let i=0;i<(list?.numElements??0);i++){const row=list.getElementAt(i);if(row?.data?.record_id?.dataNum===target.id){control=row[target.cp];break;}}
  }
  if(!control?.stage||!control.visible||control.touchEnabled===false)throw Error('Hidden or disabled native control '+JSON.stringify(target));
  const stage=control.stage,b=control.getTransformedBounds(stage),x=b.x+b.width/2,y=b.y+b.height/2,canvas=document.querySelector('canvas').getBoundingClientRect();let hit=stage.$hitTest(x,y);while(hit&&hit!==control)hit=hit.parent;if(hit!==control)throw Error('Obscured native control '+JSON.stringify(target));
  return{x:canvas.left+x*canvas.width/stage.stageWidth,y:canvas.top+y*canvas.height/stage.stageHeight};
 },target);assert.ok(pt.x>=0&&pt.x<=900&&pt.y>=0&&pt.y<=1100);await page.mouse.click(pt.x,pt.y);}
 async function gallery(){await page.evaluate(()=>{ViewMgr.gInst().closeExceptPointView({[ViewConst.mainUpUi]:true});MainCtrl.gInst().selectMainFunc(MainConst.funcGroup.city);});await page.waitForFunction(()=>ViewMgr.gInst().getViewByName(ViewConst.cityMainUi)?.visible);const start=report.packets.length;await mouse({kind:'entry'});await wait(start,14040);await page.waitForFunction(()=>{const v=ViewMgr.gInst().getViewByName(ViewConst.vdoMainUi),rows=v?.m_pageGroup[0]?.matchCltn?.source;return v?.visible&&Array.isArray(rows)&&rows.every(r=>r);});}
 async function tab(index,id){await page.evaluate(index=>{const v=ViewMgr.gInst().getViewByName(ViewConst.vdoMainUi),vp=v.tabScroll.viewport;vp.scrollH=index>2?Math.max(0,vp.contentWidth-vp.width):0;},index);const start=report.packets.length;await mouse({kind:'tab',index});const panel=await wait(start,14040);assert.equal(panel.id,id);await page.waitForTimeout(500);return panel;}
 async function finishVideo(name){await page.waitForFunction(()=>ViewMgr.gInst().viewIsVisible(ViewConst.vdoRslt),null,{timeout:120000});await page.waitForFunction(()=>!EntityMgr.gInst().getIsFighting());assert.deepEqual(await page.evaluate(()=>{const v=ViewMgr.gInst().getViewByName(ViewConst.vdoRslt);return[v.cp30.text,v.cp31.text];}),name);await shot('native-video-result-'+name[0]);}
 async function chatLink(){
  await page.evaluate(()=>{ViewMgr.gInst().closeExceptPointView({[ViewConst.mainUpUi]:true});ChatCtrl.gInst().openChatMainUi(MsgEumn.ChatChannel.World);});await page.waitForFunction(()=>ViewMgr.gInst().getViewByName(ViewConst.chatMainUi)?.worldList?.stage);await ask(10413);await page.waitForTimeout(500);
  const point=await page.evaluate(id=>{const href='event:video,'+id;let label;const walk=x=>{if(!x?.visible)return;if(x.textFlow?.some(e=>e.style?.href===href))label=x;for(let i=0;i<(x.numChildren??0);i++)walk(x.getChildAt(i));};walk(ViewMgr.gInst().getViewByName(ViewConst.chatMainUi).worldList);if(!label)throw Error('Original video chat link absent');
   let y=0;for(const line of label.$getLinesArr()){let x=0;for(const e of line.elements){if(e.style?.href===href){const p=label.localToGlobal(x+e.width/2,y+line.height/2),c=document.querySelector('canvas').getBoundingClientRect();return{x:c.left+p.x*c.width/label.stage.stageWidth,y:c.top+p.y*c.height/label.stage.stageHeight};}x+=e.width;}y+=line.height+label.lineSpacing;}throw Error('Original video link has no layout');},fixture.recordId);
  const start=report.packets.length;await page.mouse.click(point.x,point.y);assert.equal((await wait(start,14002)).type,99);assert.ok(report.requests.slice().some(p=>p.cmd===14045));
 }
 try{
  if(!cold&&!expired){
   await login(0);await page.evaluate(rid=>RoleCtrl.gInst().Send12064(new int64(Math.floor(rid/4294967296),rid%4294967296),1),fixture.roles[1].rid);await page.waitForFunction(()=>ViewMgr.gInst().getViewByName(ViewConst.roleInfoUi)?.visible);
   let start=report.packets.length;await mouse({kind:'view',view:'roleInfoUi',cp:'cp15'});const result=await wait(start,14030);assert.equal(result.res,1);fixture.recordId=String(result.record_id);const record=await wait(start,14002);assert.equal(record.type,2);assert.equal(record.result,1);fixture.rounds=record.round_list;await save();
   await page.waitForFunction(()=>ViewMgr.gInst().viewIsVisible(ViewConst.exchangSuccessUi),null,{timeout:120000});await shot('01-native-real-duel-victory');report.checks.push('Original player profile mouse cp15 creates a real durable duel; natural live combat reaches victory before gallery inspection');
  }
  await login(2);await gallery();assert.equal((await ask(14046)).like_num,cold?2:3);await shot(expired?'01-expired-gallery':cold?'01-cold-original-city-gallery':'02-original-city-gallery');
  if(expired){
   const baseline=dbCall(repo=>({record:repo.getBattleRecord(1,fixture.rankedId),owner:repo.loadModule(fixture.roles[3].rid,'kfLol',null)}));
   let start=report.packets.length;await mouse({kind:'bottom',cp:'cp1'});const collection=await wait(start,14040);assert.equal(collection.id,22);assert.equal(collection.record_list.length,2);assert.ok(collection.record_list.some(r=>Number(r.record_id)===fixture.rankedId));await shot('02-expired-ranked-collection-remains-removable');
   for(const cmd of [14044,14043]){const denied=await ask(cmd,{id:22,record_id:fixture.rankedId});assert.equal(denied.res,0);assert.equal(Number(denied.record_id),fixture.rankedId);assert.match(denied.msg,/未公开|无权/);assert.equal(report.requests.findLast(p=>p.cmd===cmd).data.record_id,BigInt(fixture.rankedId));}
   start=report.packets.length;await mouse({kind:'row',collection:true,id:fixture.rankedId,cp:'cp3'});assert.equal((await wait(start,14042)).res,1);await page.waitForFunction(()=>ViewMgr.gInst().getViewByName(ViewConst.vdoClctUi)?.matchCltn?.source?.length===1);await page.waitForTimeout(2500);await shot('03-expired-ranked-slot-released');
   assert.deepEqual((await ask(14040,{id:20})).record_list,[]);assert.deepEqual(dbCall(repo=>({record:repo.getBattleRecord(1,fixture.rankedId),owner:repo.loadModule(fixture.roles[3].rid,'kfLol',null)})),baseline);
   report.checks.push('Actual season-end default-main cold boot retains previously collected frozen metadata; replay/share stay denied, original cancel mouse button releases the slot without changing owner records');
  }else{
  if(!cold){
   let start=report.packets.length;await mouse({kind:'row',id:Number(fixture.recordId),cp:'cp4'});assert.equal((await wait(start,14041)).new_like_num,1);await page.waitForFunction(()=>VdoCtrl.gInst()._likeNums===2);
   start=report.packets.length;await mouse({kind:'row',id:Number(fixture.recordId),cp:'cp2'});assert.equal((await wait(start,14042)).res,1);
   start=report.packets.length;await mouse({kind:'row',id:Number(fixture.recordId),cp:'cp1'});await page.waitForFunction(()=>ViewMgr.gInst().viewIsVisible(ViewConst.vdoChat));await mouse({kind:'view',view:'vdoChat',cp:'cp0'});const share=await wait(start,10400);assert.ok(share.msg.startsWith('{video,本周热门,'+fixture.recordId+','));fixture.share=share.msg;assert.equal((await wait(start,14043)).share_num,1);await save();await shot('03-native-like-collect-share');
   report.checks.push('Original row mouse buttons consume one of three likes, collect a real battle, and world-share its frozen names through actual10400 then14043');
  }
  let start=report.packets.length;await mouse({kind:'bottom',cp:'cp1'});const collected=await wait(start,14040);assert.equal(collected.id,22);assert.equal(collected.record_list.length,cold?2:1);const storedDuel=collected.record_list.find(r=>Number(r.record_id)===Number(fixture.recordId));assert.equal(storedDuel.had_liked,1);assert.equal(storedDuel.had_stored,1);await shot(cold?'02-cold-restored-collection':'04-native-collection');await mouse({kind:'view',view:'vdoClctUi',cp:'cp1'});
  const ranked=await tab(5,20);assert.ok(ranked.record_list.some(r=>Number(r.record_id)===fixture.rankedId));await shot(cold?'03-cold-ranked-gallery':'05-native-ranked-gallery');
  if(!cold){start=report.packets.length;await mouse({kind:'row',id:fixture.rankedId,cp:'cp2'});assert.equal((await wait(start,14042)).res,1);await tab(0,1);start=report.packets.length;await mouse({kind:'row',id:Number(fixture.recordId),cp:'cp9'});assert.equal((await wait(start,14044)).share_num,1);assert.equal((await wait(start,14002)).type,99);await finishVideo([fixture.roles[0].name,fixture.roles[1].name]);
   await mouse({kind:'view',view:'vdoRslt',cp:'cp2'});await page.waitForFunction(()=>ViewMgr.gInst().viewIsVisible(ViewConst.fightCountUi));await shot('06-native-video-statistics');report.checks.push('Original play button14044 shows exact type99 combat, natural VdoRslt and actual damage statistics through its mouse button');
  }else{
   await chatLink();await finishVideo([fixture.roles[0].name,fixture.roles[1].name]);report.checks.push('After actual server stop/cold login, original10413 restores the video link and a real text-link mouse click sends14045 and plays identical type99 battle');
   await gallery();await tab(5,20);start=report.packets.length;await mouse({kind:'row',id:fixture.rankedId,cp:'cp9'});assert.equal((await wait(start,14044)).res,1);assert.equal((await wait(start,14002)).type,99);await finishVideo([fixture.roles[3].name,fixture.rankedSource.role_list[1].name]);report.checks.push('Cold original cross-ranked tab displays frozen tiers; actual row mouse playback does not consume its owning pending live result');
  }
  const durable=dbCall(repo=>({record:repo.getBattleRecord(1,Number(fixture.recordId)),ranked:repo.getBattleRecord(1,fixture.rankedId),rankedState:repo.loadModule(fixture.roles[3].rid,'kfLol',null)}));assert.deepEqual(durable.ranked,fixture.rankedSource);assert.deepEqual(durable.rankedState,fixture.rankedState);
  if(!cold){fixture.source=durable.record;await save();}else assert.deepEqual(durable.record,fixture.source);
  }
  report.nativeErrors.push(...await page.evaluate(()=>globalThis.__videoErrors??[]));report.canceledAudio=[];
  for(const resource of [...report.resources])if(resource.error==='net::ERR_ABORTED'&&new URL(resource.url).pathname.endsWith('.m4a')){
   const response=await page.request.get(resource.url);assert.equal(response.status(),200);const bytes=await response.body();assert.ok(bytes.length>0);
   const {createHash}=require('node:crypto'),digest=createHash('sha256').update(bytes).digest('hex'),{loadConfig}=await import('../src/core/config.ts'),cfg=loadConfig();let sourceFile;
   for(const root of [cfg.gameOverrideRoot,cfg.gameWebRoot,cfg.apkFallbackRoot])for(const rel of ['resource/assets','assets']){
    const candidate=path.join(root,rel,path.basename(new URL(resource.url).pathname));let local;try{local=await fs.readFile(candidate);}catch(error){if(error.code==='ENOENT')continue;throw error;}
    if(local.equals(bytes))sourceFile=candidate;
   }
   assert.ok(sourceFile,'Canceled media must match an actual configured local source byte for byte');
   report.canceledAudio.push({...resource,verifiedStatus:200,bytes:bytes.length,sha256:digest,sourceFile});report.resources.splice(report.resources.indexOf(resource),1);
  }
  assert.deepEqual(report.errors,[]);assert.deepEqual(report.nativeErrors,[]);assert.deepEqual(report.resources,[]);report.passed=true;
 }catch(error){report.error=error.stack||String(error);process.exitCode=1;report.debug=await page?.evaluate(()=>({filter:globalThis.VdoCtrl?.gInst().vTypeId,visible:Object.keys(ViewConst).filter(k=>typeof ViewConst[k]==='string'&&ViewMgr.gInst().getViewByName(ViewConst[k])?.visible)})).catch(()=>null);await page?.screenshot({path:path.join(output,'failure.png')}).catch(()=>{});}
 finally{await fs.writeFile(path.join(output,'report.json'),JSON.stringify(report,(_k,v)=>typeof v==='bigint'?String(v):v,2));await browser.close();}
 console.log(JSON.stringify({output,passed:report.passed,checks:report.checks,error:report.error}));
}
main().catch(error=>{console.error(error);process.exitCode=1;});
