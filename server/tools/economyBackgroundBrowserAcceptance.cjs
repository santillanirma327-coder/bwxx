'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { chromium, settings } = require('./browserRuntime.cjs');

async function main() {
  const rt = settings(), cold = process.argv.includes('--cold');
  const key = process.env.ECONOMY_BACKGROUND_KEY; assert.ok(['wallet','bag'].includes(key));
  const port = key === 'wallet' ? 20420 : 20430;
  assert.equal(rt.origin, 'http://127.0.0.1:' + port); assert.equal(process.env.WS_PORT, String(port+1));
  assert.ok(rt.dbFile.split(path.sep).includes('economy-background-' + key));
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
  const output = path.join(rt.outputRoot, 'economy-background-browser-' + Date.now());
  await fs.mkdir(output, { recursive: true });
  const fixture = cold ? JSON.parse(await fs.readFile(fixtureFile)) : dbCall(repo => {
    assert.equal(repo.allRoles(1).length, 0);
    const account = 'economy_background_' + Date.now(), a = repo.findOrCreateAccount({ account, zoneId: 1 });
    const p = new Player(repo, repo.createRole({ accountId: a.id, zoneId: 1, name: '经济后台验收', lev: 180, career: 1, sex: 1, realm: 1, gold: 0 }));
    p.set('hero', { heroes: [createHero(105010, 1, 100, 5)], next_id: 2, max_num: 100, buy_count: 0 });
    p.set('formation', { pos: { 1: 1 } });
    p.set('wallet', { res: { '-3': 100000 }, metadata: { keep: 'economy-background' } });
    p.set('bag', { items: [], next_id: 1000, metadata: { keep: 'economy-background' } });
    p.set('recharge', { total_yuan:0, reward_his:[], is_reward_dfc:0, six_time:0, hundred_time:0, gift_bought:[], privilege:{71:Math.floor(Date.now()/1000)+86400}, privilege_bought:{71:1}, task_taken:[1], vip_gift_bought:[], vip_cum:{recruitFamous:3}, metadata:{keep:'economy-background'} });
    const tiers=data.records('welfare_data','4');
    p.set('olGift',{loginTime:Math.floor(Date.now()/1000),lastTick:Math.floor(Date.now()/1000),onlineTime:tiers.reduce((n,r)=>n+r.ol_time,0),claimed:tiers.map(r=>r.id),version:2});
    assert.equal(p.flush(true), true);
    return { account, rid: p.rid };
  });
  const state = () => dbCall(repo => Object.fromEntries(['welfare', 'wallet', 'bag', 'recharge'].map(key => [key, repo.loadModule(fixture.rid, key, undefined)])));
  const record = key => dbCall((_repo, db) => db.get('SELECT data,updated_at FROM role_module WHERE rid=? AND module=?', fixture.rid, key));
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
  let page, candidate, injected;
  async function until(check, message, timeout = 120000) {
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
      assert.equal(new URL(ws.url()).port, String(port+1));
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
  try {
    await login();
    if (cold) {
      assert.deepEqual(state(),fixture.state);
      assert.equal((await ask(12302,{type:1,reward_id:1})).res,0);
      assert.deepEqual(state(),fixture.state);
      await openCharge(); await shot('actual-restart-recharge');
      report.checks.push('Actual same-database restart restores exact recharge claims, paid counters, privileges, VIP progress and metadata; duplicate first-charge reward refused');
    } else {
      await openCharge(); const before=state();
      let start=report.packets.length; await clickCharge();
      assert.equal((await wait(start,12302)).res,1);
      const paid=state(),expectedPaid=balances(before);
      expectedPaid['asset:'+RES_ATTR.gold]=(expectedPaid['asset:'+RES_ATTR.gold]||0)+66;
      expectedPaid['asset:'+RES_ATTR.money]=(expectedPaid['asset:'+RES_ATTR.money]||0)+6;
      expectedPaid['asset:'+RES_ATTR.every_day_charge]=(expectedPaid['asset:'+RES_ATTR.every_day_charge]||0)+6;
      assert.deepEqual(balances(paid),expectedPaid);
      assert.equal(paid.recharge.total_yuan,6); assert.ok(paid.recharge.six_time>946684800);
      assert.equal(paid.welfare.chargeDays.length,1);
      await clearPopups();
      const expectedReward=expectedAward(paid,data.record('charge_first_acc_data','2',1).award);
      assert.equal((await ask(12302,{type:1,reward_id:1})).res,1);
      assert.deepEqual(balances(state()),expectedReward);
      assert.deepEqual(state().recharge.reward_his,[1]);
      assert.deepEqual(state().recharge.metadata,{keep:'economy-background'});
      assert.deepEqual(state().recharge.vip_cum,{recruitFamous:3});
      assert.deepEqual(state().recharge.task_taken,[1]);
      assert.equal(state().recharge.privilege_bought['71'],1);
      report.checks.push('Original ordinary-six-yuan recharge button clicked with real mouse: exact66 gold,6 money/daily/total and paid day; original first-charge reward exact, VIP/privilege evidence preserved');

      const original = record(key), originalState = state(), settingsBefore = record('systemSettings'); injected = original;
      const expectedPending=balances(originalState), assetKey=key==='wallet'?'asset:'+RES_ATTR.gold:'item:1000080';
      expectedPending[assetKey]=(expectedPending[assetKey]||0)+13;
      dbCall((_repo, db) => db.run('UPDATE role_module SET data=? WHERE rid=? AND module=?', '{broken', fixture.rid, key));
      await ask(10110,{cmd:key==='wallet'?'获得资源 -3 13':'获得物品 1000080 13'});
      assert.equal((await ask(30107,{card_id:103002})).res,0);
      candidate = await createPage(); start = report.packets.length;
      await candidate.bringToFront();
      await candidate.evaluate(() => LoginCtrl.gInst().connectServer());
      assert.equal((await wait(start, 10006)).code, 0);
      await candidate.close(); candidate = undefined;
      await page.bringToFront();
      assert.equal(record(key).data, '{broken');
      await page.waitForTimeout(26000);
      assert.equal(record(key).data, '{broken');
      const settings = { ...JSON.parse(settingsBefore.data), economyBackgroundProbe: key };
      assert.equal((await ask(11102, { content: JSON.stringify(settings) })).res, 0);
      assert.deepEqual(record('systemSettings'), settingsBefore);
      assert.equal(record(key).data, '{broken');
      report.checks.push('Warm corrupt SQL survives actual takeover saveAll, 26 seconds of real background saves and a refused settings transaction');

      await disconnect(); assert.equal(record(key).data, '{broken');
      await new Promise(resolve => setTimeout(resolve, 12000));
      assert.equal(record(key).data, '{broken');
      dbCall((_repo, db) => db.run('UPDATE role_module SET data=?,updated_at=? WHERE rid=? AND module=?', original.data, original.updated_at, fixture.rid, key));
      injected = undefined;
      await until(() => record(key).updated_at > original.updated_at, 'Retained ' + key + ' pending did not retry after repair', 25000);
      const recovered=state();
      assert.deepEqual(recovered.recharge, originalState.recharge);
      assert.deepEqual(recovered.welfare, originalState.welfare);
      assert.deepEqual(balances(recovered), expectedPending);
      assert.deepEqual(recovered.wallet.metadata, originalState.wallet.metadata);
      assert.deepEqual(recovered.bag.metadata, originalState.bag.metadata);
      assert.deepEqual(recovered[key==='wallet'?'bag':'wallet'],originalState[key==='wallet'?'bag':'wallet']);
      report.checks.push('Real socket close and twelve actual offline seconds preserve malformed '+key+' SQL; restoring only the injected row lets world retry persist exact +13 pending, claims and metadata');
      await login();
      assert.equal((await ask(12302, { type:1, reward_id:1 })).res, 0);
      assert.deepEqual(balances(state()), expectedPending);
      await openCharge(); await shot('repaired-reentry-recharge');
      await disconnect();
      await fs.writeFile(fixtureFile, JSON.stringify({ ...fixture, state: state() }));
      report.checks.push('Reentry keeps original first-charge claims, paid and VIP/privilege evidence and exact balances without duplicate rewards');
    }
    if (page) report.nativeErrors.push(...await page.evaluate(() => __rechargeBackgroundErrors));
    assert.deepEqual(report.errors, []); assert.deepEqual(report.nativeErrors, []); assert.deepEqual(report.resources, []);
    report.passed = true;
  } catch (error) {
    report.failure = error.stack || String(error); process.exitCode = 1;
    await page?.screenshot({ path: path.join(output, 'failure.png') }).catch(() => {});
  } finally {
    // Restore only this isolated probe's injected row on a failed verification.
    if (injected) dbCall((_repo, db) => db.run('UPDATE role_module SET data=?,updated_at=? WHERE rid=? AND module=?', injected.data, injected.updated_at, fixture.rid, key));
    await candidate?.close().catch(() => {});
    await fs.writeFile(path.join(output, 'report.json'), JSON.stringify(report, (_key, value) => typeof value === 'bigint' ? String(value) : value, 2));
    await browser.close();
  }
  console.log(JSON.stringify({ output, passed: report.passed, checks: report.checks, failure: report.failure }));
}
main().catch(error => { console.error(error); process.exitCode = 1; });
