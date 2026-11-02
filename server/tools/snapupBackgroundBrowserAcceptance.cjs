'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { chromium, settings } = require('./browserRuntime.cjs');

async function main() {
  const rt = settings(), cold = process.argv.includes('--cold');
  assert.equal(rt.origin, 'http://127.0.0.1:20390'); assert.equal(process.env.WS_PORT, '20391');
  assert.ok(rt.dbFile.split(path.sep).includes('snapup-background'));
  const { Db } = await import('../src/db/db.ts');
  const { Repo } = await import('../src/db/repo.ts');
  const { Player } = await import('../src/game/player.ts');
  const { GameData } = await import('../src/data/configLoader.ts');
  const { createHero } = await import('../src/game/modules/hero.ts');
  const { snapupWeekStart } = await import('../src/game/services/snapup.ts');
  const { decode, ByteReader } = await import('../src/net/codec.ts');
  const { resourceLabelOfItem, labelToAttr, RES_ATTR } = await import('../src/game/services/attrs.ts');
  const data = new GameData(path.join(__dirname, '../data/config'));
  const recv = JSON.parse(await fs.readFile(path.join(__dirname, '../data/protocol/recv.json')));
  const dbCall = action => { const db = new Db(rt.dbFile); try { return action(new Repo(db), db); } finally { db.close(); } };
  const fixtureFile = path.join(rt.outputRoot, 'fixture.json');
  const output = path.join(rt.outputRoot, 'snapup-background-browser-' + Date.now());
  await fs.mkdir(output, { recursive: true });
  const fixture = cold ? JSON.parse(await fs.readFile(fixtureFile)) : dbCall(repo => {
    assert.equal(repo.allRoles(1).length, 0);
    const account = 'snapup_background_' + Date.now(), a = repo.findOrCreateAccount({ account, zoneId: 1 });
    const p = new Player(repo, repo.createRole({ accountId: a.id, zoneId: 1, name: '抢购后台验收', lev: 180, career: 1, sex: 1, realm: 1, gold: 0 }));
    p.set('hero', { heroes: [createHero(105010, 1, 100, 5)], next_id: 2, max_num: 100, buy_count: 0 });
    p.set('formation', { pos: { 1: 1 } });
    p.set('wallet', { res: { '-3': 100000 }, metadata: { keep: 'snapup-background' } });
    p.set('bag', { items: [], next_id: 1000, metadata: { keep: 'snapup-background' } });
    p.set('welfare',{giftBought:{11:7},snapupWeek:snapupWeekStart(Math.floor(Date.now()/1000)),metadata:{keep:'snapup-background'}});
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
    const start = report.packets.length;
    await page.evaluate(({ cmd, args }) => NetMgr.gInst().sendMsg(cmd, args), { cmd, args });
    return wait(start, cmd);
  }
  async function createPage() {
    const tab = await browser.newPage({ viewport: { width: 900, height: 1000 } });
    tab.setDefaultTimeout(120000);
    tab.on('pageerror', error => report.errors.push(error.stack || String(error)));
    tab.on('requestfailed', request => report.resources.push(request.url()));
    tab.on('response', response => { if (response.status() >= 400) report.resources.push(response.url()); });
    tab.on('websocket', ws => {
      assert.equal(new URL(ws.url()).port, '20391');
      ws.on('framereceived', frame => {
        if (typeof frame.payload === 'string') return;
        const buffer = Buffer.from(frame.payload), cmd = buffer.readUInt16LE(4);
        if (recv[cmd]) report.packets.push({ cmd, data: decode(recv[cmd], new ByteReader(buffer.subarray(6))) });
      });
    });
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
      globalThis.__snapupBackgroundErrors = [];
      const net = NetMgr.gInst(), dispatch = net.dispatchEvent;
      net.dispatchEvent = function(event) { try { return dispatch.apply(this, arguments); } catch (error) { __snapupBackgroundErrors.push(error.stack || String(error)); throw error; } };
      ViewMgr.gInst().closeExceptPointView({ [ViewConst.mainUpUi]: true });
    });
    await ask(19026,{activity_id:5});
  }
  async function disconnect() {
    report.nativeErrors.push(...await page.evaluate(() => __snapupBackgroundErrors));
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
  async function openShop() {
    await clearPopups();
    await page.evaluate(() => DesenoActivityCtrl.gInst().openDesenoActivityUi(4));
    await page.waitForFunction(() => ViewMgr.gInst().getViewByName(ViewConst.desenoActivityUi)?.m_pageGroup?.[4]?.shopList?.numElements > 0);
    await page.evaluate(() => {
      const v=ViewMgr.gInst().getViewByName(ViewConst.desenoActivityUi).m_pageGroup[4],list=v.shopList,idx=v.listCollection.source.findIndex(r=>r.gift_id===201);
      if(idx<0)throw Error('Missing native SKU201');list.validateNow();const row=list.getVirtualElementAt(idx);row.validateNow();
      const viewport=v.content.viewport;viewport.scrollV=Math.min(Math.max(0,row.y),Math.max(0,viewport.contentHeight-viewport.height));list.validateNow();globalThis.__snapCard=list.getVirtualElementAt(idx);
    });
    await page.waitForFunction(() => __snapCard?.data?.gift_id===201 && __snapCard.buyBtn?.stage);
    await page.waitForTimeout(600);
  }
  async function clickShop() {
    const point=await page.evaluate(() => {
      const button=__snapCard.buyBtn,bounds=button.getTransformedBounds(button.stage),canvas=document.querySelector('canvas').getBoundingClientRect();
      return {x:canvas.left+(bounds.x+bounds.width/2)*canvas.width/button.stage.stageWidth,y:canvas.top+(bounds.y+bounds.height/2)*canvas.height/button.stage.stageHeight};
    });
    await page.mouse.click(point.x,point.y);
  }
  async function shot(name) { await page.waitForTimeout(800); await page.screenshot({ path: path.join(output, name + '.png') }); }
  try {
    await login();
    if(cold) {
      assert.deepEqual(state(),fixture.state);
      assert.equal((await ask(12302,{type:0,reward_id:201})).res,0);
      assert.deepEqual(state(),fixture.state);
      assert.equal((await ask(19026,{activity_id:5})).buy_list.find(row=>row.shop_id===201).num,3);
      await openShop(); assert.equal(await page.evaluate(()=>__snapCard.buyBtn.enabled),false); await shot('actual-restart-sold-out');
      report.checks.push('Actual same-database restart keeps exact quota3, debit and rewards, unrelated claims and metadata; original sold-out button and duplicate rejection agree');
    } else {
      const credit=value=>({money:value.wallet.res[RES_ATTR.money]??0,daily:value.wallet.res[RES_ATTR.every_day_charge]??0,total:value.recharge.total_yuan,days:value.welfare.chargeDays});
      const creditBefore=credit(state());
      for(let n=1;n<=3;n++) {
        await openShop(); assert.equal(await page.evaluate(()=>__snapCard.buyBtn.enabled),true);
        const expected=expectedAward(state(),data.record('activity_gift_snap_up_data','2',100011).award);expected['asset:'+RES_ATTR.gold]-=1980;
        const start=report.packets.length;await clickShop();assert.equal((await wait(start,12302)).res,1);
        assert.deepEqual(balances(state()),expected);assert.equal(state().welfare.giftBought['201'],n);
      }
      const expectedReward=balances(state());assert.deepEqual(credit(state()),creditBefore);
      assert.equal(state().welfare.giftBought['11'],7);assert.deepEqual(state().welfare.metadata,{keep:'snapup-background'});
      assert.equal((await ask(12302,{type:0,reward_id:201})).res,0);
      report.checks.push('Three true mouse original SKU201 purchases each debit1980 first and grant all exact day150 configured rewards; quota3 rejects fourth, paid counters and unrelated gift11=7 unchanged');

      const original = record('welfare'), settingsBefore = record('systemSettings'); injected = original;
      dbCall((_repo, db) => db.run('UPDATE role_module SET data=? WHERE rid=? AND module=?', JSON.stringify({...JSON.parse(original.data),snapupWeek:'invalid'}), fixture.rid, 'welfare'));
      assert.deepEqual((await ask(19026,{activity_id:5})).buy_list,[]);
      candidate = await createPage(); const start = report.packets.length;
      await candidate.evaluate(() => LoginCtrl.gInst().connectServer());
      assert.equal((await wait(start, 10006)).code, 0);
      await candidate.close(); candidate = undefined;
      assert.equal(JSON.parse(record('welfare').data).snapupWeek, 'invalid');
      await page.waitForTimeout(26000);
      assert.equal(JSON.parse(record('welfare').data).snapupWeek, 'invalid');
      const settings = { ...JSON.parse(settingsBefore.data), snapupBackgroundProbe: 1 };
      assert.equal((await ask(11102, { content: JSON.stringify(settings) })).res, 0);
      assert.deepEqual(record('systemSettings'), settingsBefore);
      assert.equal(JSON.parse(record('welfare').data).snapupWeek, 'invalid');
      report.checks.push('Warm corrupt SQL survives actual takeover saveAll, 26 seconds of real background saves and a refused settings transaction');

      await disconnect(); assert.equal(JSON.parse(record('welfare').data).snapupWeek, 'invalid');
      await new Promise(resolve => setTimeout(resolve, 12000));
      assert.equal(JSON.parse(record('welfare').data).snapupWeek, 'invalid');
      dbCall((_repo, db) => db.run('UPDATE role_module SET data=?,updated_at=? WHERE rid=? AND module=?', original.data, original.updated_at, fixture.rid, 'welfare'));
      injected = undefined;
      await until(() => record('welfare').updated_at > original.updated_at, 'Retained quota pending did not retry after repair', 25000);
      assert.deepEqual(state().welfare, JSON.parse(original.data));
      assert.deepEqual(balances(state()), expectedReward);
      report.checks.push('Real socket close and twelve actual offline seconds preserve malformed quota SQL; after restoring only the injected row world retry persists exact pending welfare quota');
      await login();
      assert.equal((await ask(12302, { type:0, reward_id:201 })).res, 0);
      assert.deepEqual(balances(state()), expectedReward);
      await openShop();assert.equal(await page.evaluate(()=>__snapCard.buyBtn.enabled),false);await shot('repaired-reentry-sold-out');
      await disconnect();
      await fs.writeFile(fixtureFile, JSON.stringify({ ...fixture, state: state() }));
      report.checks.push('Reentry keeps original weekly quota and unrelated claims and exact balances without duplicate rewards');
    }
    if (page) report.nativeErrors.push(...await page.evaluate(() => __snapupBackgroundErrors));
    assert.deepEqual(report.errors, []); assert.deepEqual(report.nativeErrors, []); assert.deepEqual(report.resources, []);
    report.passed = true;
  } catch (error) {
    report.failure = error.stack || String(error); process.exitCode = 1;
    await page?.screenshot({ path: path.join(output, 'failure.png') }).catch(() => {});
  } finally {
    // Restore only this isolated probe's injected row on a failed verification.
    if (injected) dbCall((_repo, db) => db.run('UPDATE role_module SET data=?,updated_at=? WHERE rid=? AND module=?', injected.data, injected.updated_at, fixture.rid, 'welfare'));
    await candidate?.close().catch(() => {});
    await fs.writeFile(path.join(output, 'report.json'), JSON.stringify(report, (_key, value) => typeof value === 'bigint' ? String(value) : value, 2));
    await browser.close();
  }
  console.log(JSON.stringify({ output, passed: report.passed, checks: report.checks, failure: report.failure }));
}
main().catch(error => { console.error(error); process.exitCode = 1; });
