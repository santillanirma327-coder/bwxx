// Disposable account, fixed isolated ports, real client controllers and persistent equipment state.
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const path=require('node:path');
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright-core');

async function main(){
  const {Db}=await import('../src/db/db.ts'),{Repo}=await import('../src/db/repo.ts');
  const {Player}=await import('../src/game/player.ts'),{createHero}=await import('../src/game/modules/hero.ts');
  const {grantHorse}=await import('../src/game/modules/horse.ts'),{decode,ByteReader}=await import('../src/net/codec.ts');
  const root=path.resolve(__dirname,'../data/runtime-verification'),dbFile=path.join(root,'game.db'),stamp=Date.now();
  const output=path.join(root,'horse-browser-'+stamp);await fs.mkdir(output,{recursive:true});
  const report={origin:'http://127.0.0.1:19000',account:'horse_native_'+stamp,dbFile,checks:[],errors:[],failedRequests:[]};
  const schemas=JSON.parse(await fs.readFile(path.join(__dirname,'../data/protocol/recv.json')));
  const db=new Db(dbFile);let a,b,c;
  try{
    const repo=new Repo(db),account=repo.findOrCreateAccount({account:report.account,zoneId:1});
    const row=repo.createRole({accountId:account.id,zoneId:1,name:'骑乘'+String(stamp).slice(-6),lev:160,career:0,sex:1,realm:0,gold:0});
    report.rid=row.rid;const player=new Player(repo,row);
    player.set('hero',{heroes:[createHero(105010,1,100,12),createHero(205030,2,100,12)],next_id:3,max_num:100,buy_count:0});
    player.set('formation',{pos:{'1':1}});
    a=grantHorse(player,7000101,7,2,1).id;b=grantHorse(player,7000102,3,1,0).id;c=grantHorse(player,7000302,0,0,0).id;
    player.flush(true);
  }finally{db.close();}
  const horse=(id,base_id,pos,lev,star,stage)=>({id,base_id,pos,lev,star,stage});
  const A=pos=>horse(a,7000101,pos,7,2,1),B=pos=>horse(b,7000102,pos,3,1,0),C=pos=>horse(c,7000302,pos,0,0,0);
  const persisted=()=>{
    const d=new Db(dbFile);try{const repo=new Repo(d),heroes=repo.loadModule(report.rid,'hero',{}).heroes;
      return [1,2].map(id=>({id,horses:(heroes.find(h=>h.id===id).horse_list||[]).map(h=>{
        const attr=type=>Number((h.exattr||[]).find(e=>Number(e.type)===type)?.value||0);
        return horse(h.id,h.base_id,h.pos,attr(9),attr(10),attr(14));
      }).sort((a,b)=>a.pos-b.pos)}));
    }finally{d.close();}
  };
  const browser=await chromium.launch({channel:'msedge',headless:true});let page,packets=[];
  const model=()=>page.evaluate(()=>[1,2].map(id=>({id,horses:(HeroCtrl.gInst().getHeroDataByHeroId(id)?.horse_list||[]).map(h=>{
    const attr=type=>Number(BackpackCtrl.gInst().getExattrVByK(h.exattr,type));
    return {id:Number(h.id),base_id:Number(h.base_id),pos:Number(h.pos),lev:attr(9),star:attr(10),stage:attr(14)};
  }).sort((a,b)=>a.pos-b.pos)})));
  async function login(){
    page=await browser.newPage({viewport:{width:900,height:1000}});packets=[];
    page.on('websocket',ws=>ws.on('framereceived',frame=>{
      if(typeof frame.payload==='string')return;const b=Buffer.from(frame.payload);if(b.length<6)return;
      const cmd=b.readUInt16LE(4);if(schemas[cmd])packets.push({cmd,data:decode(schemas[cmd],new ByteReader(b.subarray(6)))});
    }));
    page.on('pageerror',e=>report.errors.push(e.stack||e.message));
    page.on('requestfailed',r=>report.failedRequests.push({url:r.url(),error:r.failure()?.errorText}));
    page.on('response',r=>{if(r.status()>=400)report.failedRequests.push({url:r.url(),status:r.status()});});
    await page.goto(report.origin+'/index.html');
    await page.waitForFunction(()=>globalThis.LoginCtrl?.gLoginCtrl?.m_sltPoy);
    await page.evaluate(account=>LoginCtrl.gInst().startLogin(account),report.account);
    await page.waitForFunction(()=>!!LoginCtrl.gInst().m_curSelectServerData);
    await page.evaluate(()=>LoginCtrl.gInst().connectServer());
    await page.waitForFunction(()=>!!RoleCtrl.gInst().getRoleInfo()&&!!HeroCtrl.gInst().getHeroDataByHeroId(2));
  }
  async function check(name,method,args,res,expected){
    const start=packets.length,cmd={sd20055:20055,sd20056:20056,sd20057:20057}[method];
    await page.evaluate(({method,args})=>HeroCtrl.gInst()[method](...args),{method,args});
    let response;for(let i=0;i<200;i++){
      response=packets.slice(start).find(p=>p.cmd===cmd);if(response)break;await page.waitForTimeout(50);
    }
    assert.ok(response,'Missing native response '+cmd);assert.equal(response.data.res,res,name);
    for(let i=0;i<100;i++){if(JSON.stringify(await model())===JSON.stringify(expected))break;await page.waitForTimeout(50);}
    assert.deepEqual(await model(),expected,name+' client');assert.deepEqual(persisted(),expected,name+' durable');
    report.checks.push({name,res,expected});
  }
  const state=(one,two=[])=>[{id:1,horses:one},{id:2,horses:two}];
  try{
    await login();
    await check('wear first instance','sd20055',[1,1,a],1,state([A(1)]));
    await check('wear independent second instance','sd20055',[1,2,b],1,state([A(1),B(2)]));
    await check('swap two slots on the same hero','sd20057',[1,1,1,2],1,state([B(1),A(2)]));
    await check('same slot is idempotent','sd20057',[1,1,1,1],1,state([B(1),A(2)]));
    await check('reject duplicate instance on another hero','sd20055',[2,1,a],0,state([B(1),A(2)]));
    await check('move to an empty slot on another hero','sd20057',[1,2,2,1],1,state([B(1)],[A(1)]));
    await check('wear hero-restricted mount on allowed hero','sd20055',[1,2,c],1,state([B(1),C(2)],[A(1)]));
    await check('reject unsuitable bidirectional swap without either partial move','sd20057',[1,2,2,1],0,state([B(1),C(2)],[A(1)]));
    await check('take off only the chosen slot','sd20056',[1,2],1,state([B(1)],[A(1)]));
    await page.close();await login();assert.deepEqual(await model(),state([B(1)],[A(1)]));
    assert.deepEqual(persisted(),state([B(1)],[A(1)]));report.checks.push({name:'relogin retains exact independent instances and attributes'});
    await page.evaluate(()=>{const hero=HeroCtrl.gInst().getHeroDataByHeroId(1);HeroCtrl.gInst().opHrsTrn(hero.horse_list[0]);});
    await page.waitForFunction(()=>!!ViewMgr.gInst().getViewByName(ViewConst.hrsTrn));
    await page.waitForTimeout(1000);await page.screenshot({path:path.join(output,'horse-training.png')});
    assert.deepEqual(report.errors,[]);assert.deepEqual(report.failedRequests,[]);report.passed=true;
  }catch(error){report.failure=error.stack||String(error);throw error;}
  finally{await fs.writeFile(path.join(output,'report.json'),JSON.stringify(report,null,2));await browser.close();console.log(JSON.stringify({output,...report}));}
}
main().catch(error=>{console.error(error);process.exitCode=1;});
