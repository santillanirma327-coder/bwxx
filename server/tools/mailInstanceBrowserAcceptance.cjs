// Per-copy mail equipment, original mailbox mouse controls and actual same-DB server restart.
const assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path');
const {chromium,settings}=require('./browserRuntime.cjs');
async function main(){
 const rt=settings(),cold=process.argv.includes('--cold');assert.equal(rt.origin,'http://127.0.0.1:20530');assert.equal(process.env.WS_PORT,'20531');assert.ok(rt.dbFile.split(path.sep).includes('mail-instance-rewards'));
 const {Db}=await import('../src/db/db.ts'),{Repo}=await import('../src/db/repo.ts'),{Player}=await import('../src/game/player.ts'),{createHero}=await import('../src/game/modules/hero.ts');
 const {decode,ByteReader}=await import('../src/net/codec.ts'),recv=JSON.parse(await fs.readFile(path.join(__dirname,'../data/protocol/recv.json')));
 const output=path.join(rt.outputRoot,'mail-instance-browser-'+Date.now()),fixtureFile=path.join(rt.outputRoot,'fixture.json');await fs.mkdir(output,{recursive:true});
 const dbCall=fn=>{const db=new Db(rt.dbFile);try{return fn(new Repo(db),db)}finally{db.close()}};
 const saved=cold?JSON.parse(await fs.readFile(fixtureFile,'utf8')):undefined;
 const role=saved?.role??dbCall(repo=>{
  assert.equal(repo.allRoles(1).length,0);const account='mail_instance_'+Date.now(),a=repo.findOrCreateAccount({account,zoneId:1}),p=new Player(repo,repo.createRole({accountId:a.id,zoneId:1,name:'邮件装备验收',lev:180,career:0,sex:1,realm:1,gold:0}));
  p.set('hero',{heroes:[createHero(105010,1,100,6)],next_id:2,max_num:100,buy_count:0});p.set('formation',{pos:{1:1}});
  const protectedItems=[{id:1000,base_id:5008010,num:1,bind:1,lev:7,exattr:[],metadata:{keep:'old-level'}},{id:1001,base_id:11105010,num:4,bind:1},{id:1002,base_id:11105010,num:1,bind:1,lev:7,exattr:[{type:2,target:0,value:7,desc:'旧神兵'}],metadata:{keep:'old-weapon'}}];
  p.set('bag',{items:structuredClone(protectedItems),next_id:1003,metadata:{keep:'bag'}});p.set('wallet',{res:{'-3':500},metadata:{keep:'wallet'}});assert.ok(p.flush(true));
  const attr=(type,value,desc='')=>({type,target:0,value,desc});
  const batchItems=[{base_id:5008010,quantity:2,bind:1,exattr:[attr(2,8,'原装备强化')]},{base_id:4000201,quantity:2,bind:0,exattr:[attr(7,3),attr(8,12),attr(17,1),attr(20,100001)]},{base_id:6005010,quantity:1,bind:0,exattr:[attr(3,3),attr(4,2),attr(11,7)]},{base_id:9030010,quantity:1,bind:1,exattr:[attr(34,1012,'原锦囊技能')]},{base_id:100030,quantity:2,bind:0}];
  const add=(title,attach)=>repo.addMail({rid:p.rid,title,content:'原装备/绑定/词条完整保留',sender:'系统',items:JSON.stringify(attach),created_at:Math.floor(Date.now()/1000),expire_at:Math.floor(Date.now()/1000)+86400});
  const bad=add('冲突等级附件',{items:[{base_id:11105010,quantity:1,lev:9,exattr:[attr(2,10)]}]}),batch=add('多类装备附件',{assets:[{type:-3,val:25}],items:batchItems}),single=add('强化神兵附件',{assets:[{type:-3,val:50}],items:[{base_id:11105010,quantity:1,bind:0,exattr:[attr(2,10,'原神兵强化')]}]}),plain=add('普通未读邮件',[]);
  return{account,rid:p.rid,bad,batch,single,plain,protectedItems,batchItems};
 });
 const state=()=>dbCall(repo=>({wallet:repo.loadModule(role.rid,'wallet',undefined),bag:repo.loadModule(role.rid,'bag',undefined),hero:repo.loadModule(role.rid,'hero',undefined),recharge:repo.loadModule(role.rid,'recharge',undefined),mails:repo.listMails(role.rid).map(m=>({...m}))}));
 const report={cold,passed:false,checks:[],errors:[],resources:[],packets:[]},browser=await chromium.launch({headless:true});let page;
 async function until(check,message){const end=Date.now()+120000;while(Date.now()<end){if(await check())return;await new Promise(r=>setTimeout(r,100))}throw Error(message)}
 async function wait(start,cmd){let p;await until(()=>!!(p=report.packets.slice(start).find(p=>p.cmd===cmd)),'Missing '+cmd);return p.data}
 async function ask(cmd,args={}){const start=report.packets.length;await page.evaluate(({cmd,args})=>{if(cmd===16004)args.id=EmailCtrl.gInst().mailDat.list.find(m=>m.id.dataNum===args.id).id;NetMgr.gInst().sendMsg(cmd,args)},{cmd,args});return wait(start,cmd)}
 const noReward=start=>assert.ok(!report.packets.slice(start).some(p=>[16005,17021,17000,12011].includes(p.cmd)));
 async function login(){
  if(page){await page.close();await until(async()=>!(await(await fetch(rt.origin+'/health')).json()).online,'Owning socket remains online')}
  page=await browser.newPage({viewport:{width:900,height:1000}});page.setDefaultTimeout(120000);page.on('pageerror',e=>report.errors.push(e.stack||String(e)));page.on('requestfailed',r=>report.resources.push(r.url()));page.on('response',r=>{if(r.status()>=400)report.resources.push(r.url())});
  page.on('websocket',ws=>{assert.equal(new URL(ws.url()).port,'20531');ws.on('framereceived',frame=>{if(typeof frame.payload==='string')return;const b=Buffer.from(frame.payload),cmd=b.readUInt16LE(4);if(recv[cmd])report.packets.push({cmd,data:decode(recv[cmd],new ByteReader(b.subarray(6)))})});});
  await page.goto(rt.origin+'/index.html');await page.waitForFunction(()=>globalThis.LoginCtrl?.gLoginCtrl?.m_sltPoy);await page.evaluate(a=>LoginCtrl.gInst().startLogin(a),role.account);await page.waitForFunction(()=>!!LoginCtrl.gInst().m_curSelectServerData);await page.evaluate(()=>LoginCtrl.gInst().connectServer());await page.waitForFunction(()=>!!RoleCtrl.gInst().getRoleInfo()&&HangupCtrl.gInst().m_curStageId>0);await page.waitForTimeout(3000);
 }
 async function open(){await page.evaluate(()=>{ViewMgr.gInst().closeExceptPointView({[ViewConst.mainUpUi]:true});EmailCtrl.gInst().openElUi()});await page.waitForFunction(()=>ViewMgr.gInst().getViewByName(ViewConst.emailUi)?.cp9?.numChildren>0);await page.waitForTimeout(600)}
 async function click(view,key,title){await page.waitForTimeout(500);const pt=await page.evaluate(({view,key,title})=>{let button;if(title){const list=ViewMgr.gInst().getViewByName(ViewConst.emailUi).cp9;for(let i=0;i<list.numChildren;i++)if(list.getChildAt(i).data.sub===title)button=list.getChildAt(i).cp0;}else button=ViewMgr.gInst().getViewByName(ViewConst[view])[key];if(!button)throw Error('Original mailbox button absent');const b=button.getTransformedBounds(button.stage),c=document.querySelector('canvas').getBoundingClientRect();return{x:c.left+(b.x+b.width/2)*c.width/button.stage.stageWidth,y:c.top+(b.y+b.height/2)*c.height/button.stage.stageHeight}},{view,key,title});await page.mouse.click(pt.x,pt.y)}
 async function shot(name){await page.waitForTimeout(2500);await page.screenshot({path:path.join(output,name+'.png')})}
 async function nativeInventory(expected){
  await page.waitForFunction(items=>items.every(i=>{const v=BackpackCtrl.gInst().GetItemById(i.id);return v?.quantity===i.num&&v.lev===(i.lev??0)&&(i.exattr??[]).every(a=>BackpackCtrl.gInst().getExattrVByK(v.exattr,a.type)===a.value)}),expected);
  const actual=await page.evaluate(items=>items.map(i=>{const v=BackpackCtrl.gInst().GetItemById(i.id);return{id:v.id,base_id:v.base_id,bind:v.bind,quantity:v.quantity,lev:v.lev,exattr:v.exattr}}),expected);
  // Check complete metadata fields as well as native value helpers.
  for(let i=0;i<expected.length;i++){assert.equal(actual[i].bind,expected[i].bind);for(const a of expected[i].exattr??[])assert.deepEqual(actual[i].exattr.find(b=>b.type===a.type),a);}
 }
 try{await login();
  if(cold){assert.deepEqual(state(),saved.state);await nativeInventory(saved.state.bag.items);await open();let start=report.packets.length;assert.equal((await ask(16007)).error_code,1);noReward(start);assert.deepEqual(state(),saved.state);await shot('actual-restart-complete-equipment');report.checks.push('Actual same-database restart restores every independent equipment ID, bind, level, complete exattr, equipped weapon, metadata and source mail; batch replay grants nothing');
  }else{
   await open();let before=state(),start=report.packets.length;assert.equal((await ask(16004,{id:role.bad})).code,0);assert.deepEqual(state(),before);noReward(start);
   start=report.packets.length;await click(null,null,'强化神兵附件');assert.equal((await wait(start,16002)).code,1);await page.waitForFunction(()=>ViewMgr.gInst().getViewByName(ViewConst.emailInfoUi)?.cp18?.visible);start=report.packets.length;await click('emailInfoUi','cp18');assert.equal((await wait(start,16004)).code,1);await wait(start,17021);
   const single=state(),weapon=single.bag.items.find(i=>i.id===1003);assert.equal(weapon.base_id,11105010);assert.equal(weapon.lev,10);assert.equal(weapon.bind,0);assert.equal(weapon.num,1);assert.deepEqual(weapon.exattr,[{type:2,target:0,value:10,desc:'原神兵强化'}]);assert.deepEqual(single.bag.items.slice(0,3),role.protectedItems);assert.equal(single.wallet.res['-3'],550);await nativeInventory(single.bag.items);await shot('single-original-equipped-attributes');
   report.checks.push('Original single-claim mouse button grants a distinct unbound level-ten weapon with exact exattr and fifty gold; same-base untrained stack and old trained weapon remain untouched');
   await open();before=state();start=report.packets.length;await click('emailUi','cp6');assert.equal((await wait(start,16007)).error_code,2);assert.deepEqual(state(),before);noReward(start);await shot('batch-level-conflict-rolled-back');
   report.checks.push('Original batch mouse button rolls back all earlier multi-copy rewards when a later source level conflicts; no IDs, gold or claim markers escape');
   dbCall((_repo,db)=>db.run('UPDATE mail SET items=? WHERE id=?',JSON.stringify({items:[{base_id:11105010,quantity:1,bind:1,lev:6}]}),role.bad));
   await open();start=report.packets.length;await click('emailUi','cp6');assert.equal((await wait(start,16007)).error_code,1);await wait(start,17021);await wait(start,16000);
   const after=state(),fresh=after.bag.items.filter(i=>i.id>=1004);assert.equal(after.wallet.res['-3'],575);assert.equal(after.bag.items.length,12);assert.deepEqual(after.bag.items.slice(0,3),role.protectedItems);
   for(const reward of role.batchItems){const copies=fresh.filter(i=>i.base_id===reward.base_id);assert.equal(copies.reduce((n,i)=>n+i.num,0),reward.quantity);if(reward.exattr){assert.equal(copies.length,reward.quantity);for(const i of copies){assert.equal(i.num,1);assert.equal(i.bind,reward.bind);assert.deepEqual(i.exattr,reward.exattr);}}}
   const repaired=fresh.find(i=>i.base_id===11105010);assert.equal(repaired.lev,6);assert.deepEqual(repaired.exattr,[{type:2,target:0,value:6,desc:''}]);await nativeInventory(after.bag.items);await shot('batch-all-independent-original-attributes');
   assert.deepEqual(after.bag.metadata,{keep:'bag'});assert.deepEqual(after.wallet.metadata,{keep:'wallet'});assert.equal(after.recharge?.total_paid??0,0);assert.equal(after.mails.find(m=>m.id===role.plain).status,0);
   report.checks.push('Original batch button grants two separate trained ordinary items, two unbound cultivated jades, complete seal and jinnang properties, plain fragments and repaired level-six weapon, with native inventory matching every field');
   assert.equal((await ask(20020,{hero_id:1,item_id:1003})).res,1);assert.equal(state().hero.heroes[0].weapon_list[0].id,1003);assert.equal(state().hero.heroes[0].weapon_list[0].lev,10);await nativeInventory(state().bag.items);
   report.checks.push('The newly mailed level-ten exclusive weapon passes the actual original weapon equip protocol and remains the same bag instance with full native attributes');
   const stable=state();start=report.packets.length;assert.equal((await ask(16007)).error_code,1);noReward(start);assert.deepEqual(state(),stable);await login();assert.deepEqual(state(),stable);await nativeInventory(stable.bag.items);await open();await shot('relogin-exact-instances');await fs.writeFile(fixtureFile,JSON.stringify({role,state:stable}));report.checks.push('Replay and native relogin preserve exact inventory, equipped level, original mail JSON, claim times, protected metadata and zero paid progress');
  }
  assert.deepEqual(report.errors,[]);assert.deepEqual(report.resources,[]);report.passed=true;
 }catch(error){report.failure=error.stack||String(error);process.exitCode=1;await page?.screenshot({path:path.join(output,'failure.png')}).catch(()=>{});}
 finally{await fs.writeFile(path.join(output,'report.json'),JSON.stringify(report,(_k,v)=>typeof v==='bigint'?String(v):v,2));await browser.close()}
 console.log(JSON.stringify({output,passed:report.passed,checks:report.checks,failure:report.failure}));
}
main().catch(error=>{console.error(error);process.exitCode=1});
