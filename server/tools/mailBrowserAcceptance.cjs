// Isolated native mailbox read, claim, batch-claim, delete and relogin acceptance.
const assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path');
const {chromium,settings}=require('./browserRuntime.cjs');
async function main(){
 const rt=settings(),cold=process.argv.includes('--cold');assert.equal(rt.origin,'http://127.0.0.1:20510');assert.equal(process.env.WS_PORT,'20511');assert.ok(rt.dbFile.split(path.sep).includes('mail-native-regression'));
 const {Db}=await import('../src/db/db.ts'),{Repo}=await import('../src/db/repo.ts'),{Player}=await import('../src/game/player.ts'),{createHero}=await import('../src/game/modules/hero.ts');
 const {decode,ByteReader}=await import('../src/net/codec.ts');const stamp=Date.now(),root=rt.outputRoot,output=path.join(root,'mail-browser-'+stamp),dbFile=rt.dbFile;await fs.mkdir(output,{recursive:true});
 const fixtureFile=path.join(root,'original-mail-fixture.json'),saved=cold?JSON.parse(await fs.readFile(fixtureFile,'utf8')):undefined;
 const report={isolatedFixture:true,cold,account:saved?.account??'mail_native_'+stamp,rid:saved?.rid,mailIds:saved?.mailIds,checks:[],errors:[],failedRequests:[]};
 const withRepo=fn=>{const db=new Db(dbFile);try{return fn(new Repo(db));}finally{db.close();}};
 if(!cold)withRepo(repo=>{const a=repo.findOrCreateAccount({account:report.account,zoneId:1}),p=new Player(repo,repo.createRole({accountId:a.id,zoneId:1,name:'邮件'+String(stamp).slice(-5),lev:100,career:0,sex:1,realm:0,gold:1000}));report.rid=p.rid;
  p.set('hero',{heroes:[createHero(101010,1,100,1)],next_id:2,max_num:100,buy_count:0});p.set('formation',{pos:{'1':1}});p.set('wallet',{res:{'-26':0,'-2':0}});assert.equal(p.flush(true),true);
  report.mailIds=[0,1,2,3].map(i=>repo.addMail({rid:p.rid,title:['单领邮件','一键邮件甲','一键邮件乙','无附件邮件'][i],content:'本地隔离验收邮件',sender:'系统',items:JSON.stringify(i===3?[]:{assets:[],items:[{base_id:i===1?4:10,bind:1,quantity:i===1?200:10}]}),created_at:Math.floor(Date.now()/1000),expire_at:Math.floor(Date.now()/1000)+86400}));
 });
 const durable=()=>withRepo(repo=>({wallet:repo.loadModule(report.rid,'wallet',{}),mails:repo.listMails(report.rid).map(m=>({...m}))}));
 const recv=JSON.parse(await fs.readFile(path.join(__dirname,'../data/protocol/recv.json'))),packets=[];
 const browser=await chromium.launch({channel:'msedge',headless:true,args:['--disable-background-timer-throttling','--disable-renderer-backgrounding']}),page=await browser.newPage({viewport:{width:900,height:1000}});page.setDefaultTimeout(120000);
 page.on('pageerror',e=>report.errors.push(e.stack||e.message));page.on('requestfailed',r=>report.failedRequests.push(r.url()));page.on('response',r=>{if(r.status()>=400)report.failedRequests.push(r.url());});
 page.on('websocket',ws=>ws.on('framereceived',f=>{if(typeof f.payload==='string')return;const b=Buffer.from(f.payload),cmd=b.readUInt16LE(4);if(recv[cmd])packets.push({cmd,data:decode(recv[cmd],new ByteReader(b.subarray(6)))});}));
 const wait=async(start,cmd)=>{const until=Date.now()+20000;while(Date.now()<until){const p=packets.slice(start).find(p=>p.cmd===cmd);if(p)return p.data;await page.waitForTimeout(40);}throw Error('Missing response '+cmd);};
 const native=async(cmd,fn,args)=>{const start=packets.length;await page.evaluate(fn,args);return wait(start,cmd);};
 const login=async()=>{await page.goto(rt.origin+'/index.html');await page.waitForFunction(()=>globalThis.LoginCtrl?.gLoginCtrl?.m_sltPoy);await page.evaluate(a=>LoginCtrl.gInst().startLogin(a),report.account);await page.waitForFunction(()=>!!LoginCtrl.gInst().m_curSelectServerData);await page.evaluate(()=>LoginCtrl.gInst().connectServer());await page.waitForFunction(()=>!!RoleCtrl.gInst().getRoleInfo()&&HangupCtrl.gInst().m_curStageId>0);await page.waitForTimeout(700);await page.evaluate(()=>ViewMgr.gInst().closeExceptPointView({[ViewConst.mainUpUi]:true}));};
 const open=async()=>{await page.evaluate(()=>EmailCtrl.gInst().openElUi());await page.waitForFunction(()=>ViewMgr.gInst().getViewByName(ViewConst.emailUi)?.cp9?.numChildren>0);await page.waitForTimeout(400);};
 const closePopups=async()=>{await page.waitForTimeout(1200);await page.evaluate(()=>ViewMgr.gInst().closeExceptPointView({[ViewConst.mainUpUi]:true,[ViewConst.emailUi]:true}));await page.waitForTimeout(500);};
 try{
  await login();if(!cold){await open();const read=await native(16002,()=>{const list=ViewMgr.gInst().getViewByName(ViewConst.emailUi).cp9;for(let i=0;i<list.numChildren;i++){const r=list.getChildAt(i);if(r.data.sub==='单领邮件'){r.cp0.dispatchEventWith(egret.TouchEvent.TOUCH_TAP,true);return;}}throw Error('Single mail row absent');});
  assert.equal(read.code,1);assert.equal(durable().wallet.res['-26'],0);assert.equal(durable().mails.find(m=>m.id===report.mailIds[0]).status,1);
  await page.waitForFunction(()=>ViewMgr.gInst().getViewByName(ViewConst.emailInfoUi)?.cp18?.visible);await page.waitForTimeout(500);await page.screenshot({path:path.join(output,'01-read-unclaimed.png')});
  assert.equal((await native(16004,()=>ViewMgr.gInst().getViewByName(ViewConst.emailInfoUi).cp18.dispatchEventWith(egret.TouchEvent.TOUCH_TAP,true))).code,1);
  await page.waitForFunction(()=>RoleCtrl.gInst().getRoleInfo().energy===10&&EmailCtrl.gInst().mailDat.list.find(m=>m.sub==='单领邮件').fjStatus===1);
  await closePopups();await page.screenshot({path:path.join(output,'02-single-claimed.png')});report.checks.push('Native mail row opens and marks read without reward; single-claim button adds exactly 10 friendship points and marks the attachment claimed');
  const start=packets.length;assert.equal((await native(16007,()=>ViewMgr.gInst().getViewByName(ViewConst.emailUi).cp6.dispatchEventWith(egret.TouchEvent.TOUCH_TAP,true))).error_code,1);
  const refreshed=await wait(start,16000);assert.equal(refreshed.sign,0);assert.equal(refreshed.mails.filter(m=>m.items.length&&m.attach_status===0).length,0);
  await page.waitForFunction(()=>RoleCtrl.gInst().getRoleInfo().energy===20&&RoleCtrl.gInst().getRoleInfo().coin===200);
  let state=durable();assert.equal(state.wallet.res['-26'],20);assert.equal(state.wallet.res['-2'],200);assert.equal(state.mails.find(m=>m.id===report.mailIds[3]).status,0);
  await closePopups();await page.screenshot({path:path.join(output,'03-batch-claimed.png')});
  assert.equal((await native(16007,()=>EmailCtrl.gInst().send16007())).error_code,1);assert.deepEqual(durable(),state);
  report.checks.push('Real one-key button returns native success code 1 and triggers full refresh; exactly 200 coins and 10 more friendship points; plain unread mail remains unread and repeat cannot grant twice');
  assert.equal((await native(16001,()=>ViewMgr.gInst().getViewByName(ViewConst.emailUi).cp5.dispatchEventWith(egret.TouchEvent.TOUCH_TAP,true))).code,1);
  await page.waitForFunction(()=>EmailCtrl.gInst().mailDat.list.length===1);assert.equal(durable().mails.length,1);assert.equal(durable().mails[0].id,report.mailIds[3]);
  await login();await open();assert.equal(await page.evaluate(()=>EmailCtrl.gInst().mailDat.list.length),1);assert.equal(await page.evaluate(()=>RoleCtrl.gInst().getRoleInfo().energy),20);assert.equal(await page.evaluate(()=>RoleCtrl.gInst().getRoleInfo().coin),200);
  await page.screenshot({path:path.join(output,'04-relogin-deleted.png')});report.checks.push('Real delete-read button removes only the three claimed mails; unread plain mail and exact balances survive native relogin');
  await fs.writeFile(fixtureFile,JSON.stringify({account:report.account,rid:report.rid,mailIds:report.mailIds,state:durable()}));
  }else{assert.deepEqual(durable(),saved.state);await open();assert.equal(await page.evaluate(()=>EmailCtrl.gInst().mailDat.list.length),1);assert.equal(await page.evaluate(()=>RoleCtrl.gInst().getRoleInfo().energy),20);assert.equal(await page.evaluate(()=>RoleCtrl.gInst().getRoleInfo().coin),200);assert.equal((await native(16007,()=>EmailCtrl.gInst().send16007())).error_code,1);assert.deepEqual(durable(),saved.state);await page.screenshot({path:path.join(output,'actual-restart-mail.png')});report.checks.push('Actual same-database server restart preserves original mailbox deletion, unread text mail and exact rewards without batch replay');}
  assert.deepEqual(report.errors,[]);assert.deepEqual(report.failedRequests,[]);report.passed=true;
 }catch(e){report.passed=false;report.failure=e.stack||String(e);process.exitCode=1;await page.screenshot({path:path.join(output,'failure.png')}).catch(()=>{});
 }finally{await fs.writeFile(path.join(output,'report.json'),JSON.stringify(report,null,2));await fs.writeFile(path.join(output,'packets.json'),JSON.stringify(packets,(_,v)=>typeof v==='bigint'?String(v):v,2));await browser.close();console.log(JSON.stringify({output,...report},null,2));}
}
main().catch(e=>{console.error(e);process.exitCode=1;});
