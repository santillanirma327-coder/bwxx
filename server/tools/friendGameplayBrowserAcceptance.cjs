// Current natural day, isolated original friendships and actual same-database restart.
const assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path');
const {chromium,settings}=require('./browserRuntime.cjs');
async function main(){
  const rt=settings(),cold=process.argv.includes('--cold');assert.equal(rt.origin,'http://127.0.0.1:20840');assert.equal(process.env.WS_PORT,'20841');assert.ok(rt.dbFile.replaceAll('\\','/').includes('/runtime-verification/friend-gameplay/'));
  const {Db}=await import('../src/db/db.ts'),{Repo}=await import('../src/db/repo.ts'),{Player}=await import('../src/game/player.ts');
  const {createHero}=await import('../src/game/modules/hero.ts'),{decode,ByteReader}=await import('../src/net/codec.ts');
  const stamp=Date.now(),output=path.join(rt.outputRoot,'friend-gameplay-browser-'+stamp),dbFile=rt.dbFile,fixtureFile=path.join(rt.outputRoot,'fixture.json');const saved=cold?JSON.parse(await fs.readFile(fixtureFile)):undefined;
  await fs.mkdir(output,{recursive:true});
  const report={isolatedFixture:true,dbFile,checks:[],errors:[],failedRequests:[]};
  const json=v=>JSON.stringify(v,(_,v)=>typeof v==='bigint'?String(v):v,2);
  const withRepo=fn=>{const db=new Db(dbFile);try{return fn(new Repo(db));}finally{db.close();}};
  const roles=saved?.roles??withRepo(repo=>[0,1].map(i=>{
    const account='friend_native_'+stamp+'_'+i,a=repo.findOrCreateAccount({account,zoneId:1});
    const p=new Player(repo,repo.createRole({accountId:a.id,zoneId:1,name:'交友'+String(stamp).slice(-5)+i,lev:100,career:0,sex:1,realm:0,gold:0}));
    p.set('hero',{heroes:[createHero(101010,1,100,1)],next_id:2,max_num:100,buy_count:0});
    p.set('formation',{pos:{'3':1}});p.set('wallet',{res:{'-26':0}});assert.equal(p.flush(true),true);
    return {account,rid:p.rid,name:p.name};
  }));report.roles=roles;
  const durable=()=>withRepo(repo=>({graph:JSON.parse(repo.getGlobal('friend:1')||'{}'),players:roles.map(r=>({wallet:repo.loadModule(r.rid,'wallet',{}),daily:repo.loadModule(r.rid,'dailyTask',{})}))}));
  const schemas=JSON.parse(await fs.readFile(path.join(__dirname,'../data/protocol/recv.json')));
  const browser=await chromium.launch({headless:true,args:['--disable-background-timer-throttling','--disable-renderer-backgrounding']});
  const clients=[];
  async function client(role){
    const page=await browser.newPage({viewport:{width:900,height:1000}}),packets=[];
    page.on('pageerror',e=>report.errors.push(e.stack||e.message));
    page.on('requestfailed',r=>report.failedRequests.push({url:r.url(),error:r.failure()?.errorText}));
    page.on('response',r=>{if(r.status()>=400)report.failedRequests.push({url:r.url(),status:r.status()});});
    page.on('websocket',ws=>ws.on('framereceived',f=>{if(typeof f.payload==='string')return;const b=Buffer.from(f.payload),cmd=b.readUInt16LE(4);if(schemas[cmd])packets.push({cmd,data:decode(schemas[cmd],new ByteReader(b.subarray(6)))});}));
    const wait=async(start,cmd)=>{const until=Date.now()+20000;while(Date.now()<until){const p=packets.slice(start).find(p=>p.cmd===cmd);if(p)return p.data;await page.waitForTimeout(40);}throw Error('Missing response '+cmd);};
    const native=async(cmd,fn,args)=>{const start=packets.length;await page.evaluate(fn,args);return wait(start,cmd);};
    const ask=(cmd,payload={})=>native(cmd,({cmd,payload})=>NetMgr.gInst().sendMsg(cmd,payload),{cmd,payload});
    const login=async()=>{await page.goto(rt.origin+'/index.html');await page.waitForFunction(()=>globalThis.LoginCtrl?.gLoginCtrl?.m_sltPoy);
      await page.evaluate(a=>LoginCtrl.gInst().startLogin(a),role.account);await page.waitForFunction(()=>!!LoginCtrl.gInst().m_curSelectServerData);
      await page.evaluate(()=>LoginCtrl.gInst().connectServer());await page.waitForFunction(()=>!!RoleCtrl.gInst().getRoleInfo()&&HangupCtrl.gInst().m_curStageId>0);
      await ask(11801);};
    const open=async()=>{await page.evaluate(()=>{ViewMgr.gInst().closeExceptPointView({[ViewConst.mainUpUi]:true});FriendCtrl.gInst().openFriendFunc();});
      await page.waitForFunction(()=>{const root=ViewMgr.gInst().getViewByName(ViewConst.friendSystemUi);function find(o){if(o instanceof FriendUi)return o;for(let i=0;i<(o?.numChildren||0);i++){const v=find(o.getChildAt(i));if(v)return v;}}const found=find(root);if(found)globalThis.__friendNativeUi=found;return !!found;});await page.waitForTimeout(800);};
    const tap=async()=>{const p=await page.evaluate(()=>{const o=__friendNativeUi.cp3,b=o.getTransformedBounds(o.stage),c=document.querySelector('canvas').getBoundingClientRect();return{x:c.left+(b.x+b.width/2)*c.width/o.stage.stageWidth,y:c.top+(b.y+b.height/2)*c.height/o.stage.stageHeight}});await page.mouse.click(p.x,p.y);};
    return {page,packets,wait,native,ask,login,open,tap};
  }
  try{
    clients.push(await client(roles[0]),await client(roles[1]));const [a,b]=clients;await a.login();await b.login();
    if(cold){
      for(const c of[a,b]){await c.ask(11102,{content:JSON.stringify({music:true,sound:true,rfScale:1})});const listed=await c.ask(11801);assert.equal(listed.list.length,0);assert.equal(listed.energy_give_count,1);assert.equal(listed.energy_accept_count,1);assert.equal((await c.ask(12501)).achieve_list.find(r=>r.id===301).status,1);}
      assert.equal(json(durable()),json(saved.state));
      const before=durable();assert.equal((await a.ask(11812,{ids:[{id:roles[1].rid}]})).res,0);assert.equal((await b.ask(11813,{ids:[{id:roles[0].rid}]})).res,0);assert.equal(json(durable()),json(before));
      await a.open();await a.page.screenshot({path:path.join(output,'actual-cold-relations-points-and-block-history.png')});
      report.checks.push('Actual stop and same-DB restart retain both original users, exact daily gifts/claims, cumulative history and 10 points; no relations or duplicate gifts/claims reappear');
      assert.deepEqual(report.errors,[]);assert.deepEqual(report.failedRequests,[]);report.passed=true;return;
    }
    assert.equal(await a.page.evaluate(()=>FriendConst.GET_VIGOR_MAX_NUM),50);
    const found=await a.native(11808,name=>FriendCtrl.gInst().send11808Msg(name),roles[1].name);assert.equal(Number(found.id),roles[1].rid);
    // Preserve the client's decoded int64 instead of inventing an integer wrapper constructor.
    await a.page.evaluate(name=>{const c=FriendCtrl.gInst();globalThis.__friendSearchPeer=null;c.getCurlModel().addEventListener(FriendConst.EVT4,event=>{globalThis.__friendSearchPeer=event.getDataArray()[0];},c);c.send11808Msg(name);},roles[1].name);
    await a.page.waitForFunction(()=>!!__friendSearchPeer?.id);
    const req=await a.native(11804,()=>{const r=__friendSearchPeer;FriendCtrl.gInst().send11804Msg(r.id,r.platform,r.zone_id);});assert.equal(req.res,1);
    const requests=await b.ask(11811);assert.equal(requests.friend_request.length,1);
    await b.page.waitForFunction(()=>FriendCtrl.gInst().apply_friend_list.length===1);
    await b.native(11805,()=>{const c=FriendCtrl.gInst(),r=c.apply_friend_list[0];c.send11805Msg(1,r.name,r.id,r.platform,r.zone_id);});
    for(const [c,id]of [[a,roles[1].rid],[b,roles[0].rid]])await c.page.waitForFunction(id=>FriendCtrl.gInst().friend_list.some(r=>Number(r.id.dataNum)===id),id);
    report.checks.push('Native search, request, peer acceptance and immediate reciprocal friend lists');
    await a.open();await b.open();
    const sendStart=a.packets.length;await a.tap();const sent=await a.wait(sendStart,11812);assert.equal(sent.res,1);assert.equal(sent.energy_give_count,1);
    await b.page.waitForFunction(()=>FriendCtrl.gInst().friend_list[0]?.energy_accept_status===2);
    const start=b.packets.length;
    await b.tap();
    assert.equal((await b.wait(start,11812)).res,1);assert.equal((await b.wait(start,11813)).res,1);
    await a.page.waitForFunction(()=>FriendCtrl.gInst().friend_list[0]?.energy_accept_status===2);
    const start2=a.packets.length;await a.tap();
    assert.equal((await a.wait(start2,11813)).res,1);await a.page.waitForTimeout(300);
    const after=durable();for(const p of after.players){assert.equal(p.wallet.res['-26'],10);assert.equal(p.daily.tasks['2'].progress,1);}
    for(const c of [a,b]) {
      await c.page.waitForFunction(()=>RoleCtrl.gInst().getRoleInfo().energy===10 && __friendNativeUi.cp4.text==='10');
    }
    const idle=a.packets.length;await a.tap();await a.page.waitForTimeout(400);
    assert.equal(a.packets.slice(idle).some(p=>[11812,11813].includes(p.cmd)),false);
    await a.page.screenshot({path:path.join(output,'friends-after-points.png')});
    report.checks.push('Real one-key button sends and receives once; exact local 10 points, daily progress, peer red-dot state and no repeat requests');
    const acv=(await a.ask(12501)).achieve_list;assert.equal(acv.find(r=>r.id===301).status,1);
    await a.login();await b.login();
    for(const c of [a,b]){const listed=await c.ask(11801);assert.equal(listed.list.length,1);assert.equal(listed.energy_give_count,1);assert.equal(listed.energy_accept_count,1);assert.equal(listed.list[0].energy_accept_status,1);}
    assert.equal(json(durable()),json(after));
    report.checks.push('Reciprocal relations, point balances and daily counters survive both native relogins; first-friend achievement is earned');
    for(const c of [a,b]) {
      await c.page.waitForFunction(()=>FriendCtrl.gInst().friend_list.length===1);
      await c.page.evaluate(()=>{globalThis.__friendTarget=FriendCtrl.gInst().friend_list[0];});
    }
    assert.equal((await a.native(11806,()=>{const r=__friendTarget;FriendCtrl.gInst().send11806Msg(r.id,r.platform,r.zone_id);})).flag,1);
    assert.equal((await a.ask(11801)).list[0].type,1);assert.equal((await b.ask(11801)).list.length,0);
    assert.equal((await b.native(11804,()=>{const r=__friendTarget;FriendCtrl.gInst().send11804Msg(r.id,r.platform,r.zone_id);})).res,0);
    assert.equal((await a.native(11807,()=>{const r=__friendTarget;FriendCtrl.gInst().send11807Msg(r.id,r.platform,r.zone_id);})).flag,1);
    assert.equal((await a.ask(11801)).list.length,0);
    report.checks.push('Block removes friendship on both sides and prevents requests; unblock persists');
    for(const c of clients)await c.page.close();
    for(let i=0;i<200;i++){if(!(await(await fetch(rt.origin+'/health')).json()).online)break;await new Promise(r=>setTimeout(r,50));}
    assert.equal((await(await fetch(rt.origin+'/health')).json()).online,0);await fs.writeFile(fixtureFile,JSON.stringify({roles,state:durable()}));
    assert.deepEqual(report.errors,[]);assert.deepEqual(report.failedRequests,[]);report.passed=true;
  }catch(error){report.failure=error.stack||String(error);process.exitCode=1;for(let i=0;i<clients.length;i++)await clients[i].page.screenshot({path:path.join(output,'failure-'+i+'.png')}).catch(()=>{});
  }finally{
    for(let i=0;i<clients.length;i++)await fs.writeFile(path.join(output,'packets-'+i+'.json'),json(clients[i].packets));
    await fs.writeFile(path.join(output,'report.json'),json(report));await browser.close();console.log(json({output,...report}));
  }
}
main().catch(e=>{console.error(e);process.exitCode=1;});
