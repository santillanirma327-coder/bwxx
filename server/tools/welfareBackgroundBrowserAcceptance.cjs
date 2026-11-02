'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { chromium, settings } = require('./browserRuntime.cjs');

async function main() {
  const rt = settings(), cold = process.argv.includes('--cold');
  assert.equal(rt.origin, 'http://127.0.0.1:20360'); assert.equal(process.env.WS_PORT, '20361');
  assert.ok(rt.dbFile.split(path.sep).includes('welfare-background'));
  const { Db } = await import('../src/db/db.ts');
  const { Repo } = await import('../src/db/repo.ts');
  const { Player } = await import('../src/game/player.ts');
  const { GameData } = await import('../src/data/configLoader.ts');
  const { createHero } = await import('../src/game/modules/hero.ts');
  const { decode, ByteReader } = await import('../src/net/codec.ts');
  const { resourceLabelOfItem, labelToAttr } = await import('../src/game/services/attrs.ts');
  const data = new GameData(path.join(__dirname, '../data/config'));
  const recv = JSON.parse(await fs.readFile(path.join(__dirname, '../data/protocol/recv.json')));
  const dbCall = action => { const db = new Db(rt.dbFile); try { return action(new Repo(db), db); } finally { db.close(); } };
  const fixtureFile = path.join(rt.outputRoot, 'fixture.json');
  const output = path.join(rt.outputRoot, 'welfare-background-browser-' + Date.now());
  await fs.mkdir(output, { recursive: true });
  const fixture = cold ? JSON.parse(await fs.readFile(fixtureFile)) : dbCall(repo => {
    assert.equal(repo.allRoles(1).length, 0);
    const account = 'welfare_background_' + Date.now(), a = repo.findOrCreateAccount({ account, zoneId: 1 });
    const p = new Player(repo, repo.createRole({ accountId: a.id, zoneId: 1, name: '福利后台验收', lev: 180, career: 1, sex: 1, realm: 1, gold: 0 }));
    p.set('hero', { heroes: [createHero(105010, 1, 100, 5)], next_id: 2, max_num: 100, buy_count: 0 });
    p.set('formation', { pos: { 1: 1 } });
    p.set('wallet', { res: { '-3': 100000 }, metadata: { keep: 'welfare-background' } });
    p.set('bag', { items: [], next_id: 1000, metadata: { keep: 'welfare-background' } });
    p.set('welfare', { metadata: { keep: 'welfare-background' } });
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
    tab.on('pageerror', error => report.errors.push(error.stack || String(error)));
    tab.on('requestfailed', request => report.resources.push(request.url()));
    tab.on('response', response => { if (response.status() >= 400) report.resources.push(response.url()); });
    tab.on('websocket', ws => {
      assert.equal(new URL(ws.url()).port, '20361');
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
      globalThis.__welfareBackgroundErrors = [];
      const net = NetMgr.gInst(), dispatch = net.dispatchEvent;
      net.dispatchEvent = function(event) { try { return dispatch.apply(this, arguments); } catch (error) { __welfareBackgroundErrors.push(error.stack || String(error)); throw error; } };
      ViewMgr.gInst().closeExceptPointView({ [ViewConst.mainUpUi]: true });
    });
    await ask(30105); await ask(12303);
  }
  async function disconnect() {
    report.nativeErrors.push(...await page.evaluate(() => __welfareBackgroundErrors));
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
  async function clickMonth() {
    const point = await page.evaluate(() => {
      const view = ViewMgr.gInst().getViewByName(ViewConst.welfareUi).m_pageGroup[1];
      const index = WelfareCtrl.gInst().getCurlModel().getMonthCardList().findIndex(card => card.month_id === 103002) + 1;
      const button = view['getBtn' + index], bounds = button.getTransformedBounds(button.stage), canvas = document.querySelector('canvas').getBoundingClientRect();
      return { x: canvas.left + (bounds.x + bounds.width / 2) * canvas.width / button.stage.stageWidth, y: canvas.top + (bounds.y + bounds.height / 2) * canvas.height / button.stage.stageHeight };
    });
    await page.mouse.click(point.x, point.y);
  }
  async function openMonth() {
    await clearPopups();
    await page.evaluate(() => WelfareCtrl.gInst().openWelfareUi(1));
    await page.waitForFunction(() => !!ViewMgr.gInst().getViewByName(ViewConst.welfareUi)?.m_pageGroup?.[1]?.getBtn1);
    await page.waitForTimeout(600);
  }
  async function shot(name) { await page.waitForTimeout(800); await page.screenshot({ path: path.join(output, name + '.png') }); }
  try {
    await login();
    if (cold) {
      assert.deepEqual(state(), fixture.state);
      assert.equal((await ask(12304, { reward_id: 1 })).res, 0);
      assert.equal((await ask(30107, { card_id: 103002 })).res, 0);
      assert.deepEqual(state(), fixture.state);
      await openMonth(); await shot('actual-restart-month-claimed');
      report.checks.push('Actual same-database server restart restores exact welfare/economy/metadata and refuses fund/month duplicates');
    } else {
      assert.equal((await ask(12302, { type: 0, reward_id: 81 })).res, 1);
      await openMonth();
      const beforeMonth = state(), expectedMonth = expectedAward(beforeMonth, data.record('welfare_data', '2', 103002).days_award);
      let start = report.packets.length; await clickMonth();
      assert.equal((await wait(start, 30107)).res, 1); assert.deepEqual(balances(state()), expectedMonth);
      await clearPopups();
      const beforeFund = state(), expectedFund = expectedAward(beforeFund, data.record('charge_fund_data', '2', 1).award);
      assert.equal((await ask(12304, { reward_id: 1 })).res, 1);
      assert.deepEqual(balances(state()), expectedFund); assert.deepEqual(state().welfare.premiumGot, [1]);
      assert.deepEqual(state().welfare.metadata, { keep: 'welfare-background' });
      report.checks.push('Real fund81 purchase, true mouse month reward and original fund day-one request grant exact configured rewards with persistent claims');

      const original = record('welfare'), settingsBefore = record('systemSettings'); injected = original;
      dbCall((_repo, db) => db.run('UPDATE role_module SET data=? WHERE rid=? AND module=?', '{broken', fixture.rid, 'welfare'));
      assert.deepEqual((await ask(30105)).card_list, []);
      candidate = await createPage(); start = report.packets.length;
      await candidate.evaluate(() => LoginCtrl.gInst().connectServer());
      assert.equal((await wait(start, 10006)).code, 0);
      await candidate.close(); candidate = undefined;
      assert.equal(record('welfare').data, '{broken');
      await page.waitForTimeout(26000);
      assert.equal(record('welfare').data, '{broken');
      const settings = { ...JSON.parse(settingsBefore.data), welfareBackgroundProbe: 1 };
      assert.equal((await ask(11102, { content: JSON.stringify(settings) })).res, 0);
      assert.deepEqual(record('systemSettings'), settingsBefore);
      assert.equal(record('welfare').data, '{broken');
      report.checks.push('Warm corrupt SQL survives actual takeover saveAll, 26 seconds of real background saves and a refused settings transaction');

      await disconnect(); assert.equal(record('welfare').data, '{broken');
      await new Promise(resolve => setTimeout(resolve, 12000));
      assert.equal(record('welfare').data, '{broken');
      dbCall((_repo, db) => db.run('UPDATE role_module SET data=?,updated_at=? WHERE rid=? AND module=?', original.data, original.updated_at, fixture.rid, 'welfare'));
      injected = undefined;
      await until(() => record('welfare').updated_at > original.updated_at, 'Retained welfare pending did not retry after repair', 25000);
      assert.deepEqual(state().welfare, JSON.parse(original.data));
      assert.deepEqual(balances(state()), expectedFund);
      report.checks.push('Real socket close and twelve actual offline seconds preserve malformed SQL; after restoring only the injected row world retry persists exact pending welfare');
      await login();
      assert.equal((await ask(12304, { reward_id: 1 })).res, 0);
      assert.equal((await ask(30107, { card_id: 103002 })).res, 0);
      assert.deepEqual(balances(state()), expectedFund);
      await openMonth(); await shot('repaired-reentry-month-claimed');
      await disconnect();
      await fs.writeFile(fixtureFile, JSON.stringify({ ...fixture, state: state() }));
      report.checks.push('Reentry keeps original fund/month claims and exact balances without duplicate rewards');
    }
    if (page) report.nativeErrors.push(...await page.evaluate(() => __welfareBackgroundErrors));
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
