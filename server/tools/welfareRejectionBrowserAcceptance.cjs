const assert = require('node:assert/strict'), fs = require('node:fs/promises'), path = require('node:path');
const {chromium, settings} = require('./browserRuntime.cjs');
async function main() {
  const rt = settings(), cold = process.argv.includes('--cold');
  assert.equal(rt.origin, 'http://127.0.0.1:20160'); assert.equal(process.env.WS_PORT, '20161');
  assert.ok(/\/runtime-verification\/(welfare-(rejection|durable|query|dependency)|recharge-state|privilege-settlement)\//.test(rt.dbFile.replaceAll('\\','/')));
  const {Db} = await import('../src/db/db.ts'), {Repo} = await import('../src/db/repo.ts'), {Player} = await import('../src/game/player.ts');
  const {createHero} = await import('../src/game/modules/hero.ts'), {decode, ByteReader} = await import('../src/net/codec.ts');
  const recv = JSON.parse(await fs.readFile(path.join(__dirname,'../data/protocol/recv.json')));
  const output = path.join(rt.outputRoot, 'welfare-browser-' + Date.now()); await fs.mkdir(output,{recursive:true});
  const fixtureFile = path.join(rt.outputRoot,'fixture.json');
  const dbCall = fn => { const db = new Db(rt.dbFile); try { return fn(new Repo(db),db); } finally { db.close(); } };
  const fixture = cold ? JSON.parse(await fs.readFile(fixtureFile,'utf8')) : dbCall((repo,db) => {
    assert.equal(repo.allRoles(1).length,0); const account = 'welfare_boundary_' + Date.now(), a = repo.findOrCreateAccount({account,zoneId:1});
    const p = new Player(repo,repo.createRole({accountId:a.id,zoneId:1,name:'福利拒绝验收',lev:180,career:1,sex:1,realm:1,gold:0}));
    p.set('hero',{heroes:[createHero(105010,1,100,5)],next_id:2,max_num:100,buy_count:0}); p.set('formation',{pos:{1:1}});
    p.set('wallet',{res:{}}); p.set('bag',{items:[],next_id:1000}); p.flush(true);
    const bad=[];
    if(process.env.WELFARE_BAD_STATE==='1')for(const raw of ['{broken','null']){
      const name='welfare_bad_'+bad.length+'_'+Date.now(),a=repo.findOrCreateAccount({account:name,zoneId:1});
      const q=new Player(repo,repo.createRole({accountId:a.id,zoneId:1,name:'福利坏档'+bad.length,lev:180,career:1,sex:1,realm:1,gold:0}));
      for(const k of ['hero','formation','wallet','bag'])q.set(k,structuredClone(p.read(k)));q.set('welfare',{});q.flush(true);
      db.run('UPDATE role_module SET data=? WHERE rid=? AND module=?',raw,q.rid,'welfare');bad.push({account:name,rid:q.rid,raw});
    }
    return {account,rid:p.rid,bad};
  });
  const state = () => dbCall(repo => Object.fromEntries(['welfare','recharge','wallet','bag'].map(k => [k,repo.loadModule(fixture.rid,k,null)])));
  const report = {cold,checks:[],errors:[],resources:[],packets:[]};
  const browser = await chromium.launch({headless:true}); let page;
  try {
    page = await browser.newPage({viewport:{width:900,height:1000}});
    page.on('pageerror',e=>report.errors.push(String(e))); page.on('requestfailed',r=>report.resources.push(r.url()));
    page.on('response',r=>{if(r.status()>=400)report.resources.push(r.url()+':'+r.status());});
    page.on('websocket',ws=>ws.on('framereceived',f=>{if(typeof f.payload==='string')return;const b=Buffer.from(f.payload),cmd=b.readUInt16LE(4);if(recv[cmd])report.packets.push({cmd,data:decode(recv[cmd],new ByteReader(b.subarray(6)))});}));
    const wait = async(start,cmd)=>{for(let i=0;i<400;i++){const p=report.packets.slice(start).find(p=>p.cmd===cmd);if(p)return p.data;await page.waitForTimeout(50);}throw Error('Missing '+cmd);};
    const ask = async(cmd,data={})=>{const start=report.packets.length;await page.evaluate(({cmd,data})=>NetMgr.gInst().sendMsg(cmd,data),{cmd,data});return wait(start,cmd);};
    const login=async account=>{
      await page.goto(rt.origin+'/index.html'); await page.waitForFunction(()=>globalThis.LoginCtrl?.gLoginCtrl?.m_sltPoy);
      await page.evaluate(a=>LoginCtrl.gInst().startLogin(a),account); await page.waitForFunction(()=>!!LoginCtrl.gInst().m_curSelectServerData);
      await page.evaluate(()=>LoginCtrl.gInst().connectServer()); await page.waitForFunction(()=>!!RoleCtrl.gInst().getRoleInfo()&&HangupCtrl.gInst().m_curStageId>0);
    };
    await login(fixture.account);
    if(process.env.WELFARE_QUERY_AUDIT==='1'){
      const raw=()=>dbCall((repo,db)=>db.get('SELECT data,updated_at FROM role_module WHERE rid=? AND module=?',fixture.rid,'welfare'));
      const before=raw();for(const cmd of [30101,30105,30108,30112,30116,30118,12303])await ask(cmd);
      assert.deepEqual(raw(),before);report.checks.push('Seven original welfare query requests preserve exact SQL data and updated_at after real login');
    }
    await ask(30101); await ask(30105); await ask(12301); await ask(30108);
    if(cold) { assert.deepEqual(state(),fixture.state); report.checks.push('Actual same-DB restart restores welfare/recharge/wallet/bag exactly'); }
    else {
      assert.equal((await ask(30102)).res,1);
      let start=report.packets.length; await page.evaluate(()=>RechargeCtrl.gInst().rechargeMoney(81)); assert.equal((await wait(start,12302)).res,1);
      await page.evaluate(()=>{ViewMgr.gInst().closeExceptPointView({[ViewConst.mainUpUi]:true});WelfareCtrl.gInst().openWelfareUi(1);});
      await page.waitForFunction(()=>{const v=ViewMgr.gInst().getViewByName(ViewConst.welfareUi)?.m_pageGroup?.[1],i=WelfareCtrl.gInst().getCurlModel().getMonthCardList().findIndex(c=>c.month_id===103002)+1;return v?.['getBtn'+i]?.label==='领取';});
      start=report.packets.length;
      await page.evaluate(()=>{const v=ViewMgr.gInst().getViewByName(ViewConst.welfareUi).m_pageGroup[1],i=WelfareCtrl.gInst().getCurlModel().getMonthCardList().findIndex(c=>c.month_id===103002)+1;v.btnClick({currentTarget:v['getBtn'+i]});});
      assert.equal((await wait(start,30107)).res,1); assert.ok((await wait(start,17021)).list.length>0);
      await page.waitForTimeout(1200); await page.evaluate(()=>{const v=ViewMgr.gInst().getViewByName(ViewConst.backpackGetAwardTipsUi);if(v)v.closeGetAwardUi();});
      assert.equal((await ask(30104)).res,1);
      report.checks.push('Original recharge route and native month-card claim still grant rewards successfully; sign-in and paid extra sign claim also succeed');
    }
    if(process.env.RECHARGE_STATE_AUDIT==='1'){
      if(!cold)assert.equal((await ask(12302,{type:1,reward_id:1})).res,1);
      const records=()=>dbCall((repo,db)=>db.all('SELECT module,data,updated_at FROM role_module WHERE rid=? AND module IN (?,?) ORDER BY module',fixture.rid,'wallet','recharge'));
      const before=records();await ask(12301);assert.deepEqual(records(),before);
      assert.equal((await ask(12302,{type:1,reward_id:1})).res,0);assert.deepEqual(records(),before);
      assert.equal((await ask(12302,{type:0,reward_id:999999})).res,0);assert.deepEqual(records(),before);
      report.checks.push('Native first-charge reward succeeds once;12301 and duplicate/unknown product preserve exact SQL without manufacturing payment');
    }
    if(process.env.PRIVILEGE_AUDIT==='1'){
      const open=async()=>{
        for(let i=0;i<4;i++){await page.waitForTimeout(500);await page.evaluate(()=>{const v=ViewMgr.gInst().getViewByName(ViewConst.backpackGetAwardTipsUi);if(v?.visible)v.closeGetAwardUi();});}
        await page.evaluate(()=>{ViewMgr.gInst().closeExceptPointView({[ViewConst.mainUpUi]:true});RechargeCtrl.gInst().showRechargeView(RechargeConst.tabType.privilegeShop);});
        await page.waitForFunction(()=>ViewMgr.gInst().getViewByName(ViewConst.rechargeHallUi)?.m_pageGroup?.[RechargeConst.tabType.privilegeShop]?.listCollection?.length>=7);
      };
      const select=async id=>{
        await page.evaluate(id=>{const v=ViewMgr.gInst().getViewByName(ViewConst.rechargeHallUi).m_pageGroup[RechargeConst.tabType.privilegeShop],i=v.listCollection.source.findIndex(r=>r.id===id);v.list.validateNow();let r=v.list.getVirtualElementAt(i);r.validateNow();const p=v.content.viewport;p.scrollV=Math.min(Math.max(0,r.y),Math.max(0,p.contentHeight-p.height));v.list.validateNow();globalThis.__privCard=v.list.getVirtualElementAt(i);},id);
        await page.waitForTimeout(500);
      };
      const click=async key=>{const point=await page.evaluate(key=>{const b=__privCard[key],r=b.getTransformedBounds(b.stage),c=document.querySelector('canvas').getBoundingClientRect();if(!b.visible)throw Error('Privilege button hidden');return{x:c.left+(r.x+r.width/2)*c.width/b.stage.stageWidth,y:c.top+(r.y+r.height/2)*c.height/b.stage.stageHeight};},key);await page.mouse.click(point.x,point.y);};
      if(!cold){
        await open();await select(71);let start=report.packets.length;await click('buyBtn');assert.equal((await wait(start,12302)).res,1);assert.equal((await wait(start,31002)).gift_id,71);
        await open();await select(101);start=report.packets.length;await click('buyBtnGroup');assert.equal((await wait(start,31002)).res,1);
        const s=state();assert.equal(s.recharge.privilege['101'],2147483647);assert.equal(s.recharge.privilege_bought['71'],1);assert.equal(s.recharge.privilege_bought['101'],1);
        report.checks.push('Original privilege card71 cash button delivers30-yuan entitlement and rewards; original card101 gold button charges980 and persists permanent entitlement');
      }
      const before=state();assert.equal((await ask(31002,{gift_id:71})).res,0);assert.deepEqual(state(),before);assert.equal((await ask(12302,{type:0,reward_id:71})).res,0);assert.deepEqual(state(),before);assert.equal((await ask(31002,{gift_id:101})).res,0);assert.deepEqual(state(),before);
      await open();await select(101);assert.equal(await page.evaluate(()=>__privCard.buyBtnGroup.visible),false);await page.screenshot({path:path.join(output,cold?'04-cold-permanent-privilege.png':'03-permanent-privilege.png')});
      const raw=()=>dbCall((repo,db)=>db.get('SELECT data,updated_at FROM role_module WHERE rid=? AND module=?',fixture.rid,'recharge'));const sql=raw();await ask(31001);assert.deepEqual(raw(),sql);
      report.checks.push('Permanent native card hides its purchase button; forged free route, paid quota repeat and permanent repeat refuse without any SQL economic change;31001 is read-only');
    }
    const stable=state();
    for(const [cmd,data] of [[30102,{}],[30103,{}],[30104,{}],[30107,{card_id:103002}],[30114,{fund_id:999}],[30117,{gift_id:999}],[30119,{gift_id:999}],[12304,{reward_id:99999}]]) {
      assert.equal((await ask(cmd,data)).res,0); assert.deepEqual(state(),stable);
    }
    // Payment81 qualifies the daily18 reward; claim once, then verify that duplicate rejection preserves it.
    if(!cold) assert.equal((await ask(30115)).res,1);
    const daily=state();assert.equal((await ask(30115)).res,0);assert.deepEqual(state(),daily);
    report.checks.push('Nine actual native rejection protocols preserve exact durable rewards, claim markers and money');
    for(let i=0;i<5;i++){await page.waitForTimeout(700);await page.evaluate(()=>{const v=ViewMgr.gInst().getViewByName(ViewConst.backpackGetAwardTipsUi);if(v?.visible)v.closeGetAwardUi();});}
    await ask(30105);
    await page.evaluate(()=>{ViewMgr.gInst().closeExceptPointView({[ViewConst.mainUpUi]:true});WelfareCtrl.gInst().openWelfareUi(1);});
    await page.waitForFunction(()=>{const pop=ViewMgr.gInst().getViewByName(ViewConst.backpackGetAwardTipsUi),v=ViewMgr.gInst().getViewByName(ViewConst.welfareUi)?.m_pageGroup?.[1],i=WelfareCtrl.gInst().getCurlModel().getMonthCardList().findIndex(c=>c.month_id===103002)+1;return !pop?.visible&&v?.['getBtn'+i]?.label==='已领取';});
    await page.waitForTimeout(500);await page.screenshot({path:path.join(output,cold?'02-cold-card.png':'01-claimed-card.png')});
    if(!cold){fixture.state=state();await fs.writeFile(fixtureFile,JSON.stringify(fixture));}
    if(process.env.WELFARE_DEPENDENCY_AUDIT==='1'){
      const records=()=>dbCall((repo,db)=>db.all('SELECT module,data,updated_at FROM role_module WHERE rid=? AND module IN (?,?,?,?) ORDER BY module',fixture.rid,'welfare','wallet','bag','recharge'));
      for(const key of ['wallet','bag','recharge']){
        const saved=records().find(r=>r.module===key);assert.ok(saved);
        try{
          dbCall((repo,db)=>db.run('UPDATE role_module SET data=? WHERE rid=? AND module=?','{broken',fixture.rid,key));const before=records();
          if(process.env.RECHARGE_STATE_AUDIT==='1'&&key!=='bag'){
            const info=await ask(12301);assert.deepEqual(info.reward_his,[]);assert.equal(info.six_time,0);assert.deepEqual(records(),before);
          }
          assert.equal((await ask(12302,{type:0,reward_id:1})).res,0);assert.deepEqual(records(),before);
          if(key!=='recharge')assert.equal((await ask(12304,{reward_id:1})).res,0);
          else assert.ok((await ask(30105)).card_list.length);
          assert.deepEqual(records(),before);
        }finally{dbCall((repo,db)=>db.run('UPDATE role_module SET data=?,updated_at=? WHERE rid=? AND module=?',saved.data,saved.updated_at,fixture.rid,key));}
        report.checks.push('Online corrupt '+key+' SQL blocks real payment without changing money or rewards; test restores only its injected record');
      }
    }
    for(const role of fixture.bad||[]){
      await login(role.account);
      const raw=()=>dbCall((repo,db)=>db.get('SELECT data,updated_at FROM role_module WHERE rid=? AND module=?',role.rid,'welfare'));
      assert.equal(raw().data,role.raw);const before=raw();
      for(const cmd of [30101,30105,30108,30112,30116,30118,12303])await ask(cmd);
      for(const [cmd,args] of [[30102,{}],[30103,{}],[30104,{}],[30107,{card_id:103002}],[30114,{fund_id:1}],[30115,{}],[30117,{gift_id:999986}],[30119,{gift_id:999986}],[12304,{reward_id:1}],[12302,{type:0,reward_id:1}]])assert.equal((await ask(cmd,args)).res,0);
      assert.deepEqual(raw(),before);report.checks.push('Bad SQL '+role.raw+' survives actual login, seven queries and ten denied reward/payment requests');
    }
    assert.deepEqual(report.errors,[]);assert.deepEqual(report.resources,[]);report.passed=true;
  } catch(e){report.passed=false;report.failure=e.stack||String(e);process.exitCode=1;await page?.screenshot({path:path.join(output,'failure.png')}).catch(()=>{});}
  finally {try {await fs.writeFile(path.join(output,'report.json'),JSON.stringify(report,(_,v)=>typeof v==='bigint'?v.toString():v,2));} finally {await browser.close();}}
  console.log(JSON.stringify({output,passed:report.passed,checks:report.checks,failure:report.failure}));
}
main().catch(e=>{console.error(e);process.exitCode=1;});
