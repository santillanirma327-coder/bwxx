'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { chromium, settings } = require('./browserRuntime.cjs');

async function main() {
  const rt = settings(), cold = process.argv.includes('--cold');
  assert.equal(rt.origin, 'http://127.0.0.1:20410'); assert.equal(process.env.WS_PORT, '20411');
  assert.ok(rt.dbFile.split(path.sep).includes('recharge-reward-bounds'));
  const { Db } = await import('../src/db/db.ts');
  const { Repo } = await import('../src/db/repo.ts');
  const { Player } = await import('../src/game/player.ts');
  const { GameData } = await import('../src/data/configLoader.ts');
  const { createHero } = await import('../src/game/modules/hero.ts');
  const { decode, ByteReader } = await import('../src/net/codec.ts');
  const { resourceLabelOfItem, labelToAttr, RES_ATTR } = await import('../src/game/services/attrs.ts');
  const data = new GameData(path.join(__dirname, '../data/config'));
  const recv = JSON.parse(await fs.readFile(path.join(__dirname, '../data/protocol/recv.json')));
  const dbCall = action => { const db = new Db(rt.dbFile); try { return action(new Repo(db), db); } finally { db.close(); } };
  const fixtureFile = path.join(rt.outputRoot, 'fixture.json');
  const output = path.join(rt.outputRoot, 'recharge-reward-bounds-browser-' + Date.now());
  await fs.mkdir(output, { recursive: true });
  const fixture = cold ? JSON.parse(await fs.readFile(fixtureFile)) : dbCall(repo => {
    assert.equal(repo.allRoles(1).length, 0);
    const account = 'recharge_reward_bounds_' + Date.now(), a = repo.findOrCreateAccount({ account, zoneId: 1 });
    const p = new Player(repo, repo.createRole({ accountId: a.id, zoneId: 1, name: '充值后台验收', lev: 180, career: 1, sex: 1, realm: 1, gold: 0 }));
    p.set('hero', { heroes: [createHero(105010, 1, 100, 5)], next_id: 2, max_num: 100, buy_count: 0 });
    p.set('formation', { pos: { 1: 1 } });
    p.set('wallet', { res: { '-3': 100000 }, metadata: { keep: 'recharge-reward-bounds' } });
    p.set('bag', { items: [], next_id: 1000, metadata: { keep: 'recharge-reward-bounds' } });
    p.set('recharge', { total_yuan:0, reward_his:[], is_reward_dfc:0, six_time:0, hundred_time:0, gift_bought:[], privilege:{}, privilege_bought:{}, task_taken:[1], vip_gift_bought:[], vip_cum:{recruitFamous:3}, metadata:{keep:'recharge-reward-bounds'} });
    const tiers=data.records('welfare_data','4');
    p.set('olGift',{loginTime:Math.floor(Date.now()/1000),lastTick:Math.floor(Date.now()/1000),onlineTime:tiers.reduce((n,r)=>n+r.ol_time,0),claimed:tiers.map(r=>r.id),version:2});
    assert.equal(p.flush(true), true);
    return { account, rid: p.rid };
  });
  const state = () => dbCall(repo => Object.fromEntries(['welfare', 'wallet', 'bag', 'recharge'].map(key => [key, repo.loadModule(fixture.rid, key, undefined)])));
  const report = { cold, passed: false, checks: [], errors: [], nativeErrors: [], resources: [], packets: [] };
  const balances = value => {
    const result = {};
    for (const [id, num] of Object.entries(value.wallet.res)) result['asset:' + id] = num;
    for (const item of value.bag.items) result['item:' + item.base_id] = (result['item:' + item.base_id] || 0) + item.num;
    return result;
  };
  const expectedAward = (before, award) => {
    const expected = balances(before);
    for (const entry of Object.values(award)) {
      assert.equal(entry.type, 'gain');
      const label = entry.label === 'item' ? resourceLabelOfItem(entry.base_id) : entry.label;
      const key = label ? 'asset:' + labelToAttr(label) : 'item:' + entry.base_id;
      if (label) assert.ok(labelToAttr(label) !== undefined);
      expected[key] = (expected[key] || 0) + entry.num;
    }
    return expected;
  };
  const browser = await chromium.launch({ headless: true });
  let page;
  async function until(check, message, timeout = 30000) {
    const deadline = Date.now() + timeout;
    while (Date.now() < deadline) { if (await check()) return; await new Promise(resolve => setTimeout(resolve, 250)); }
    throw Error(message);
  }
  async function wait(start, cmd) {
    let packet;
    await until(() => !!(packet = report.packets.slice(start).find(row => row.cmd === cmd)), 'Missing protocol ' + cmd);
    return packet.data;
  }
  async function ask(cmd, args = {}) {
    if(cmd===12302)args={type:0,...args};
    const start = report.packets.length;
    await page.evaluate(({ cmd, args }) => NetMgr.gInst().sendMsg(cmd, args), { cmd, args });
    return wait(start, cmd);
  }
  async function createPage() {
    const tab = await browser.newPage({ viewport: { width: 900, height: 1000 } });
    tab.on('pageerror', error => report.errors.push(error.stack || String(error)));
    tab.on('requestfailed', request => report.resources.push(request.url()));
    tab.on('response', response => { if (response.status() >= 400) report.resources.push(response.url()); });
    tab.on('websocket', ws => {
      assert.equal(new URL(ws.url()).port, '20411');
      ws.on('framereceived', frame => {
        if (typeof frame.payload === 'string') return;
        const buffer = Buffer.from(frame.payload), cmd = buffer.readUInt16LE(4);
        if (recv[cmd]) report.packets.push({ cmd, data: decode(recv[cmd], new ByteReader(buffer.subarray(6))) });
      });
    });
    tab.setDefaultTimeout(120000);
    await tab.goto(rt.origin + '/index.html');
    await tab.waitForFunction(() => globalThis.LoginCtrl?.gLoginCtrl?.m_sltPoy);
    await tab.evaluate(account => LoginCtrl.gInst().startLogin(account), fixture.account);
    await tab.waitForFunction(() => !!LoginCtrl.gInst().m_curSelectServerData);
    return tab;
  }
  async function login() {
    page = await createPage();
    await page.evaluate(() => LoginCtrl.gInst().connectServer());
    await page.waitForFunction(() => !!RoleCtrl.gInst().getRoleInfo() && HangupCtrl.gInst().m_curStageId > 0, null, { timeout: 120000 });
    await page.evaluate(() => {
      globalThis.__rechargeBackgroundErrors = [];
      const net = NetMgr.gInst(), dispatch = net.dispatchEvent;
      net.dispatchEvent = function(event) { try { return dispatch.apply(this, arguments); } catch (error) { __rechargeBackgroundErrors.push(error.stack || String(error)); throw error; } };
      ViewMgr.gInst().closeExceptPointView({ [ViewConst.mainUpUi]: true });
    });
    await ask(12301);
  }
  async function disconnect() {
    report.nativeErrors.push(...await page.evaluate(() => __rechargeBackgroundErrors));
    await page.close(); page = undefined;
    await until(async () => (await (await fetch(rt.origin + '/health')).json()).online === 0, 'Owning socket did not disconnect');
  }
  async function clearPopups() {
    for (let i = 0; i < 5; i++) {
      await page.waitForTimeout(500);
      await page.evaluate(() => { const view = ViewMgr.gInst().getViewByName(ViewConst.backpackGetAwardTipsUi); if (view?.visible) view.closeGetAwardUi(); });
    }
    await page.evaluate(() => ViewMgr.gInst().closeExceptPointView({ [ViewConst.mainUpUi]: true }));
  }
  async function openCharge() {
    await clearPopups();
    await page.evaluate(() => RechargeCtrl.gInst().showRechargeView(RechargeConst.tabType.charge));
    await page.waitForFunction(() => !!ViewMgr.gInst().getViewByName(ViewConst.rechargeHallUi)?.m_pageGroup?.[RechargeConst.tabType.charge]?.viewGroup?.getChildByName('rechargeBtn1'));
    await page.waitForTimeout(600);
  }
  async function clickCharge() {
    const point=await page.evaluate(() => {
      const button=ViewMgr.gInst().getViewByName(ViewConst.rechargeHallUi).m_pageGroup[RechargeConst.tabType.charge].viewGroup.getChildByName('rechargeBtn1');
      const bounds=button.getTransformedBounds(button.stage),canvas=document.querySelector('canvas').getBoundingClientRect();
      return {x:canvas.left+(bounds.x+bounds.width/2)*canvas.width/button.stage.stageWidth,y:canvas.top+(bounds.y+bounds.height/2)*canvas.height/button.stage.stageHeight};
    });
    await page.mouse.click(point.x,point.y);
  }
  async function shot(name) { await page.waitForTimeout(800); await page.screenshot({ path: path.join(output, name + '.png') }); }
  const MAX=0xffffffff;
  async function setResource(attr,value){
    const delta=value-(state().wallet.res[attr]??0);if(delta)await ask(10110,{cmd:'获得资源 '+attr+' '+delta});
    assert.equal((await ask(11102,{content:JSON.stringify({rechargeBounds:1})})).res,1);
    assert.equal(state().wallet.res[attr],value);
  }
  async function rejected(cmd,args,mouse=false){
    const before=state();if(mouse)await openCharge();const start=report.packets.length;
    if(mouse){await clickCharge();assert.equal((await wait(start,12302)).res,0);}else assert.equal((await ask(cmd,args)).res,0);
    assert.deepEqual(state(),before);
    assert.deepEqual(report.packets.slice(start).filter(p=>[17021,12011,31001].includes(p.cmd)||p.cmd===cmd&&p.data.res===1),[]);
  }
  const credit=value=>({money:value.wallet.res['-59']??0,daily:value.wallet.res['-61']??0,total:value.recharge.total_yuan,days:value.welfare.chargeDays});
  try{
    await login();
    if(cold){
      assert.deepEqual(state(),fixture.state);
      await rejected(12302,{reward_id:1});await rejected(12302,{type:3,reward_id:7});await rejected(12302,{reward_id:71});
      assert.equal(state().wallet.res['-3'],MAX);assert.equal(state().wallet.res['-2'],MAX);
      await openCharge();await shot('actual-restart-recharge-bounds');
      report.checks.push('Actual same-database server restart restores exact full wallet, daily claim, privilege quota, cash counters, VIP tasks and metadata; all repeat/overflow requests remain rejected');
    }else{
      await setResource(RES_ATTR.gold,MAX);await rejected(12302,{reward_id:1},true);await shot('full-wallet-original-topup-refused');
      const denied=state();await page.waitForTimeout(26000);assert.deepEqual(state(),denied);
      report.checks.push('True original six-yuan button at full gold wallet refuses without paid credit, card/VIP progress, success or reward; twenty-six actual background seconds preserve state');
      await setResource(RES_ATTR.gold,MAX-66);await openCharge();
      const before=state(),expected=balances(before);expected['asset:-3']+=66;expected['asset:-59']=(expected['asset:-59']||0)+6;expected['asset:-61']=(expected['asset:-61']||0)+6;
      let start=report.packets.length;await clickCharge();assert.equal((await wait(start,12302)).res,1);
      assert.deepEqual(balances(state()),expected);assert.equal(state().recharge.total_yuan,6);assert.equal(state().welfare.chargeDays.length,1);
      await until(()=>report.packets.slice(start).some(p=>p.cmd===12011&&p.data.gold===MAX),'Exact topup role packet missing');
      await clearPopups();await rejected(12302,{reward_id:1});
      report.checks.push('After spending exactly66 gold, true original button grants66 to uint32 maximum, credits exactly6 money/daily/total and one paid day; next purchase refuses');
      await setResource(RES_ATTR.gold,100000);assert.equal((await ask(12302,{reward_id:14})).res,1);await clearPopups();
      await setResource(RES_ATTR.gold,MAX);await setResource(RES_ATTR.coin,MAX);await rejected(12302,{type:3,reward_id:7});
      await setResource(RES_ATTR.gold,MAX-200);await rejected(12302,{type:3,reward_id:7});
      await setResource(RES_ATTR.coin,MAX-1000000);
      const dailyBefore=state(),dailyExpected=expectedAward(dailyBefore,data.record('charge_first_acc_data','2',7).award);
      assert.equal((await ask(12302,{type:3,reward_id:7})).res,1);assert.deepEqual(balances(state()),dailyExpected);assert.deepEqual(credit(state()),credit(dailyBefore));
      await clearPopups();await rejected(12302,{type:3,reward_id:7});
      report.checks.push('Original daily eighteen-yuan award refuses both full gold and coin, then grants all configured items plus200 gold/1000000 coin exactly once with paid credit unchanged');
      const privilegeBefore=state();await rejected(12302,{reward_id:71});assert.deepEqual(state(),privilegeBefore);
      await setResource(RES_ATTR.coin,MAX-100000);await setResource(RES_ATTR.gold,MAX-66);
      const privBefore=state(),privExpected=expectedAward(privBefore,data.record('privilege_data','1',71).award);privExpected['asset:-3']-=data.record('charge_data','product',71).price*10;
      assert.equal((await ask(12302,{reward_id:71})).res,1);assert.deepEqual(balances(state()),privExpected);assert.deepEqual(credit(state()),credit(privBefore));
      assert.equal(state().recharge.privilege_bought['71'],1);await clearPopups();await rejected(12302,{reward_id:71});
      await setResource(RES_ATTR.gold,MAX);
      report.checks.push('Original privilege71 coin overflow preserves gold, all items, expiry and quota; after room is made full upfront gold cost and complete award commit once without cash progress');
      assert.deepEqual(state().recharge.metadata,{keep:'recharge-reward-bounds'});
      await openCharge();await shot('exact-boundary-recharge');await disconnect();await login();
      await rejected(12302,{reward_id:1});await rejected(12302,{type:3,reward_id:7});await rejected(12302,{reward_id:71});
      await disconnect();await fs.writeFile(fixtureFile,JSON.stringify({...fixture,state:state()}));
      report.checks.push('Actual disconnect/reentry preserves exact claims and balances without repeat rewards');
    }
    if (page) report.nativeErrors.push(...await page.evaluate(() => __rechargeBackgroundErrors));
    assert.deepEqual(report.errors, []); assert.deepEqual(report.nativeErrors, []); assert.deepEqual(report.resources, []);
    report.passed = true;
  } catch (error) {
    report.failure = error.stack || String(error); process.exitCode = 1;
    await page?.screenshot({ path: path.join(output, 'failure.png') }).catch(() => {});
  } finally {
    await fs.writeFile(path.join(output, 'report.json'), JSON.stringify(report, (_key, value) => typeof value === 'bigint' ? String(value) : value, 2));
    await browser.close();
  }
  console.log(JSON.stringify({ output, passed: report.passed, checks: report.checks, failure: report.failure }));
}
main().catch(error => { console.error(error); process.exitCode = 1; });
