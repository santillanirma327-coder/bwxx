// Actual original daily-task and activity-box buttons, independent reward ledger and true cold restart.
'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path');
const {chromium,settings}=require('./browserRuntime.cjs');
async function main(){
 const rt=settings(),cold=process.argv.includes('--cold'),MAX=0xffffffff;
 assert.equal(rt.origin,'http://127.0.0.1:20570');assert.equal(process.env.WS_PORT,'20571');assert.ok(rt.dbFile.split(path.sep).includes('daily-reward-bounds'));
 const {Db}=await import('../src/db/db.ts'),{Repo}=await import('../src/db/repo.ts'),{Player}=await import('../src/game/player.ts'),{GameData}=await import('../src/data/configLoader.ts'),{createHero}=await import('../src/game/modules/hero.ts');
 const {getRechargeSave}=await import('../src/game/services/rechargeState.ts');
 const {resourceLabelOfItem,labelToAttr}=await import('../src/game/services/attrs.ts'),{decode,ByteReader}=await import('../src/net/codec.ts');
 const data=new GameData(path.join(__dirname,'../data/config')),recv=JSON.parse(await fs.readFile(path.join(__dirname,'../data/protocol/recv.json'))),send=JSON.parse(await fs.readFile(path.join(__dirname,'../data/protocol/send.json')));
 const output=path.join(rt.outputRoot,'daily-bounds-browser-'+Date.now()),fixtureFile=path.join(rt.outputRoot,'fixture.json');await fs.mkdir(output,{recursive:true});
 const dbCall=fn=>{const db=new Db(rt.dbFile);try{return fn(new Repo(db),db)}finally{db.close()}};
 const saved=cold?JSON.parse(await fs.readFile(fixtureFile,'utf8')):undefined;
 const role=saved?.role??dbCall(repo=>{
  assert.equal(repo.allRoles(1).length,0);const account='daily_bounds_'+Date.now(),a=repo.findOrCreateAccount({account,zoneId:1}),p=new Player(repo,repo.createRole({accountId:a.id,zoneId:1,name:'日常领奖验收',lev:180,career:0,sex:1,realm:1,gold:0}));
  p.set('hero',{heroes:[createHero(105010,1,1,1)],next_id:2,max_num:100,buy_count:0});p.set('formation',{pos:{1:1}});
  p.set('wallet',{res:{'-2':MAX,'-3':MAX},metadata:{keep:'daily-wallet'}});p.set('bag',{items:[],next_id:1000,metadata:{keep:'daily-bag'}});p.set('recharge',{...getRechargeSave(p),metadata:{keep:'daily-paid'}});
  const day=new Date(Date.now()+28800000).toISOString().slice(0,10),tasks=Object.fromEntries(data.records('daily_task_data','daily_task').map(r=>[r.task_id,{progress:r.value,status:r.task_id===10?1:2}]));
  p.set('dailyTask',{day,tasks,boxes:[],metadata:{keep:'daily-claims'}});
  const tiers=data.records('welfare_data','4');p.set('olGift',{loginTime:Math.floor(Date.now()/1000),lastTick:Math.floor(Date.now()/1000),onlineTime:tiers.reduce((n,r)=>n+r.ol_time,0),claimed:tiers.map(r=>r.id),version:2});assert.ok(p.flush(true));return{account,rid:p.rid};
 });
 const keys=['dailyTask','wallet','bag','recharge'],state=()=>dbCall(repo=>Object.fromEntries(keys.map(k=>[k,repo.loadModule(role.rid,k,undefined)])));
 const balance=s=>{const out={};for(const [k,n]of Object.entries(s.wallet.res))out['asset:'+k]=n;for(const i of s.bag.items)out['item:'+i.base_id]=(out['item:'+i.base_id]??0)+i.num;return out};
 const expected=(before,award)=>{const out=balance(before);for(const d of Object.values(award)){if(d.base_id===19)continue;const label=d.label==='item'?resourceLabelOfItem(d.base_id):d.label,key=label?'asset:'+labelToAttr(label):'item:'+d.base_id;out[key]=(out[key]??0)+d.num}return out};
 const report={cold,passed:false,checks:[],errors:[],nativeErrors:[],resources:[],packets:[],requests:[]},browser=await chromium.launch({headless:true});let page;
 async function until(check,msg){const end=Date.now()+120000;while(Date.now()<end){if(await check())return;await new Promise(r=>setTimeout(r,100))}throw Error(msg)}
 async function wait(start,cmd){let p;await until(()=>!!(p=report.packets.slice(start).find(p=>p.cmd===cmd)),'Missing '+cmd);return p.data}
 async function ask(cmd,args={}){const start=report.packets.length;await page.evaluate(({cmd,args})=>NetMgr.gInst().sendMsg(cmd,args),{cmd,args});return wait(start,cmd)}
 async function disconnect(){if(!page)return;report.nativeErrors.push(...await page.evaluate(()=>globalThis.__dailyErrors??[]));await page.close();page=undefined;await until(async()=>!(await(await fetch(rt.origin+'/health')).json()).online,'Socket cleanup')}
 async function login(){await disconnect();page=await browser.newPage({viewport:{width:900,height:1000}});page.setDefaultTimeout(120000);
  page.on('pageerror',e=>report.errors.push(e.stack||String(e)));page.on('requestfailed',r=>report.resources.push(r.url()));page.on('response',r=>{if(r.status()>=400)report.resources.push(r.url())});
  page.on('websocket',ws=>{assert.equal(new URL(ws.url()).port,'20571');for(const [event,schemas,target]of [['framereceived',recv,report.packets],['framesent',send,report.requests]])ws.on(event,frame=>{if(typeof frame.payload==='string')return;const b=Buffer.from(frame.payload),cmd=b.readUInt16LE(4);if(schemas[cmd])target.push({cmd,data:decode(schemas[cmd],new ByteReader(b.subarray(6)))})});});
  await page.goto(rt.origin+'/index.html');await page.waitForFunction(()=>globalThis.LoginCtrl?.gLoginCtrl?.m_sltPoy);await page.evaluate(a=>LoginCtrl.gInst().startLogin(a),role.account);await page.waitForFunction(()=>!!LoginCtrl.gInst().m_curSelectServerData);await page.evaluate(()=>LoginCtrl.gInst().connectServer());await page.waitForFunction(()=>!!RoleCtrl.gInst().getRoleInfo()&&AcvCtrl.gInst().taskDt?.length===16);
  await page.evaluate(()=>{globalThis.__dailyErrors=[];const n=NetMgr.gInst(),dispatch=n.dispatchEvent;n.dispatchEvent=function(){try{return dispatch.apply(this,arguments)}catch(e){__dailyErrors.push(e.stack||String(e));throw e}}});await page.waitForTimeout(3000);await ask(11102,{content:JSON.stringify({dailyBounds:1})});
 }
 const tidy=()=>page.evaluate(()=>ViewMgr.gInst().closeExceptPointView({[ViewConst.mainUpUi]:true}));
 async function open(){await tidy();await page.evaluate(()=>AcvCtrl.gInst().openAcvAct(0));await page.waitForFunction(()=>ViewMgr.gInst().getViewByName(ViewConst.achieveActUi)?.m_pageGroup?.[0]?.itemCltn?.length===16);await page.waitForTimeout(700)}
 async function click(kind,id){const pt=await page.evaluate(({kind,id})=>{const v=ViewMgr.gInst().getViewByName(ViewConst.achieveActUi).m_pageGroup[0];let button;if(kind==='task'){const i=v.itemCltn.source.findIndex(r=>r.taskId===id);v.itemList.validateNow();const renderer=v.itemList.getVirtualElementAt(i);button=renderer.cp3;if(!button?.visible)throw Error('Task claim button is not visible')}else button=v.upGroup.getChildByName('boxGroup'+(id-1));const b=button.getTransformedBounds(button.stage),c=document.querySelector('canvas').getBoundingClientRect();return{x:c.left+(b.x+b.width/2)*c.width/button.stage.stageWidth,y:c.top+(b.y+b.height/2)*c.height/button.stage.stageHeight}},{kind,id});await page.mouse.click(pt.x,pt.y)}
 async function shot(name){await page.waitForTimeout(800);await page.screenshot({path:path.join(output,name+'.png')})}
 async function claim(kind,id,success){await open();const cmd=kind==='task'?30503:30504,args=kind==='task'?{task_id:id}:{index:id},before=state(),start=report.packets.length,requests=report.requests.length;await click(kind,id);assert.equal((await wait(start,cmd)).res,success);await until(()=>report.requests.slice(requests).some(p=>p.cmd===cmd),'Original mouse request missing');assert.deepEqual(report.requests.slice(requests).find(p=>p.cmd===cmd).data,args);
  if(!success){assert.deepEqual(state(),before);assert.ok(!report.packets.slice(start).some(p=>[17021,12011].includes(p.cmd)));return;}
  const row=data.record('daily_task_data',kind==='task'?'daily_task':'task_preview',id),expect=expected(before,row.award);assert.deepEqual(balance(state()),expect);await wait(start,30501);const popup=await wait(start,17021),list=Object.values(row.award).map(d=>({base_id:d.base_id,num:d.num}));assert.deepEqual([...popup.list].sort((a,b)=>a.base_id-b.base_id),[...list].sort((a,b)=>a.base_id-b.base_id));await page.waitForFunction(list=>{const v=ViewMgr.gInst().getViewByName(ViewConst.backpackGetAwardTipsUi);return v?.visible&&v.itemDataGroup?.length===list.length&&v.index===list.length&&v.itemList.every(i=>i.visible)},list);await page.waitForTimeout(1500);await shot(kind+'-'+id+'-complete-reward');assert.ok(!state().bag.items.some(i=>i.base_id===19));assert.equal((await ask(30501)).active,100);
 }
 async function setResource(attr,n){const delta=n-(state().wallet.res[attr]??0);if(delta)await ask(10110,{cmd:'获得资源 '+attr+' '+delta});await ask(11102,{content:JSON.stringify({dailyBounds:1})});assert.equal(state().wallet.res[attr],n)}
 try{
  await login();
  if(cold){assert.deepEqual(state(),saved.state);assert.equal((await ask(30503,{task_id:10})).res,0);for(let id=1;id<=4;id++)assert.equal((await ask(30504,{index:id})).res,0);assert.deepEqual(state(),saved.state);await open();await shot('actual-restart-all-claimed');report.checks.push('True same-database restart preserves all five claims, exact balances, items and metadata; every duplicate refuses');}
  else{
   const paid=structuredClone(state().recharge);for(const [kind,id]of [['task',10],['box',1],['box',4]])await claim(kind,id,0);await shot('full-wallet-original-refusal');const denied=state();await page.waitForTimeout(26000);assert.deepEqual(state(),denied);report.checks.push('Three original mouse buttons refuse full wallets; no partial award, claim marker or reward packet, including 26 real background seconds');
   await setResource('-2',MAX-40000);await claim('task',10,1);assert.equal(state().wallet.res['-2'],MAX);report.checks.push('Original task10 retries its entire 40000-coin award exactly at uint32 maximum; activity remains derived from original claim markers');
   await setResource('-2',MAX-10000);await claim('box',1,0);await setResource('-3',MAX-20);await claim('box',1,1);assert.equal(state().wallet.res['-2'],MAX);assert.equal(state().wallet.res['-3'],MAX);report.checks.push('First box independently rejects full gold even after coin is freed; both original resources then arrive exactly together');
   for(const id of [2,3]){const row=data.record('daily_task_data','task_preview',id),gain=Object.values(row.award).find(d=>d.base_id===2).num;await setResource('-3',MAX-gain);await claim('box',id,1)}report.checks.push('Middle two original boxes deliver complete gold and physical rewards without bag activity items');
   await setResource('-2',MAX-50000);await claim('box',4,0);await setResource('-3',MAX-100);await claim('box',4,1);assert.equal(state().wallet.res['-2'],MAX);assert.equal(state().wallet.res['-3'],MAX);assert.deepEqual(state().recharge,paid);report.checks.push('Fourth box independently refuses full gold and retries complete mixed rewards; both wallets reach the exact limit and paid history stays unchanged');
   for(const [k,keep]of [['dailyTask','daily-claims'],['wallet','daily-wallet'],['bag','daily-bag']])assert.deepEqual(state()[k].metadata,{keep});await login();await open();await shot('normal-relogin-all-claimed');await disconnect();await fs.writeFile(fixtureFile,JSON.stringify({role,state:state()}));report.checks.push('Normal relogin retains all five claims, original items and every metadata field');
  }
  if(page)report.nativeErrors.push(...await page.evaluate(()=>__dailyErrors));assert.deepEqual(report.errors,[]);assert.deepEqual(report.nativeErrors,[]);assert.deepEqual(report.resources,[]);report.passed=true;
 }catch(error){report.failure=error.stack||String(error);process.exitCode=1;await page?.screenshot({path:path.join(output,'failure.png')}).catch(()=>{});}
 finally{await fs.writeFile(path.join(output,'report.json'),JSON.stringify(report,(_k,v)=>typeof v==='bigint'?String(v):v,2));await browser.close()}
 console.log(JSON.stringify({output,passed:report.passed,checks:report.checks,failure:report.failure}));
}
main().catch(error=>{console.error(error);process.exitCode=1});
