// Dedicated uint32 friendship-point boundary; real original one-key buttons and same-DB cold login.
const assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path');
const {chromium,settings}=require('./browserRuntime.cjs');
async function main(){
 const rt=settings(),cold=process.argv.includes('--cold'),stamp=Date.now(),max=0xffffffff;
 assert.equal(rt.origin,'http://127.0.0.1:19560');assert.equal(process.env.WS_PORT,'19561');assert.ok(rt.dbFile.replaceAll('\\','/').includes('/runtime-verification/friend-points/'));
 const {Db}=await import('../src/db/db.ts'),{Repo}=await import('../src/db/repo.ts'),{Player}=await import('../src/game/player.ts');
 const {createHero}=await import('../src/game/modules/hero.ts'),{decode,ByteReader}=await import('../src/net/codec.ts');
 const recv=JSON.parse(await fs.readFile(path.join(__dirname,'../data/protocol/recv.json'))),output=path.join(rt.outputRoot,'friend-points-browser-'+stamp),fixtureFile=path.join(rt.outputRoot,'fixture-'+path.basename(rt.dbFile,'.db')+'.json');await fs.mkdir(output,{recursive:true});
 const dbCall=fn=>{const db=new Db(rt.dbFile);try{return fn(new Repo(db),db);}finally{db.close();}};
 let fixture;
 if(cold||process.argv.includes('--resume'))fixture=JSON.parse(await fs.readFile(fixtureFile));
 else fixture=dbCall(repo=>{
  assert.equal(repo.allRoles(1).length,0,'Use an empty dedicated database');
  const roles=[0,1,2].map(i=>{const account='friend_points_'+stamp+'_'+i,a=repo.findOrCreateAccount({account,zoneId:1}),p=new Player(repo,repo.createRole({accountId:a.id,zoneId:1,name:['领点','赠点甲','赠点乙'][i]+String(stamp).slice(-5),lev:200,career:1,sex:1,realm:1,gold:0}));
   p.set('hero',{heroes:[createHero(105010,10,40,6)],next_id:11,max_num:100,buy_count:0});p.set('formation',{pos:{1:10}});p.set('wallet',{res:{'-26':i?0:max-10}});assert.equal(p.flush(true),true);return{account,rid:p.rid,name:p.name};});
  const node=(friends,given=[],inbox=[])=>({friends,blocked:[],requests:[],given,accepted:[],inbox,signature:'',givenTotal:given.length});
  const [a,b,c]=roles,day=new Date(Date.now()+8*3600000).toISOString().slice(0,10);
  repo.setGlobal('friend:1',JSON.stringify({day,users:{[a.rid]:node([b.rid,c.rid],[b.rid,c.rid],[b.rid]),[b.rid]:node([a.rid],[a.rid]),[c.rid]:node([a.rid])}}));return{owner:a,first:b,next:c};
 });await fs.writeFile(fixtureFile,JSON.stringify(fixture));
 const report={origin:rt.origin,cold,dbFile:rt.dbFile,fixture,checks:[],packets:[],errors:[],resources:[],nativeErrors:[]},browser=await chromium.launch({headless:true,args:['--disable-background-timer-throttling','--disable-renderer-backgrounding']}),pages=[];
 const saved=()=>dbCall((repo,db)=>({graph:repo.getGlobal('friend:1'),wallet:db.all('SELECT * FROM role_module WHERE rid=? AND module=?',fixture.owner.rid,'wallet')}));
 const graph=()=>JSON.parse(saved().graph),wallet=()=>dbCall(repo=>repo.loadModule(fixture.owner.rid,'wallet',{}).res['-26']);
 async function login(role,key){
  const page=await browser.newPage({viewport:{width:900,height:1000}});pages.push(page);page.on('pageerror',e=>report.errors.push(e.stack||e.message));page.on('requestfailed',r=>report.resources.push(r.url()));page.on('response',r=>{if(r.status()>=400)report.resources.push(r.url());});
  page.on('websocket',ws=>{assert.equal(new URL(ws.url()).port,'19561');ws.on('framereceived',f=>{if(typeof f.payload==='string')return;const b=Buffer.from(f.payload),cmd=b.readUInt16LE(4);if([11801,11812,11813,11814,12011].includes(cmd)&&recv[cmd])report.packets.push({key,cmd,data:decode(recv[cmd],new ByteReader(b.subarray(6)))});});});
  await page.goto(rt.origin+'/index.html');await page.waitForFunction(()=>globalThis.LoginCtrl?.gLoginCtrl?.m_sltPoy);await page.evaluate(a=>LoginCtrl.gInst().startLogin(a),role.account);await page.waitForFunction(()=>!!LoginCtrl.gInst().m_curSelectServerData);await page.evaluate(()=>LoginCtrl.gInst().connectServer());await page.waitForFunction(()=>!!RoleCtrl.gInst().getRoleInfo()&&HangupCtrl.gInst().m_curStageId>0);
  await page.evaluate(()=>{globalThis.__pointErrors=[];globalThis.__pointTips=[];const mgr=ViewMgr.gInst(),tips=mgr.showTips;mgr.showTips=function(text){__pointTips.push(text);return tips.apply(this,arguments);};const n=NetMgr.gInst(),dispatch=n.dispatchEvent;n.dispatchEvent=function(){try{return dispatch.apply(this,arguments);}catch(e){__pointErrors.push(e.stack||String(e));throw e;}};});return page;
 }
 async function wait(start,cmd,key='owner'){for(let i=0;i<400;i++){const p=report.packets.slice(start).find(p=>p.cmd===cmd&&p.key===key);if(p)return p.data;await new Promise(r=>setTimeout(r,30));}throw Error('Missing '+cmd+' '+key);}
 async function open(page){await page.evaluate(()=>{ViewMgr.gInst().closeExceptPointView({[ViewConst.mainUpUi]:true});FriendCtrl.gInst().openFriendFunc();});await page.waitForFunction(()=>{function find(o){if(o instanceof FriendUi)return o;for(let i=0;i<(o?.numChildren||0);i++){const v=find(o.getChildAt(i));if(v)return v;}}globalThis.__pointUi=find(ViewMgr.gInst().getViewByName(ViewConst.friendSystemUi));return !!__pointUi?.cp3?.stage&&__pointUi.listCol.length>0;});await page.waitForTimeout(700);}
 async function click(page){const p=await page.evaluate(()=>{const o=__pointUi.cp3,b=o.getTransformedBounds(o.stage),c=document.querySelector('canvas').getBoundingClientRect();return{x:c.left+(b.x+b.width/2)*c.width/o.stage.stageWidth,y:c.top+(b.y+b.height/2)*c.height/o.stage.stageHeight};});assert.ok(p.x>0&&p.x<900&&p.y>0&&p.y<1000);await page.mouse.click(p.x,p.y);}
 const shot=(page,name)=>page.screenshot({path:path.join(output,name+'.png')});
 try{
  const owner=await login(fixture.owner,'owner');await open(owner);
  if(!cold){
   assert.equal(wallet(),max-10);let start=report.packets.length;await click(owner);assert.equal((await wait(start,11813)).res,1);await owner.waitForFunction(max=>RoleCtrl.gInst().getRoleInfo().energy===max&&__pointUi.cp4.text===String(max),max);assert.equal(wallet(),max);assert.deepEqual(graph().users[fixture.owner.rid].accepted,[fixture.first.rid]);await shot(owner,'01-exact-ceiling');
   const before=saved();start=report.packets.length;await owner.evaluate(rid=>{const c=FriendCtrl.gInst(),row=c.friend_list.find(r=>r.id.dataNum===rid);c.send11813Msg([row]);},fixture.first.rid);assert.equal((await wait(start,11813)).res,0);assert.deepEqual(saved(),before);report.checks.push('Actual original one-key mouse claims exactly10 to4294967295;12011 and native balance agree with SQLite, duplicate claim rejects');
   const peer=await login(fixture.next,'peer');await open(peer);start=report.packets.length;await click(peer);assert.equal((await wait(start,11812,'peer')).res,1);await wait(start,11814);await owner.waitForFunction(rid=>FriendCtrl.gInst().friend_list.find(r=>r.id.dataNum===rid)?.energy_accept_status===2,fixture.next.rid);report.checks.push('Second original client actually clicks gift; owner receives11814 and pending status2 for the new real friend');
  }else {assert.equal(wallet(),max);assert.deepEqual(graph().users[fixture.owner.rid].accepted,[fixture.first.rid]);assert.ok(graph().users[fixture.owner.rid].inbox.includes(fixture.next.rid));await owner.waitForFunction(max=>RoleCtrl.gInst().getRoleInfo().energy===max&&__pointUi.cp4.text===String(max),max);report.checks.push('Actual same-database restart restores exact uint32 balance, one claimed friend and the other pending gift');}
  await owner.waitForFunction(rid=>FriendCtrl.gInst().friend_list.find(r=>r.id.dataNum===rid)?.energy_accept_status===2,fixture.next.rid);
  const before=saved(),start=report.packets.length;await click(owner);const refused=await wait(start,11813);assert.equal(refused.res,0);assert.equal(refused.code,1001041);assert.equal(refused.energy_accept_count,1);assert.deepEqual(refused.ids,[]);await owner.waitForFunction(()=>__pointTips.at(-1)==='超出上限',null,{timeout:15000});await owner.waitForTimeout(400);assert.deepEqual(saved(),before);assert.equal(report.packets.slice(start).some(p=>p.key==='owner'&&p.cmd===12011),false);assert.equal(await owner.evaluate(rid=>FriendCtrl.gInst().friend_list.find(r=>r.id.dataNum===rid).energy_accept_status,fixture.next.rid),2);await shot(owner,cold?'03-cold-overflow-keeps-gift':'02-overflow-keeps-gift');report.checks.push('Actual original one-key mouse rejects overflow with original超出上限 tip, without successful12011, graph/wallet changes or consuming pending gift; existing count1 and status2 remain'+(cold?' after actual restart':''));
  for(const page of pages)report.nativeErrors.push(...await page.evaluate(()=>__pointErrors));assert.deepEqual(report.errors,[]);assert.deepEqual(report.resources,[]);assert.deepEqual(report.nativeErrors,[]);report.passed=true;
 }catch(error){report.passed=false;report.error=error.stack||String(error);process.exitCode=1;for(let i=0;i<pages.length;i++)await shot(pages[i],'failure-'+i).catch(()=>{});}
 finally{await fs.writeFile(path.join(output,'report.json'),JSON.stringify(report,(_,v)=>typeof v==='bigint'?String(v):v,2));await browser.close();}console.log(JSON.stringify({output,passed:report.passed,checks:report.checks,error:report.error}));
}
main().catch(error=>{console.error(error);process.exitCode=1;});
