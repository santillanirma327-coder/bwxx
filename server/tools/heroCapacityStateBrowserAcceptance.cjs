// Original expansion confirmation, legacy normalization and genuine same-DB restart.
'use strict';
const assert = require('node:assert/strict'), fs = require('node:fs/promises'), path = require('node:path');
const { chromium, settings } = require('./browserRuntime.cjs');
async function main() {
  const rt = settings(), cold = process.argv.includes('--cold'), ports = [20890,20891];
  assert.equal(rt.origin, 'http://127.0.0.1:' + ports[0]); assert.equal(process.env.WS_PORT, String(ports[1]));
  assert.ok(rt.dbFile.split(path.sep).includes('hero-capacity-state'));
  const { Db } = await import('../src/db/db.ts'), { Repo } = await import('../src/db/repo.ts');
  const { Player } = await import('../src/game/player.ts'), { createHero } = await import('../src/game/modules/hero.ts');
  const { decode, ByteReader } = await import('../src/net/codec.ts');
  const recv = JSON.parse(await fs.readFile(path.join(__dirname,'../data/protocol/recv.json')));
  const send = JSON.parse(await fs.readFile(path.join(__dirname,'../data/protocol/send.json')));
  const output = path.join(rt.outputRoot, 'hero-capacity-browser-'+Date.now()), fixtureFile = path.join(rt.outputRoot,'fixture.json');
  await fs.mkdir(output,{recursive:true});
  const dbCall = fn => { const db = new Db(rt.dbFile); try { return fn(new Repo(db), db); } finally { db.close(); } };
  const saved = cold ? JSON.parse(await fs.readFile(fixtureFile,'utf8')) : undefined;
  const roles = saved?.roles ?? dbCall(repo => {
    assert.equal(repo.allRoles(1).length,0);
    return ['strings','missing','short'].map((kind,i) => {
      const account = 'capacity_'+Date.now()+'_'+i, a=repo.findOrCreateAccount({account,zoneId:1});
      const p = new Player(repo,repo.createRole({accountId:a.id,zoneId:1,name:'扩位验收'+i,lev:180,career:0,sex:1,realm:1,gold:0}));
      const hero = { heroes:[createHero(105010,1,100,6)],next_id:2,metadata:{keep:kind} };
      if(kind!=='missing') Object.assign(hero,{max_num:'100',buy_count:'0'});
      p.set('hero',hero);p.set('formation',{pos:{1:1}});p.set('wallet',{res:{'-3':kind==='short'?99:1000,'-2':0},metadata:{keep:kind}});
      assert.ok(p.flush(true));return {account,rid:p.rid,kind};
    });
  });
  const state = role => dbCall(repo => Object.fromEntries(['hero','wallet'].map(k=>[k,repo.loadModule(role.rid,k,undefined)])));
  const row = (role,key) => dbCall((_r,db)=>db.get('SELECT data,updated_at FROM role_module WHERE rid=? AND module=?',role.rid,key));
  const write = (role,key,record) => dbCall((_r,db)=>db.run('UPDATE role_module SET data=?,updated_at=? WHERE rid=? AND module=?',record.data,record.updated_at,role.rid,key));
  const report={cold,passed:false,checks:[],errors:[],resources:[],packets:[],requests:[]};
  const browser=await chromium.launch({headless:true});let page,injected;
  async function until(fn,message) { const end=Date.now()+120000;while(Date.now()<end){if(await fn())return;await new Promise(r=>setTimeout(r,100));}throw Error(message); }
  async function wait(start,cmd) {let packet;await until(()=>!!(packet=report.packets.slice(start).find(p=>p.cmd===cmd)),'Missing packet '+cmd);return packet.data;}
  async function ask(cmd,args={}) {const start=report.packets.length;await page.evaluate(({cmd,args})=>NetMgr.gInst().sendMsg(cmd,args),{cmd,args});return wait(start,cmd);}
  async function disconnect() {if(!page)return;await page.close();page=undefined;await until(async()=>!(await(await fetch(rt.origin+'/health')).json()).online,'Socket cleanup');}
  async function login(role,refused=false) {
    await disconnect();page=await browser.newPage({viewport:{width:900,height:1000}});page.setDefaultTimeout(120000);
    page.on('pageerror',e=>report.errors.push(String(e)));page.on('requestfailed',r=>report.resources.push(r.url()));page.on('response',r=>{if(r.status()>=400)report.resources.push(r.url());});
    page.on('websocket',ws=>{assert.equal(new URL(ws.url()).port,String(ports[1]));for(const [event,schemas,target] of [['framereceived',recv,report.packets],['framesent',send,report.requests]])ws.on(event,f=>{if(typeof f.payload==='string')return;const b=Buffer.from(f.payload),cmd=b.readUInt16LE(4);if(schemas[cmd])target.push({cmd,data:decode(schemas[cmd],new ByteReader(b.subarray(6)))});});});
    await page.goto(rt.origin+'/index.html');await page.waitForFunction(()=>globalThis.LoginCtrl?.gLoginCtrl?.m_sltPoy);
    await page.evaluate(a=>LoginCtrl.gInst().startLogin(a),role.account);await page.waitForFunction(()=>!!LoginCtrl.gInst().m_curSelectServerData);
    const start=report.packets.length;await page.evaluate(()=>LoginCtrl.gInst().connectServer());const entered=await wait(start,10006);
    if(refused){assert.equal(entered.code,0);return;}
    assert.equal(entered.code,1);await page.waitForFunction(()=>!!RoleCtrl.gInst().getRoleInfo()&&HangupCtrl.gInst().m_curStageId>0);
    await page.waitForTimeout(3000);await ask(11102,{content:JSON.stringify({music:true,sound:true,rfScale:1})});
  }
  async function open(price) {
    await page.evaluate(()=>ViewMgr.gInst().closeExceptPointView({[ViewConst.mainUpUi]:true}));
    await page.evaluate(()=>HeroCtrl.gInst().opHSysUi());
    await page.waitForFunction(()=>ViewMgr.gInst().getViewByName(ViewConst.heroSystemUi)?.mPageG?.some(p=>p instanceof HBagUi&&p.addBtn?.stage));
    await page.waitForTimeout(800);await click('expand');
    await page.waitForFunction(()=>ViewMgr.gInst().m_upViewCacheGroup[ViewConst.heroBuyGirdUi]?.okBtn?.stage);
    await page.waitForTimeout(1000);
    assert.ok((await page.evaluate(()=>ViewMgr.gInst().m_upViewCacheGroup[ViewConst.heroBuyGirdUi].descLabel2.text)).startsWith(String(price)));
  }
  async function click(kind='confirm') {
    const point=await page.evaluate(kind=>{
      const b=kind==='expand'?ViewMgr.gInst().getViewByName(ViewConst.heroSystemUi).mPageG.find(p=>p instanceof HBagUi).addBtn:ViewMgr.gInst().m_upViewCacheGroup[ViewConst.heroBuyGirdUi].okBtn,s=b.stage,r=b.getTransformedBounds(s),c=document.querySelector('canvas').getBoundingClientRect();
      const x=r.x+r.width/2,y=r.y+r.height/2,hit=s.$hitTest(x,y);let n=hit;while(n&&n!==b)n=n.parent;if(n!==b)throw Error('Confirmation button obscured: '+hit?.constructor?.name);
      return{x:c.left+x*c.width/s.stageWidth,y:c.top+y*c.height/s.stageHeight};
    },kind);await page.mouse.click(point.x,point.y);
  }
  async function purchase(price,success) {
    await open(price);const start=report.packets.length,requests=report.requests.length;await click();const reply=await wait(start,20007);
    assert.equal(reply.res,success);assert.deepEqual(report.requests.slice(requests).find(p=>p.cmd===20007)?.data,{});return reply;
  }
  async function shot(name) {await page.waitForTimeout(700);await page.screenshot({path:path.join(output,name+'.png')});}
  try {
    if(cold){
      const role=roles[0],original=row(role,'hero'),raw=JSON.parse(original.data);raw.buy_count='bad';
      injected={role,key:'hero',original};write(role,'hero',{...original,data:JSON.stringify(raw)});await login(role,true);
      assert.equal(row(role,'hero').data,JSON.stringify(raw));await shot('cold-damaged-capacity-refused');await disconnect();write(role,'hero',original);injected=undefined;
      for(const r of roles){await login(r);assert.deepEqual(state(r),saved.states[r.rid]);const info=await ask(20000);assert.equal(info.max_num,100+state(r).hero.buy_count*5);await open(r.kind==='short'?100:200);await shot('cold-'+r.kind+'-original-confirmation');}
      report.checks.push('Genuine same-DB restart rejects malformed capacity before role binding; repaired login retains exact numeric capacity, purchase counts, currency, roster and metadata for three roles');
    }else{
      for(const r of roles.slice(0,2)){
        await login(r);const before=state(r);assert.equal((await ask(20000)).max_num,100);assert.deepEqual(state(r).hero,before.hero);
        for(let i=0;i<3;i++){const reply=await purchase([100,100,150][i],1);assert.equal(reply.max_num,105+5*i);assert.equal(reply.buy_count,i+1);}
        const after=state(r);assert.equal(after.wallet.res['-3'],650);assert.equal(after.hero.max_num,115);assert.equal(after.hero.buy_count,3);assert.deepEqual(after.hero.heroes,before.hero.heroes);assert.deepEqual(after.hero.metadata,before.hero.metadata);
        await open(200);await shot(r.kind+'-exact-three-purchases');report.checks.push(r.kind+': original mouse confirmation buys precisely 15 places for 350 gold with numeric durable fields and unchanged roster/metadata');
      }
      const r=roles[2];await login(r);const before=state(r);await purchase(100,0);assert.deepEqual(state(r),before);await shot('insufficient-original-legacy-unchanged');
      await disconnect();const original=row(r,'wallet'),repaired=JSON.parse(original.data);repaired.res['-3']=100;write(r,'wallet',{...original,data:JSON.stringify(repaired)});await login(r);
      const reply=await purchase(100,1);assert.equal(reply.max_num,105);assert.equal(state(r).wallet.res['-3'],0);assert.equal(state(r).hero.buy_count,1);
      report.checks.push('Insufficient native confirmation preserves raw string fields and exact money; repaired isolated wallet retries once for exactly five slots/100 gold');
      const healthy=row(r,'hero'),bad=JSON.parse(healthy.data);bad.max_num='bad';injected={role:r,key:'hero',original:healthy};write(r,'hero',{...healthy,data:JSON.stringify(bad)});
      await purchase(100,0);assert.equal(row(r,'hero').data,JSON.stringify(bad));await ask(11102,{content:JSON.stringify({music:false,sound:true,rfScale:1})});assert.equal(row(r,'hero').data,JSON.stringify(bad));
      await disconnect();assert.equal(row(r,'hero').data,JSON.stringify(bad));write(r,'hero',healthy);injected=undefined;
      report.checks.push('Warm malformed SQL behind healthy native cache refuses payment and survives unrelated settings commit and real owning-socket cleanup');
      await fs.writeFile(fixtureFile,JSON.stringify({roles,states:Object.fromEntries(roles.map(r=>[r.rid,state(r)]))}));
    }
    assert.deepEqual(report.errors,[]);assert.deepEqual(report.resources,[]);report.passed=true;
  }catch(e){report.failure=e.stack;process.exitCode=1;await page?.screenshot({path:path.join(output,'failure.png')}).catch(()=>{});}
  finally{if(injected)write(injected.role,injected.key,injected.original);await fs.writeFile(path.join(output,'report.json'),JSON.stringify(report,(_k,v)=>typeof v==='bigint'?String(v):v,2));await browser.close();}
  console.log(JSON.stringify({output,passed:report.passed,checks:report.checks,failure:report.failure}));
}
main().catch(e=>{console.error(e);process.exitCode=1;});
