const assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path');
const {chromium,settings}=require('./browserRuntime.cjs');
async function main(){
 const rt=settings(),cold=process.argv.includes('--cold'),stamp=Date.now();
 assert.ok(rt.dbFile.replaceAll('\\','/').includes('/runtime-verification/rank-query/'));
 assert.equal(new URL(rt.origin).hostname,'127.0.0.1');assert.equal(new URL(rt.origin).port,'19510');assert.equal(process.env.WS_PORT,'19511');
 assert.equal(process.env.OPEN_TIME,'0');
 const {Db}=await import('../src/db/db.ts'),{Repo}=await import('../src/db/repo.ts'),{Player}=await import('../src/game/player.ts');
 const {createHero}=await import('../src/game/modules/hero.ts'),{computeFightCapacity}=await import('../src/game/modules/role.ts');
 const {nextYanshanReset}=await import('../src/game/services/yanshanRules.ts');
 const {RES_ATTR}=await import('../src/game/services/attrs.ts');
 const {GUILD_POST,postToClient}=await import('../src/game/services/guildState.ts');
 const {getDungeonSave}=await import('../src/game/services/dungeonState.ts');
 const {getRgmanSave}=await import('../src/game/modules/rgman.ts');
 const {previewPlayer}=await import('../src/game/services/previewPlayer.ts'),{GameData}=await import('../src/data/configLoader.ts'),{decode,ByteReader}=await import('../src/net/codec.ts');
 const gameData=new GameData('data/config'),recv=JSON.parse(await fs.readFile(path.join(__dirname,'../data/protocol/recv.json')));
 const output=path.join(rt.outputRoot,'rank-query-browser-'+stamp),fixtureFile=path.join(rt.outputRoot,'fixture.json');await fs.mkdir(output,{recursive:true});
 const dbCall=fn=>{const db=new Db(rt.dbFile);try{return fn(new Repo(db),db);}finally{db.close();}};
 let fixture;
 if(cold||process.argv.includes('--resume'))fixture=JSON.parse(await fs.readFile(fixtureFile));
 else fixture=dbCall(repo=>{
  const roles=['查询','榜首','外区'].map((label,i)=>{
   const zone=i===2?2:1,account='rank_query_'+stamp+'_'+i,a=repo.findOrCreateAccount({account,zoneId:zone});
   const p=new Player(repo,repo.createRole({accountId:a.id,zoneId:zone,name:label+String(stamp).slice(-5),lev:200,career:1,sex:1,realm:1,gold:0}));
   const hero=createHero(105010,10,[10,40,80][i],10);hero.stage=[0,2,4][i];
   p.set('hero',{heroes:[hero],next_id:11,max_num:100,buy_count:0});p.set('formation',{pos:{1:10}});
   const stage=[12,30,50][i];p.set('hangup',{cur_id:stage,passCount:stage-1,last_time:Math.floor(stamp/1000),reward_ids:[],free_used:0,buy_used:0});
   const dungeon=getDungeonSave(p);dungeon.trial.best=stage;
   for(const [j,type] of [21,22,23,24].entries()){const best=[[12,15,8,21],[30,42,18,55],[80,90,100,110]][i][j],id=(type+87)*10000+best;dungeon.his[id]={dungeon_id:id,count:1,first_time:1,is_pass_award:1};}
   p.markDirty('dungeon');
   getRgmanSave(p,Math.floor(stamp/1000)).hard_pass=stage;p.markDirty('rgman');
   const round={cond:{},stars:{},passed:{},firstGot:{},starClaimed:[],passClaimed:0};
   for(let b=1;b<=10;b++){round.stars[b]=b<=i+1?3:0;if(b<=i+1){round.cond[b]=[1,1,1];round.passed[b]=1;round.firstGot[b]=1;}}
   p.set('yanshan',{difficulty:i,rounds:{[i]:round},teams:[],perfect:0,notice:0,needReset:0,opened:1,nextReset:nextYanshanReset(Math.floor(stamp/1000))});
   p.set('wallet',{res:{[RES_ATTR.coin]:100000000,[RES_ATTR.gold]:10000,[RES_ATTR.hero_exp]:100000000}});
   p.set('look',{cur:{title:0,frame:10000000,head:i?100002:100001,figure:0,bubble:20000001},owned:{title:[],frame:[10000000],head:[100001,100002],figure:[],bubble:[20000001]},expire:{title:{},frame:{},head:{},figure:{},bubble:{}}});p.flush(true);
   return{account,rid:p.rid,name:p.name};
  });
  const guild={id:8100001,name:'验收军团'+String(stamp).slice(-5)};
  for(const [id,name,members,leader] of [[guild.id,guild.name,roles.slice(0,2),roles[1]],[8100002,'外区军团',roles.slice(2),roles[2]]]){
   const now=Math.floor(stamp/1000);
   repo.saveGuild({id,name,lev:1,exp:0,board:'',banner:'',flagId:1,joinType:0,joinLev:18,leaderId:leader.rid,createTime:now,
    members:Object.fromEntries(members.map(p=>[p.rid,{rid:p.rid,post:p===leader?GUILD_POST.leader:GUILD_POST.member,value:0,dailyValue:0,enterTime:now,lastLogin:now}])),applies:[],skills:{},logs:[]});
   for(const p of members)repo.updateRoleFields(p.rid,{guild_id:id,guild_name:name,guild_job:postToClient(p===leader?GUILD_POST.leader:GUILD_POST.member)});
  }
  return{owner:roles[0],target:roles[1],foreign:roles[2],guild};
 });
 await fs.writeFile(fixtureFile,JSON.stringify(fixture));
 const report={origin:rt.origin,cold,fixture,checks:[],packets:[],errors:[],nativeErrors:[],resources:[]},browser=await chromium.launch({headless:true,args:['--disable-background-timer-throttling','--disable-renderer-backgrounding']}),pages=[];
 async function login(role,key){
  const page=await browser.newPage({viewport:{width:900,height:1000}});pages.push(page);
  page.on('pageerror',e=>report.errors.push(e.stack||e.message));page.on('requestfailed',r=>report.resources.push({url:r.url(),error:r.failure()?.errorText}));page.on('response',r=>{if(r.status()>=400)report.resources.push({url:r.url(),status:r.status()});});
  page.on('websocket',ws=>{assert.equal(new URL(ws.url()).port,'19511');ws.on('framereceived',f=>{if(typeof f.payload==='string')return;const b=Buffer.from(f.payload),cmd=b.readUInt16LE(4);if([15001,15006,12064,20004,14105].includes(cmd)&&recv[cmd])report.packets.push({key,cmd,data:decode(recv[cmd],new ByteReader(b.subarray(6)))});});});
  await page.goto(rt.origin+'/index.html');await page.waitForFunction(()=>globalThis.LoginCtrl?.gLoginCtrl?.m_sltPoy);await page.evaluate(a=>LoginCtrl.gInst().startLogin(a),role.account);await page.waitForFunction(()=>!!LoginCtrl.gInst().m_curSelectServerData);await page.evaluate(()=>LoginCtrl.gInst().connectServer());await page.waitForFunction(()=>!!RoleCtrl.gInst().getRoleInfo()&&HangupCtrl.gInst().m_curStageId>0);
  await page.evaluate(()=>{globalThis.__rankErrors=[];const n=NetMgr.gInst(),dispatch=n.dispatchEvent;n.dispatchEvent=function(){try{return dispatch.apply(this,arguments);}catch(e){__rankErrors.push(e.stack||String(e));throw e;}};ViewMgr.gInst().closeExceptPointView({[ViewConst.mainUpUi]:true});});
  await page.waitForFunction(()=>!!RankCtrl.gInst().getCurlModel().getRankDataByType(2),null,{timeout:90000});return page;
 }
 async function wait(start,cmd,key='owner',match=()=>true){for(let i=0;i<300;i++){const p=report.packets.slice(start).find(p=>p.cmd===cmd&&p.key===key&&match(p.data));if(p)return p.data;await new Promise(r=>setTimeout(r,40));}throw Error('Missing '+cmd+' '+key);}
 async function query(page,type=2){const start=report.packets.length;await page.evaluate(type=>RankCtrl.gInst().send15001(type,1,50),type);return wait(start,15001,'owner',data=>data.type===type);}
 async function click(page,view,cp){await page.waitForTimeout(250);const point=await page.evaluate(({view,cp})=>{const v=ViewMgr.gInst().getViewByName(ViewConst[view]),o=cp.split('.').reduce((value,key)=>value?.[key],v);if(!o?.visible||!o.stage)throw Error('Missing visible '+view+'.'+cp);const b=o.getTransformedBounds(o.stage),c=document.querySelector('canvas').getBoundingClientRect();return{x:c.left+(b.x+b.width*(cp.startsWith('rankGroup')?.25:.5))*c.width/o.stage.stageWidth,y:c.top+(b.y+b.height*(cp.startsWith('rankGroup')?.2:.5))*c.height/o.stage.stageHeight};},{view,cp});report.lastClick={view,cp,point};await page.mouse.click(point.x,point.y);}
 async function open(page){await page.evaluate(()=>RankCtrl.gInst().showRankMainView());await page.waitForFunction(()=>!!ViewMgr.gInst().getViewByName(ViewConst.rankUi)?.rankGroup5);await page.waitForTimeout(700);}
 const shot=async(page,name)=>{await page.waitForTimeout(700);return page.screenshot({path:path.join(output,name+'.png')});};
 async function fast(page,key){
  await page.evaluate(()=>{ViewMgr.gInst().closeExceptPointView({[ViewConst.mainUpUi]:true});HangupCtrl.gInst().openQuickView();});
  await page.waitForFunction(()=>ViewMgr.gInst().getViewByName(ViewConst.hgQuickUi)?.visible&&ViewMgr.gInst().getViewByName(ViewConst.hgQuickUi)?.quickBtnGroup?.visible);
  const start=report.packets.length;await click(page,'hgQuickUi','quickBtnGroup');assert.equal((await wait(start,14105,key)).res,1);
  await page.waitForTimeout(750);await page.evaluate(()=>ViewMgr.gInst().closeExceptPointView({[ViewConst.mainUpUi]:true}));
 }
 const quickState=()=>dbCall(repo=>({owner:repo.loadModule(fixture.owner.rid,'quickActivity',undefined),target:repo.loadModule(fixture.target.rid,'quickActivity',undefined),
  season:JSON.parse(repo.getGlobal('quickActivity:season:1')||'null'),ownerGold:Number(repo.loadModule(fixture.owner.rid,'wallet',{}).res?.[RES_ATTR.gold]??0),targetGold:Number(repo.loadModule(fixture.target.rid,'wallet',{}).res?.[RES_ATTR.gold]??0)}));
 const saved=()=>dbCall((repo,db)=>({modules:db.all('SELECT * FROM role_module WHERE rid IN (?,?) ORDER BY rid,module',fixture.target.rid,fixture.foreign.rid),globals:db.all('SELECT * FROM global_kv ORDER BY k')}));
 const targetFc=()=>dbCall(repo=>computeFightCapacity(previewPlayer(new Player(repo,repo.getRole(fixture.target.rid))),gameData));
 const guildPower=()=>dbCall(repo=>[fixture.owner.rid,fixture.target.rid].reduce((sum,rid)=>sum+computeFightCapacity(previewPlayer(new Player(repo,repo.getRole(rid))),gameData),0));
 async function guildView(page,label){
  const power=guildPower(),before=saved(),packet=await query(page,6);
  assert.equal(packet.total,1);assert.equal(Number(packet.list[0].id),fixture.guild.id);assert.equal(Number(packet.list[0].role_id),fixture.target.rid);
  assert.equal(Number(packet.list[0].val1),power);assert.equal(packet.list[0].val3,2);assert.equal(packet.self_rank,1);assert.equal(Number(packet.self_val1),power);assert.equal(packet.desc,fixture.guild.name);
  await page.evaluate(()=>ViewMgr.gInst().closeExceptPointView({[ViewConst.mainUpUi]:true}));await open(page);await click(page,'rankUi','rankGroup4');
  await page.waitForFunction(({rid,power})=>{const v=ViewMgr.gInst().getViewByName(ViewConst.rankGuildUi);return v?.visible&&v.first_data?.role_id?.dataNum===rid&&Number(v.myFightLab?.text)===power&&v.fightLab?.text==='总战力：'+power;},{rid:fixture.target.rid,power});
  const ui=await page.evaluate(()=>{const v=ViewMgr.gInst().getViewByName(ViewConst.rankGuildUi);return{guild:v.guildNameLab.text,leader:v.guildLeaderLab.text,level:v.levelLab.text,members:v.personNumLab.text,power:v.fightLab.text,selfGuild:v.myGuildNameLab.text,selfPower:Number(v.myFightLab.text),rank:Number(v.myRankLab.text)};});
  assert.equal(ui.guild,fixture.guild.name);assert.equal(ui.leader,'团长：'+fixture.target.name);assert.equal(ui.level,'等级：1');assert.equal(ui.members,'成员：2/'+packet.list[0].val4);
  assert.equal(ui.power,'总战力：'+power);assert.equal(ui.selfGuild,fixture.guild.name);assert.equal(ui.selfPower,power);assert.equal(ui.rank,1);assert.deepEqual(saved(),before);
  report.guild??={};report.guild[label]={packet,ui};await shot(page,label+'-native-guild-rank');
  await page.evaluate(()=>ViewMgr.gInst().closeExceptPointView({[ViewConst.mainUpUi]:true}));return power;
 }
 try{
  const owner=await login(fixture.owner,'owner'),before=saved(),fc=targetFc();
  let rank=await query(owner);assert.equal(rank.total,2);assert.equal(Number(rank.list[0].id),fixture.target.rid);assert.equal(Number(rank.list[0].val1),fc);assert.equal(rank.list[0].looks.find(l=>l.key===1).val,100002);
  for(const type of [3,4,5,6,7,10,18,20,21,22,23,24,25,26])await query(owner,type);
  assert.deepEqual(saved(),before);report.checks.push('Original15001 boards leave offline target/foreign SQL and globals unchanged; local FC ranks exact real same-zone players with saved avatar and same-team power');
  const emptyTypes=[8,9,11,12,13,14,15,16,17,19];
  for(const type of emptyTypes){const empty=await query(owner,type);assert.equal(empty.total,0);assert.deepEqual(empty.list,[]);assert.equal(empty.self_rank,0);assert.equal(Number(empty.self_val1),0);assert.equal(empty.is_worship,1);}
  const worship=()=>dbCall((repo,db)=>db.get("SELECT * FROM role_module WHERE rid=? AND module='rankWorship'",fixture.owner.rid));
  assert.equal(worship(),undefined,'read-only rank queries must not create the owner worship save');
  const malformedWorship=JSON.stringify({day:'9999-12-31',types:null});
  dbCall((repo,db)=>db.run('INSERT INTO role_module(rid,module,data,updated_at) VALUES(?,?,?,?)',fixture.owner.rid,'rankWorship',malformedWorship,0));
  try{const empty=await query(owner,19);assert.equal(empty.total,0);assert.deepEqual(empty.list,[]);assert.equal(empty.is_worship,1);assert.equal(worship().data,malformedWorship);}
  finally{dbCall((repo,db)=>db.run("DELETE FROM role_module WHERE rid=? AND module='rankWorship'",fixture.owner.rid));}
  assert.equal(worship(),undefined);assert.deepEqual(saved(),before);
  report.checks.push('Original15001 unimplemented enum boards return empty non-worship packets; malformed unrelated SQL worship state is ignored without rewriting it and is restored before normal boards');
  const campaign=await query(owner,3);assert.equal(campaign.total,2);assert.equal(Number(campaign.list[0].id),fixture.target.rid);assert.equal(Number(campaign.list[0].val1),30);assert.equal(Number(campaign.self_val1),12);assert.equal(campaign.desc,'12关');
  await open(owner);await click(owner,'rankUi','rankGroup1');
  await owner.waitForFunction(rid=>ViewMgr.gInst().getViewByName(ViewConst.rankCampaginUi)?.first_data?.role_id?.dataNum===rid,fixture.target.rid);
  report.campaign=await owner.evaluate(()=>{const v=ViewMgr.gInst().getViewByName(ViewConst.rankCampaginUi);return{name:v.nameLab.text,progress:v.progressLab.text,self:v.myProgressLab.text};});
  assert.equal(report.campaign.name,fixture.target.name);assert.equal(report.campaign.progress,'30关');assert.equal(report.campaign.self,'征战进度：12关');await shot(owner,'00-native-campaign-detail');assert.deepEqual(saved(),before);
  report.checks.push('Original campaign-rank mouse entry shows the same-zone leader at stage30 and the owner at stage12, including after a real service restart');
  await owner.evaluate(()=>ViewMgr.gInst().closeExceptPointView({[ViewConst.mainUpUi]:true}));
  const trial=await query(owner,5);assert.equal(trial.total,2);assert.equal(Number(trial.list[0].role_id),fixture.target.rid);assert.equal(Number(trial.list[0].val1),30);
  assert.equal(trial.self_rank,2);assert.equal(Number(trial.self_val1),12);assert.equal(trial.desc,'');
  await open(owner);await click(owner,'rankUi','rankGroup3');
  await owner.waitForFunction(rid=>{const v=ViewMgr.gInst().getViewByName(ViewConst.rankEndlessTrailUi);return v?.visible&&v.first_data?.role_id?.dataNum===rid&&v.myProgressLab?.text==='12层'&&v.listCollection?.length===1;},fixture.target.rid);
  report.trial=await owner.evaluate(()=>{const v=ViewMgr.gInst().getViewByName(ViewConst.rankEndlessTrailUi);return{name:v.nameLab.text,progress:v.progressLab.text,self:v.myProgressLab.text,rank:Number(v.myRankLab.text),total:v.listCollection.length+1};});
  assert.equal(report.trial.name,fixture.target.name);assert.equal(report.trial.progress,'已通关:30');assert.equal(report.trial.self,'12层');assert.equal(report.trial.rank,2);
  await shot(owner,'00-native-trial-detail');assert.deepEqual(saved(),before);
  report.checks.push('Original trial-rank mouse button renders independently preseeded same-zone leader30 and owner12 with exact own rank2, while preserving offline SQL and original empty desc after warm and actual cold restart');
  await owner.evaluate(()=>ViewMgr.gInst().closeExceptPointView({[ViewConst.mainUpUi]:true}));
  const hard=await query(owner,25);assert.equal(hard.total,2);assert.equal(Number(hard.list[0].role_id),fixture.target.rid);assert.equal(Number(hard.list[0].val1),30);
  assert.equal(hard.self_rank,2);assert.equal(Number(hard.self_val1),12);assert.equal(hard.desc,'');assert.equal(hard.is_worship,1);
  await owner.evaluate(()=>DailyDungeonCtrl.gInst().openRunManUi(0,true,1));
  await owner.waitForFunction(()=>{const v=ViewMgr.gInst().getViewByName(ViewConst.runningManUi);return v?.visible&&v._isHard===1&&v._zjInfo?.type===1&&v.lookLab?.visible;});
  const hardStart=report.packets.length;await click(owner,'runningManUi','lookLab');await wait(hardStart,15001,'owner',data=>data.type===25&&data.num===50);
  await owner.waitForFunction(rid=>{const v=ViewMgr.gInst().getViewByName(ViewConst.rankRunningManUi);return v?.visible&&v.first_data?.role_id?.dataNum===rid&&v.cp4?.text==='12层'&&v.listCol?.length===1;},fixture.target.rid);
  report.hard=await owner.evaluate(()=>{const v=ViewMgr.gInst().getViewByName(ViewConst.rankRunningManUi);return{name:v.cp2.text,progress:v.cp3.text,self:v.cp4.text,rank:Number(v.cp5.text),title:v.cp11.text,mode:RgManCtrl.gInst().rkHdType,total:v.listCol.length+1};});
  assert.equal(report.hard.name,fixture.target.name);assert.equal(report.hard.progress,'已通关:30');assert.equal(report.hard.self,'12层');assert.equal(report.hard.rank,2);assert.equal(report.hard.mode,1);
  await shot(owner,'00-native-hard-tower-rank');assert.deepEqual(saved(),before);
  report.checks.push('Original hard-tower panel details mouse link requests type25 and renders preseeded same-zone leader30 and owner12/rank2 with non-worship and empty desc preserved after warm and actual cold restart');
  await owner.evaluate(()=>ViewMgr.gInst().closeExceptPointView({[ViewConst.mainUpUi]:true}));
  report.countries=[];
  for(const [i,type] of [21,22,23,24].entries()){
   const own=[12,15,8,21][i],best=[30,42,18,55][i],title=['大魏之路排行榜','蜀汉之路排行榜','东吴之路排行榜','群雄之路排行榜'][i];
   const country=await query(owner,type);assert.equal(country.total,2);assert.equal(Number(country.list[0].role_id),fixture.target.rid);assert.equal(Number(country.list[0].val1),best);
   assert.equal(country.self_rank,2);assert.equal(Number(country.self_val1),own);assert.equal(country.desc,'');assert.equal(country.is_worship,1);
   await owner.evaluate(rm=>DailyDungeonCtrl.gInst().openRunManUi(rm,true,0),i+1);
   await owner.waitForFunction(rm=>{const v=ViewMgr.gInst().getViewByName(ViewConst.runningManUi);return v?.visible&&DailyDungeonCtrl.gInst().RmType===rm&&DailyDungeonCtrl.gInst().s11004Data?.type===rm+7&&v.lookLab?.visible;},i+1);
   const countryStart=report.packets.length;await click(owner,'runningManUi','lookLab');await wait(countryStart,15001,'owner',data=>data.type===type&&data.num===50);
   await owner.waitForFunction(({rid,own,title})=>{const v=ViewMgr.gInst().getViewByName(ViewConst.rankRunningManUi);return v?.visible&&v.first_data?.role_id?.dataNum===rid&&v.cp4?.text===own+'层'&&v.cp11?.text===title&&v.listCol?.length===1;},{rid:fixture.target.rid,own,title});
   const rendered=await owner.evaluate(()=>{const v=ViewMgr.gInst().getViewByName(ViewConst.rankRunningManUi);return{name:v.cp2.text,progress:v.cp3.text,self:v.cp4.text,rank:Number(v.cp5.text),title:v.cp11.text,total:v.listCol.length+1};});
   assert.equal(rendered.name,fixture.target.name);assert.equal(rendered.progress,'已通关:'+best);assert.equal(rendered.rank,2);assert.equal(rendered.title,title);report.countries.push({type,...rendered});
   await shot(owner,'00-native-country-'+type+'-rank');assert.deepEqual(saved(),before);
   await owner.evaluate(()=>ViewMgr.gInst().closeExceptPointView({[ViewConst.mainUpUi]:true}));
  }
  report.checks.push('Four actual country-panel details mouse links request their own type21..24 and render distinct preseeded leaders30/42/18/55 and own12/15/8/21 with exact rank2, titles, non-worship and unchanged offline SQL after warm and actual cold restart');
  const flame=await query(owner,26);assert.equal(flame.total,2);assert.equal(Number(flame.list[0].id),fixture.target.rid);assert.equal(Number(flame.list[0].val1),1);assert.equal(flame.list[0].val2,6);assert.equal(flame.self_rank,2);assert.equal(Number(flame.self_val1),0);assert.equal(flame.self_val2,3);
  await owner.evaluate(()=>YsyjCtrl.gInst().opMain());
  await owner.waitForFunction(()=>ViewMgr.gInst().getViewByName(ViewConst.ysyjui)?.cp14?.visible&&ViewMgr.gInst().getViewByName(ViewConst.ysyjui)?.visible);
  const flameStart=report.packets.length;await click(owner,'ysyjui','cp14');await wait(flameStart,15001,'owner',data=>data.type===26);
  await owner.waitForFunction(()=>{const v=ViewMgr.gInst().getViewByName(ViewConst.faRankUi);return v?.visible&&v.cp3.text==='难度0  3星'&&v.listCol?.length===2;});
  report.flame=await owner.evaluate(()=>{const v=ViewMgr.gInst().getViewByName(ViewConst.faRankUi),first=v.listCol.getItemAt(0);return{self:v.cp3.text,total:v.listCol.length,first:{name:first.name,difficulty:Number(first.val1.dataNum),stars:first.val2}};});
  assert.equal(report.flame.first.name,fixture.target.name);assert.equal(report.flame.first.difficulty,1);assert.equal(report.flame.first.stars,6);await shot(owner,'00-native-flame-rank');assert.deepEqual(saved(),before);
  report.checks.push('Original flame-panel rank mouse button renders same-zone offline leader difficulty1/6stars and owner difficulty0/3stars with exact self rank, including after service restart');
  const initialGuildPower=await guildView(owner,'00');report.checks.push('Original main-rank guild mouse button renders exact SQL member power sum, leader, two members and own guild while excluding the foreign-zone guild after warm or real cold login');
  await owner.evaluate(()=>ViewMgr.gInst().closeExceptPointView({[ViewConst.mainUpUi]:true}));
  await open(owner);await shot(owner,'01-native-rank-main');report.main=await owner.evaluate(()=>{const v=ViewMgr.gInst().getViewByName(ViewConst.rankUi),m=RankCtrl.gInst().getCurlModel(),r=m.getRankDataByType(2),b=v.rankGroup5.getTransformedBounds(v.stage);return{modelTypes:Object.keys(m.rankDataDic),fc:RankConst.RankType.fc,data:r&&{type:r.type,length:r.list.length,name:r.list[0]?.name,id:r.list[0]?.role_id?.dataNum},label:v.rankGroup5.getChildByName('infoGroup').getChildByName('name').text,bounds:{x:b.x,y:b.y,width:b.width,height:b.height}};});await click(owner,'rankUi','rankGroup5');
  await owner.waitForFunction(rid=>ViewMgr.gInst().getViewByName(ViewConst.rankFcUi)?.first_data?.role_id?.dataNum===rid,fixture.target.rid,{timeout:10000});await owner.waitForTimeout(700);await shot(owner,'02-native-power-detail');
  const rendered=await owner.evaluate(()=>{const v=ViewMgr.gInst().getViewByName(ViewConst.rankFcUi);return{name:v.nameLab.text,power:Number(v.powerLabel.text),items:v.listCollection.length};});assert.equal(rendered.name,fixture.target.name);assert.equal(rendered.power,fc);assert.equal(rendered.items,1);
  let start=report.packets.length;await click(owner,'rankFcUi','item');const detail=await wait(start,12064);assert.equal(Number(detail.rid),fixture.target.rid);assert.equal(detail.fc,fc);await owner.waitForFunction(rid=>ViewMgr.gInst().getViewByName(ViewConst.roleInfoUi)?.roleData?.id?.dataNum===rid,fixture.target.rid);await shot(owner,'03-native-rank-avatar-profile');assert.deepEqual(saved(),before);
  report.checks.push('Real main-rank mouse button opens populated FC view; actual portrait click queries exact12064 and agrees with visible name power and saved avatar');
  if(!cold){
   const target=await login(fixture.target,'target'),gold=quickState();await fast(owner,'owner');await fast(target,'target');await fast(target,'target');
   const quick=quickState();assert.equal(quick.owner.times,1);assert.equal(quick.target.times,2);assert.equal(quick.ownerGold,gold.ownerGold);assert.equal(quick.targetGold,gold.targetGold-50);
   report.checks.push('Actual original quick-button mouse clicks record owner1 and target2 participation, with exact free/free/50gold costs before ranking');
   await query(owner);start=report.packets.length;await target.evaluate(()=>NetMgr.gInst().sendMsg(20004,{id:10}));const upgrade=await wait(start,20004,'target');assert.equal(upgrade.res,1);assert.equal(upgrade.lev,41);
   rank=await query(owner);const grown=Number(rank.list.find(r=>Number(r.id)===fixture.target.rid).val1);assert.ok(grown>fc);assert.equal(grown,targetFc());fixture.grownFc=grown;await fs.writeFile(fixtureFile,JSON.stringify(fixture));
   await owner.evaluate(()=>{ViewMgr.gInst().closeExceptPointView({[ViewConst.mainUpUi]:true});RankCtrl.gInst().showRankView(RankConst.RankType.fc);});await owner.waitForFunction(value=>Number(ViewMgr.gInst().getViewByName(ViewConst.rankFcUi)?.powerLabel?.text)===value,grown);await shot(owner,'04-live-grown-power');
   report.checks.push('Second original client real20004 upgrade charges and saves level41; immediate query inside30seconds refreshes online FC and visible rank without waiting for old cache');
   const grownGuildPower=await guildView(owner,'04');assert.ok(grownGuildPower>initialGuildPower);assert.equal(grownGuildPower-initialGuildPower,grown-fc);
   report.checks.push('Actual leader20004 growth immediately updates original guild rank by the exact same power delta without changing offline ranking SQL');
  }else{assert.ok(fixture.grownFc);assert.equal(fc,fixture.grownFc);report.checks.push('Actual service restart and cold original login retain level41 saved power, same-zone order and exact native profile');}
  const quickBefore=quickState();assert.equal(quickBefore.owner.times,1);assert.equal(quickBefore.target.times,2);assert.equal(quickBefore.season.scores[fixture.owner.rid],1);assert.equal(quickBefore.season.scores[fixture.target.rid],2);
  const quickRank=await query(owner,10);assert.equal(quickRank.total,2);assert.equal(Number(quickRank.list[0].id),fixture.target.rid);assert.equal(Number(quickRank.list[0].val1),2);assert.equal(quickRank.self_rank,2);assert.equal(Number(quickRank.self_val1),1);
  await owner.evaluate(()=>{ViewMgr.gInst().closeExceptPointView({[ViewConst.mainUpUi]:true});DesenoActivityCtrl.gInst().openDesenoActivityUi(7);});
  await owner.waitForFunction(()=>ViewMgr.gInst().getViewByName(ViewConst.desenoActivityUi)?.m_pageGroup[7]?.rankBtn?.visible);
  const quickStart=report.packets.length;await click(owner,'desenoActivityUi','m_pageGroup.7.rankBtn');await wait(quickStart,15001,'owner',data=>data.type===10);
  await owner.waitForFunction(rid=>{const v=ViewMgr.gInst().getViewByName(ViewConst.rankQuickUi);return v?.visible&&v.listCollection?.length===1&&v.first_data?.role_id?.dataNum===rid&&Number(v.myRankLab.text)===2&&Number(v.myScoreLab.text)===1;},fixture.target.rid);
  report.quick=await owner.evaluate(()=>{const v=ViewMgr.gInst().getViewByName(ViewConst.rankQuickUi);return{total:v.listCollection.length+1,first:{name:v.nameLab.text,times:Number(v.first_data.val1.dataNum),label:v.scoreLab.text},self:{rank:Number(v.myRankLab.text),times:Number(v.myScoreLab.text)}};});
  assert.equal(report.quick.first.name,fixture.target.name);assert.equal(report.quick.first.times,2);assert.equal(report.quick.first.label,'速战次数：2');await shot(owner,'05-native-quick-rank');assert.deepEqual(quickState(),quickBefore);
  report.checks.push('Original quick-activity rank mouse button renders persisted target2/owner1 participation with exact own rank and leaves personal/global SQL unchanged after warm and real cold restart');
  for(const page of pages)report.nativeErrors.push(...await page.evaluate(()=>__rankErrors));assert.deepEqual(report.errors,[]);assert.deepEqual(report.nativeErrors,[]);assert.deepEqual(report.resources,[]);report.passed=true;
 }catch(e){report.passed=false;report.error=e.stack||String(e);process.exitCode=1;for(let i=0;i<pages.length;i++){report.nativeErrors.push(...await pages[i].evaluate(()=>globalThis.__rankErrors||[]).catch(()=>[]));await shot(pages[i],'failure-'+i).catch(()=>{});}}
 finally{await fs.writeFile(path.join(output,'report.json'),JSON.stringify(report,(_,v)=>typeof v==='bigint'?String(v):v,2));await browser.close();}
 console.log(JSON.stringify({output,passed:report.passed,checks:report.checks,error:report.error}));
}
main().catch(e=>{console.error(e);process.exitCode=1;});
