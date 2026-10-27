// Isolated real rank detail views, missing figure and exact portrait navigation.
const assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path');
const {chromium,settings}=require('./browserRuntime.cjs');
async function main(){
 const rt=settings(),cold=process.argv.includes('--cold'),selfProgress=process.argv.includes('--self-progress'),refresh=process.argv.includes('--refresh'),stamp=Date.now(),task=refresh?'rank-refresh':selfProgress?'rank-self-progress':'rank-detail',httpPort=refresh?'19550':selfProgress?'19540':'19530',wsPort=refresh?'19551':selfProgress?'19541':'19531';
 assert.ok(!(selfProgress&&refresh),'Select exactly one task mode');
 assert.equal(rt.origin,'http://127.0.0.1:'+httpPort);assert.equal(process.env.WS_PORT,wsPort);assert.ok(rt.dbFile.replaceAll('\\','/').includes('/runtime-verification/'+task+'/'));
 const output=path.join(rt.outputRoot,'rank-detail-browser-'+stamp),fixtureFile=path.join(rt.outputRoot,'fixture.json');await fs.mkdir(output,{recursive:true});
 const {Db}=await import('../src/db/db.ts'),{Repo}=await import('../src/db/repo.ts'),{Player}=await import('../src/game/player.ts');
 const {createHero}=await import('../src/game/modules/hero.ts'),{getHangup}=await import('../src/game/modules/hangup.ts'),{getDungeonSave}=await import('../src/game/services/dungeonState.ts'),{getRgmanSave}=await import('../src/game/modules/rgman.ts'),{getArenaSave}=await import('../src/game/modules/arena.ts');
 const {decode,ByteReader}=await import('../src/net/codec.ts'),{GameData}=await import('../src/data/configLoader.ts'),{computeFightCapacity}=await import('../src/game/modules/role.ts'),{previewPlayer}=await import('../src/game/services/previewPlayer.ts');
 const data=new GameData('data/config'),recv=JSON.parse(await fs.readFile(path.join(__dirname,'../data/protocol/recv.json')));
 const dbCall=fn=>{const db=new Db(rt.dbFile);try{return fn(new Repo(db),db);}finally{db.close();}};
 let fixture;
 if(cold||process.argv.includes('--resume'))fixture=JSON.parse(await fs.readFile(fixtureFile));
 else fixture=dbCall(repo=>{
  assert.equal(repo.allRoles(1).length,0,'Use an empty dedicated database');
  return Object.fromEntries(['owner','target'].map((key,i)=>{
   const account='rank_detail_'+stamp+'_'+key,a=repo.findOrCreateAccount({account,zoneId:1});
   const p=new Player(repo,repo.createRole({accountId:a.id,zoneId:1,name:(i?'真榜首':'查询者')+String(stamp).slice(-5),lev:200,career:1,sex:1,realm:1,gold:0}));
   const hero=createHero(105010,10,i?40:20,10);hero.stage=2;p.set('hero',{heroes:[hero],next_id:11,max_num:100,buy_count:0});p.set('formation',{pos:{1:10}});
   getHangup(p).cur_id=i+1;p.markDirty('hangup');getArenaSave(p).point=1000+i*100;p.markDirty('arena');getRgmanSave(p).hard_pass=i+1;p.markDirty('rgman');
   const dungeon=getDungeonSave(p);for(const first of [1010000,1080000,1090000,1100000,1110000]){const id=first+i+1;dungeon.his[id]={dungeon_id:id,count:1,first_time:1,is_pass_award:1};}dungeon.trial.best=i+1;p.markDirty('dungeon');
   p.set('look',{cur:{title:0,frame:10000000,head:i?100002:100001,figure:0,bubble:20000001},owned:{title:[],frame:[10000000],head:[100001,100002],figure:[],bubble:[20000001]},expire:{title:{},frame:{},head:{},figure:{},bubble:{}}});
   const gid=100+i,guildName=(i?'榜首团':'查询团')+String(stamp).slice(-5);p.updateRole({guild_id:gid,guild_name:guildName,guild_job:1});
   repo.saveGuild({id:gid,name:guildName,lev:2,exp:2000,board:'',banner:'',flagId:1,joinType:0,joinLev:18,leaderId:p.rid,createTime:Math.floor(Date.now()/1000),members:{[p.rid]:{rid:p.rid,post:1,value:0,dailyValue:0,enterTime:Math.floor(Date.now()/1000),lastLogin:0}},applies:[],skills:{},logs:[]});
   assert.equal(p.flush(true),true);return[key,{rid:p.rid,account,name:p.name,gid,guildName}];
  }));
 });await fs.writeFile(fixtureFile,JSON.stringify(fixture));
 const report={cold,selfProgress,refresh,origin:rt.origin,checks:[],packets:[],errors:[],nativeErrors:[],resources:[]},browser=await chromium.launch({headless:true,args:['--disable-background-timer-throttling','--disable-renderer-backgrounding']}),page=await browser.newPage({viewport:{width:900,height:1000}});
 page.on('pageerror',e=>report.errors.push(e.stack||e.message));page.on('requestfailed',r=>report.resources.push(r.url()));page.on('response',r=>{if(r.status()>=400)report.resources.push(r.url());});
 page.on('websocket',ws=>{assert.equal(new URL(ws.url()).port,wsPort);ws.on('framereceived',f=>{if(typeof f.payload==='string')return;const b=Buffer.from(f.payload),cmd=b.readUInt16LE(4);if([15001,12064].includes(cmd))report.packets.push({cmd,data:decode(recv[cmd],new ByteReader(b.subarray(6)))});});});
 const shot=async name=>{await page.waitForTimeout(700);await page.screenshot({path:path.join(output,name+'.png')});};
 const wait=async(start,cmd,predicate=()=>true)=>{const until=Date.now()+15000;while(Date.now()<until){const p=report.packets.slice(start).find(p=>p.cmd===cmd&&predicate(p.data));if(p)return p.data;await page.waitForTimeout(40);}throw Error('Missing '+cmd);};
 const query=async(type,pageNo=1,num=50)=>{const start=report.packets.length;await page.evaluate(({type,pageNo,num})=>RankCtrl.gInst().send15001(type,pageNo,num),{type,pageNo,num});return wait(start,15001,r=>r.type===type&&r.page===pageNo&&r.num===num);};
 const clean=()=>page.evaluate(()=>ViewMgr.gInst().closeExceptPointView({[ViewConst.mainUpUi]:true}));
 async function click(key,cp,banner=false){
  const point=await page.evaluate(({key,cp,banner})=>{const v=ViewMgr.gInst().getViewByName(ViewConst[key]),o=v?.[cp];if(!o?.visible||!o.stage)throw Error('Missing '+key+'.'+cp);const b=o.getTransformedBounds(o.stage),c=document.querySelector('canvas').getBoundingClientRect();return{x:c.left+(b.x+b.width*(banner?.25:.5))*c.width/o.stage.stageWidth,y:c.top+(b.y+b.height*(banner?.2:.5))*c.height/o.stage.stageHeight};},{key,cp,banner});
  assert.ok(point.x>0&&point.x<900&&point.y>0&&point.y<1000,JSON.stringify({key,cp,point}));report.lastClick={key,cp,point};await page.mouse.click(point.x,point.y);
 }
 const saved=()=>dbCall((repo,db)=>({modules:db.all('SELECT * FROM role_module WHERE rid=? ORDER BY module',fixture.target.rid),guild:repo.allGuilds().find(g=>g.guild_id===fixture.target.gid)}));
 try{
  await page.goto(rt.origin+'/index.html');await page.waitForFunction(()=>globalThis.LoginCtrl?.gLoginCtrl?.m_sltPoy);await page.evaluate(a=>LoginCtrl.gInst().startLogin(a),fixture.owner.account);await page.waitForFunction(()=>!!LoginCtrl.gInst().m_curSelectServerData);await page.evaluate(()=>LoginCtrl.gInst().connectServer());await page.waitForFunction(()=>!!RoleCtrl.gInst().getRoleInfo()&&HangupCtrl.gInst().m_curStageId>0);
  await page.evaluate(()=>{globalThis.__detailErrors=[];const n=NetMgr.gInst(),dispatch=n.dispatchEvent;n.dispatchEvent=function(){try{return dispatch.apply(this,arguments);}catch(e){__detailErrors.push(e.stack||String(e));throw e;}};});await page.waitForFunction(()=>!!RankCtrl.gInst().getCurlModel().getRankDataByType(2),null,{timeout:90000});await clean();
  const before=saved(),expectedFc=dbCall(repo=>computeFightCapacity(previewPlayer(new Player(repo,repo.getRole(fixture.target.rid))),data));
  const boards=selfProgress?[{type:3,key:'rankCampaginUi',group:'rankGroup1'}]:refresh?[{type:3,key:'rankCampaginUi',group:'rankGroup1'},{type:5,key:'rankEndlessTrailUi',group:'rankGroup3'},{type:6,key:'rankGuildUi',group:'rankGroup4'},{type:7,key:'rankArenaUi'},{type:2,key:'rankFcUi',group:'rankGroup5'},{type:4,key:'rankRunningManUi',group:'rankGroup2'}]:[{type:3,key:'rankCampaginUi',group:'rankGroup1'},{type:5,key:'rankEndlessTrailUi',group:'rankGroup3'},{type:6,key:'rankGuildUi',group:'rankGroup4'},{type:7,key:'rankArenaUi'},{type:4,key:'rankRunningManUi',group:'rankGroup2'},...[25,21,22,23,24].map(type=>({type,key:'rankRunningManUi'}))];
  for(const board of boards){
   await clean();const rank=await query(board.type);assert.equal(rank.total,2);assert.equal(Number(rank.list[0].role_id),fixture.target.rid);assert.equal(rank.list[0].looks.find(l=>l.key===3).val,0);
   if(board.group){
    await page.evaluate(()=>RankCtrl.gInst().showRankMainView());await page.waitForFunction(()=>!!ViewMgr.gInst().getViewByName(ViewConst.rankUi)?.rankGroup1);await page.waitForTimeout(700);
    await page.evaluate(group=>{const v=ViewMgr.gInst().getViewByName(ViewConst.rankUi);v.content.viewport.scrollV=Math.max(0,v[group].y-v.rankGroup1.y);},board.group);await page.waitForTimeout(300);await click('rankUi',board.group,true);
   }else if(board.type===7)await page.evaluate(()=>RankCtrl.gInst().showRankView(7));
   else await page.evaluate(()=>RgManCtrl.gInst().openRankUi());
   await page.waitForFunction(key=>!!ViewMgr.gInst().getViewByName(ViewConst[key])?.first_data,board.key);await query(board.type);await page.waitForTimeout(700);
   const rendered=await page.evaluate(({key,type})=>{const v=ViewMgr.gInst().getViewByName(ViewConst[key]);return{rid:v.first_data.role_id.dataNum,items:key==='rankRunningManUi'?v.listCol.length:v.listCollection.length,label:type===6?v.guildNameLab.text:key==='rankRunningManUi'?v.cp2.text:v.nameLab.text,score:v.first_data.val1.dataNum};},board);
   assert.equal(rendered.rid,fixture.target.rid);assert.equal(rendered.items,1);assert.equal(rendered.label,board.type===6?fixture.target.guildName:fixture.target.name);assert.equal(rendered.score,Number(rank.list[0].val1));await shot('board-'+board.type+'-detail');
   if(selfProgress){assert.equal(rank.self_rank,2);assert.equal(Number(rank.self_val1),1);assert.equal(rank.desc,'1关');assert.equal(rank.list[0].desc,'2关');await page.waitForFunction(()=>ViewMgr.gInst().getViewByName(ViewConst.rankCampaginUi).myProgressLab.text==='征战进度：1关');}
   if(refresh){
    const count=()=>page.evaluate(key=>{const v=ViewMgr.gInst().getViewByName(ViewConst[key]);return(key==='rankRunningManUi'?v.listCol:v.listCollection).length;},board.key);
    for(let i=0;i<3;i++){await query(board.type);await page.waitForTimeout(200);assert.equal(await count(),1,'repeated full page on board'+board.type);}
    const start=report.packets.length;await page.evaluate(type=>{RankCtrl.gInst().send15001(type,1,50);RankCtrl.gInst().send15001(type,1,1);},board.type);await wait(start,15001,r=>r.type===board.type&&r.num===1);await page.waitForTimeout(350);assert.equal(await count(),0,'latest queued leader-only reply');
    await query(board.type,2,1);await page.waitForTimeout(200);assert.equal(await count(),1,'own-only second page');await query(board.type,99,1);await page.waitForTimeout(200);assert.equal(await count(),0,'empty page must clear old rows');await shot('board-'+board.type+'-empty-page');
    await query(board.type);await page.waitForTimeout(300);assert.equal(await count(),1,'restored full page');await shot('board-'+board.type+'-refresh-restored');
   }
   if(board.type!==6){const start=report.packets.length;await click(board.key,board.key==='rankRunningManUi'?'cp9':'item');const detail=await wait(start,12064);assert.equal(Number(detail.rid),fixture.target.rid);assert.equal(detail.fc,expectedFc);await page.waitForFunction(rid=>ViewMgr.gInst().getViewByName(ViewConst.roleInfoUi)?.roleData?.id?.dataNum===rid,fixture.target.rid);}assert.deepEqual(saved(),before);
   report.checks.push('Original board'+board.type+' '+board.key+': figure0 keeps exact first name/score and one real remaining row; '+(board.type===6?'original guild labels and scores agree':'native portrait mouse opens exact12064')+'; '+(refresh?'three full refreshes, latest queued reply, own-only and empty-page replacement; ':'')+'target SQL/guild unchanged'+(cold?' after actual restart':''));
  }
  if(selfProgress){
   await page.evaluate(()=>ViewMgr.gInst().closeExceptPointView({[ViewConst.mainUpUi]:true,[ViewConst.rankCampaginUi]:true}));
   for(const pageNo of [1,2,99]){const rank=await query(3,pageNo,1);assert.equal(rank.self_rank,2);assert.equal(Number(rank.self_val1),1);assert.equal(rank.desc,'1关');assert.equal(rank.list.length,pageNo===99?0:1);await page.waitForFunction(()=>ViewMgr.gInst().getViewByName(ViewConst.rankCampaginUi).myProgressLab.text==='征战进度：1关');}
   assert.deepEqual(saved(),before);await shot('campaign-self-footer-pagination');report.checks.push('Native non-leading owner footer is exactly征战进度：1关 across leader-only page, own-only page and empty page99; target remains2关 and SQL unchanged'+(cold?' after actual restart':''));
  }
  report.nativeErrors=await page.evaluate(()=>__detailErrors);assert.deepEqual(report.errors,[]);assert.deepEqual(report.nativeErrors,[]);assert.deepEqual(report.resources,[]);report.passed=true;
 }catch(error){report.passed=false;report.error=error.stack||String(error);report.nativeErrors=await page.evaluate(()=>globalThis.__detailErrors||[]).catch(()=>[]);process.exitCode=1;await shot('failure').catch(()=>{});}
 finally{await fs.writeFile(path.join(output,'report.json'),JSON.stringify(report,(_,v)=>typeof v==='bigint'?String(v):v,2));await browser.close();}
 console.log(JSON.stringify({output,passed:report.passed,checks:report.checks,error:report.error,nativeErrors:report.nativeErrors}));
}
main().catch(error=>{console.error(error);process.exitCode=1;});
