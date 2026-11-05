// Original add-attempt and confirmation mouse flow; warm SQL injection and actual restart.
'use strict';
const assert = require('node:assert/strict'), fs = require('node:fs/promises'), path = require('node:path');
const { chromium, settings } = require('./browserRuntime.cjs');
async function main() {
  const rt = settings(), cold = process.argv.includes('--cold');
  assert.equal(rt.origin, 'http://127.0.0.1:21140'); assert.equal(process.env.WS_PORT, '21141');
  assert.ok(rt.dbFile.split(path.sep).includes('mingzhao-quota-authority'));
  const { Db } = await import('../src/db/db.ts'), { Repo } = await import('../src/db/repo.ts');
  const { Player } = await import('../src/game/player.ts'), { createHero } = await import('../src/game/modules/hero.ts');
  const { getMingzhaoSave } = await import('../src/game/services/mingzhaoState.ts');
  const { dayKeyOf, weekStartOf } = await import('../src/game/services/mingzhaoRules.ts');
  const { ByteReader, decode } = await import('../src/net/codec.ts');
  const output = path.join(rt.outputRoot, 'quota-browser-' + Date.now()), fixtureFile = path.join(rt.outputRoot, 'fixture.json');
  await fs.mkdir(output, { recursive: true });
  const dbCall = fn => { const db = new Db(rt.dbFile); try { return fn(new Repo(db)); } finally { db.close(); } };
  const fixture = cold ? JSON.parse(await fs.readFile(fixtureFile, 'utf8')) : dbCall(repo => ({ roles: [false,true].map(broken => {
    const stamp = Date.now(), account = 'quota_native_' + stamp + '_' + broken, a = repo.findOrCreateAccount({ account, zoneId: 1 });
    const p = new Player(repo, repo.createRole({ accountId: a.id, zoneId: 1, name: broken ? '次数坏档' : '次数验收', lev: 330, career: 0, sex: 1, realm: 0, gold: 0 }));
    p.set('wallet', { res: { '-3': 600 } });
    p.set('hero', { heroes: [createHero(105010, 1, 160, 10)], next_id: 2, max_num: 100, buy_count: 0 }); p.set('formation', { pos: { 1: 1 } });
    const s = getMingzhaoSave(p), now = Math.floor(stamp / 1000);
    Object.assign(s, { weekStart: weekStartOf(now), dayKey: dayKeyOf(now), fightTimes: 2, buyTimes: 3, metadata: { keep: 7 } });
    p.markDirty('mingzhao'); assert.ok(p.flush(true)); return { account, rid: p.rid, broken };
  }) }));
  const raw = role => dbCall(repo => repo.db.get('SELECT data FROM role_module WHERE rid=? AND module=?', role.rid, 'mingzhao').data);
  const write = (role, data) => dbCall(repo => repo.db.run('UPDATE role_module SET data=? WHERE rid=? AND module=?', data, role.rid, 'mingzhao'));
  const state = role => dbCall(repo => Object.fromEntries(['wallet','bag','mingzhao'].map(k => [k,repo.loadModule(role.rid,k,null)])));
  const report = { passed: false, cold, checks: [], packets: [], requests: [], errors: [], nativeErrors: [], failedRequests: [] };
  const recv = JSON.parse(await fs.readFile(path.join(__dirname, '../data/protocol/recv.json')));
  const browser = await chromium.launch({ headless: true }); let page;
  const wait = async (start, cmd) => { for (let i=0;i<400;i++) { const p=report.packets.slice(start).find(p=>p.cmd===cmd); if(p)return p.data; await page.waitForTimeout(50); } throw Error('Missing '+cmd); };
  const ask = async (cmd, data={}) => { const start=report.packets.length; await page.evaluate(([cmd,data])=>NetMgr.gInst().sendMsg(cmd,data),[cmd,data]); return wait(start,cmd); };
  const click = async confirm => {
    const point = await page.evaluate(confirm => {
      const button = confirm ? ViewMgr.gInst().getViewByName(ViewConst.aletNormalUi).okBtn : ViewMgr.gInst().getViewByName(ViewConst.symbolui).cp13;
      if(!button?.stage || !button.visible || !button.touchEnabled)throw Error('Original quota control unavailable');
      const stage=button.stage,b=button.getTransformedBounds(stage),c=document.querySelector('canvas').getBoundingClientRect(),x=b.x+b.width/2,y=b.y+b.height/2;
      let hit=stage.$hitTest(x,y);while(hit&&hit!==button)hit=hit.parent;if(hit!==button)throw Error('Original quota control obscured');
      return{x:c.left+x*c.width/stage.stageWidth,y:c.top+y*c.height/stage.stageHeight};
    },confirm); await page.mouse.click(point.x,point.y);
  };
  const buy = async (expected, name) => {
    await click(false); await page.waitForFunction(()=>ViewMgr.gInst().getViewByName(ViewConst.aletNormalUi)?.itemData?.type===AlertConst.alertType.symbol);
    await page.waitForTimeout(600); const start=report.packets.length; await click(true); const response=await wait(start,11153);
    assert.equal(response.res,expected); await page.waitForTimeout(700); await page.screenshot({path:path.join(output,name+'.png')}); return response;
  };
  try {
    for(const role of fixture.roles) {
      if(role.broken&&!cold)continue;
      if(page){report.nativeErrors.push(...await page.evaluate(()=>globalThis.__quotaErrors??[]));page.__closing=true;await page.close();}
      page=await browser.newPage({viewport:{width:900,height:1100}});const owner=page;
      page.on('pageerror',e=>report.errors.push(e.stack||e.message));
      page.on('requestfailed',r=>{const f={url:r.url(),error:r.failure()?.errorText};if(owner.__closing&&f.error==='net::ERR_ABORTED')(report.navigationCancellations??=[]).push(f);else report.failedRequests.push(f);});
      page.on('response',r=>{if(r.status()>=400)report.failedRequests.push({url:r.url(),status:r.status()});});
      page.on('websocket',ws=>{assert.equal(new URL(ws.url()).port,process.env.WS_PORT);ws.on('framesent',f=>{if(typeof f.payload!=='string'){const cmd=Buffer.from(f.payload).readUInt16LE(4);if(cmd===11153)report.requests.push({account:role.account,cmd});}});ws.on('framereceived',f=>{if(typeof f.payload==='string')return;const b=Buffer.from(f.payload),cmd=b.readUInt16LE(4);if([10006,11150,11153,17021].includes(cmd))report.packets.push({account:role.account,cmd,data:decode(recv[cmd],new ByteReader(b.subarray(6)))});});});
      await page.goto(rt.origin+'/index.html');await page.waitForFunction(()=>globalThis.LoginCtrl?.gLoginCtrl?.m_sltPoy);
      await page.evaluate(a=>LoginCtrl.gInst().startLogin(a),role.account);await page.waitForFunction(()=>!!LoginCtrl.gInst().m_curSelectServerData);
      const loginStart=report.packets.length;await page.evaluate(()=>LoginCtrl.gInst().connectServer());
      if(role.broken){const login=await wait(loginStart,10006);assert.equal(login.code,0);assert.match(login.msg,/冥沼次数存档异常/);assert.equal(raw(role),role.badRaw);await page.waitForTimeout(800);await page.screenshot({path:path.join(output,'cold-bad-quota-login-refused.png')});report.checks.push('Actual same-DB stopped-server restart refuses bad quota before binding and retains exact SQL bytes');continue;}
      await page.waitForFunction(()=>!!RoleCtrl.gInst().getRoleInfo()&&HangupCtrl.gInst().m_curStageId>0,null,{timeout:120000});
      await page.waitForTimeout(1200);await page.evaluate(()=>{globalThis.__quotaErrors=[];const net=NetMgr.gInst(),dispatch=net.dispatchEvent;net.dispatchEvent=function(){try{return dispatch.apply(this,arguments);}catch(e){__quotaErrors.push(e.stack||String(e));throw e;}};ViewMgr.gInst().closeExceptPointView({[ViewConst.mainUpUi]:true});SymbolCtrl.gInst().openSymbolUI();});
      await page.waitForFunction(()=>ViewMgr.gInst().getViewByName(ViewConst.symbolui)?.cp13?.stage);await ask(11150);await page.waitForTimeout(1200);
      if(!cold){
        for(const bad of [{fightTimes:'2'},{dayKey:'2026-02-30'},{buyTimes:1}]){
          const original=raw(role),corrupt=JSON.stringify({...JSON.parse(original),...bad});write(role,corrupt);const before=state(role);
          const start=report.packets.length;await buy(0,'warm-quota-refused-'+Object.keys(bad)[0]);assert.deepEqual(state(role),before);assert.equal(raw(role),corrupt);assert.ok(!report.packets.slice(start).some(p=>p.cmd===17021));write(role,original);
        }
        const before=state(role),r=await buy(1,'native-exact50-gold');assert.equal(r.fight_times,3);assert.equal(r.buy_times,2);
        const after=state(role);assert.equal(after.wallet.res['-3'],before.wallet.res['-3']-50);assert.equal(after.mingzhao.fightTimes,3);assert.equal(after.mingzhao.buyTimes,2);assert.deepEqual(after.mingzhao.metadata,{keep:7});
        report.checks.push('Original add-attempt and confirmation mouse refuses malformed SQL and stale remaining-buy quota without payment or evidence loss; repaired native first tier costs50 gold and persists3 attempts/2 buys');
      }else{
        assert.equal(state(role).wallet.res['-3'],550);assert.equal(state(role).mingzhao.buyTimes,2);
        for(const [cost,fights,buys] of [[100,4,1],[200,5,0]]){const before=state(role),r=await buy(1,'cold-native-exact'+cost+'-gold');assert.equal(r.fight_times,fights);assert.equal(r.buy_times,buys);assert.equal(state(role).wallet.res['-3'],before.wallet.res['-3']-cost);}
        const before=state(role),sent=report.requests.length;await click(false);await page.waitForTimeout(700);assert.equal(report.requests.length,sent);assert.equal((await ask(11153)).res,0);assert.deepEqual(state(role),before);
        report.checks.push('Same persisted role cold start retains550 gold/3 attempts/2 buys; native100/200 tiers persist5 attempts/0 buys/250 gold; exhausted native and forged fourth buy cannot debit');
      }
    }
    if(!cold){for(const role of fixture.roles.filter(r=>r.broken)){role.badRaw=JSON.stringify({...JSON.parse(raw(role)),fightTimes:'2'});write(role,role.badRaw);}await fs.writeFile(fixtureFile,JSON.stringify(fixture,null,2));}
    report.nativeErrors.push(...await page.evaluate(()=>globalThis.__quotaErrors??[]));
    const failures=[];for(const f of report.failedRequests){if(f.error==='net::ERR_ABORTED'&&/\.(m4a|mp3|ogg)$/i.test(new URL(f.url).pathname)){const r=await fetch(f.url);assert.equal(r.status,200);assert.match(r.headers.get('content-type')??'',/^audio\//);const bytes=(await r.arrayBuffer()).byteLength;assert.ok(bytes>0);(report.verifiedAudioCancellations??=[]).push({...f,bytes});}else failures.push(f);}report.failedRequests=failures;
    assert.deepEqual(report.errors,[]);assert.deepEqual(report.nativeErrors,[]);assert.deepEqual(report.failedRequests,[]);report.passed=true;
  }finally{await fs.writeFile(path.join(output,'report.json'),JSON.stringify(report,null,2));await browser.close();}
  console.log(JSON.stringify({passed:true,cold,output,checks:report.checks},null,2));
}
main().catch(e=>{console.error(e);process.exitCode=1;});
