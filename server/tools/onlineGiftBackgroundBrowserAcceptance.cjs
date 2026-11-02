'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const {chromium, settings} = require('./browserRuntime.cjs');

async function main() {
  const rt = settings();
  assert.ok(/\/runtime-verification\/online-gift-background\//.test(rt.dbFile.replaceAll('\\', '/')));
  const {Db} = await import('../src/db/db.ts');
  const {Repo} = await import('../src/db/repo.ts');
  const {Player} = await import('../src/game/player.ts');
  const {GameData} = await import('../src/data/configLoader.ts');
  const {createHero} = await import('../src/game/modules/hero.ts');
  const {resourceLabelOfItem, labelToAttr} = await import('../src/game/services/attrs.ts');
  const {ByteReader, decode} = await import('../src/net/codec.ts');
  const data = new GameData(path.join(__dirname, '../data/config'));
  const first = data.records('welfare_data', '4').sort((a, b) => a.id - b.id)[0];
  const cold = process.argv.includes('--cold'), stamp = Date.now();
  const fixtureFile = path.join(rt.outputRoot, 'online-background-fixture.json');
  const output = path.join(rt.outputRoot, `online-background-browser-${stamp}`);
  await fs.mkdir(output, {recursive: true});
  const dbCall = action => { const db = new Db(rt.dbFile); try { return action(new Repo(db), db); } finally { db.close(); } };
  const fixture = cold ? JSON.parse(await fs.readFile(fixtureFile, 'utf8')) : dbCall(repo => {
    const account = `online_background_${stamp}`, a = repo.findOrCreateAccount({account, zoneId: 1});
    const p = new Player(repo, repo.createRole({accountId: a.id, zoneId: 1, name: `计时${String(stamp).slice(-5)}`, lev: 1, career: 0, sex: 1, realm: 1, gold: 0}));
    p.set('hero', {heroes: [createHero(105010, 1, 1, 1)], next_id: 2, max_num: 100, buy_count: 0});
    p.set('formation', {pos: {1: 1}});
    p.set('wallet', {res: {}, metadata: {keep: 'background-native'}});
    p.set('bag', {items: [], next_id: 1000, metadata: {keep: 'background-native'}});
    p.set('olGift', {loginTime: Math.floor(stamp / 1000), lastTick: Math.floor(stamp / 1000), onlineTime: 0, claimed: [], version: 2, metadata: {keep: 'background-native'}});
    assert.equal(p.flush(true), true);
    return {account, rid: p.rid};
  });
  const state = () => dbCall(repo => Object.fromEntries(['olGift', 'wallet', 'bag'].map(key => [key, repo.loadModule(fixture.rid, key, undefined)])));
  const record = key => dbCall((_repo, db) => db.get('SELECT * FROM role_module WHERE rid=? AND module=?', fixture.rid, key));
  const health = async () => (await fetch(rt.origin + '/health')).json();
  const balances = value => {
    const result = {};
    for (const [id, num] of Object.entries(value.wallet?.res ?? {})) result['asset:' + id] = num;
    for (const item of value.bag?.items ?? []) result['item:' + item.base_id] = (result['item:' + item.base_id] ?? 0) + item.num;
    return result;
  };
  const report = {passed: false, cold, checks: [], errors: [], nativeErrors: [], failedRequests: [], packets: []};
  const recv = JSON.parse(await fs.readFile(path.join(__dirname, '../data/protocol/recv.json'), 'utf8'));
  const browser = await chromium.launch({headless: true});
  let page;
  async function until(check, message, timeout = 30000) {
    const deadline = Date.now() + timeout;
    while (Date.now() < deadline) { if (await check()) return; await new Promise(resolve => setTimeout(resolve, 500)); }
    throw Error(message);
  }
  async function wait(start, cmd) {
    let found;
    await until(() => !!(found = report.packets.slice(start).find(packet => packet.cmd === cmd)), 'Missing ' + cmd, 20000);
    return found.data;
  }
  async function ask(cmd, payload = {}) {
    const start = report.packets.length;
    await page.evaluate(({cmd, payload}) => NetMgr.gInst().sendMsg(cmd, payload), {cmd, payload});
    return wait(start, cmd);
  }
  async function login() {
    const start = report.packets.length;
    page = await browser.newPage({viewport: {width: 900, height: 1000}});
    page.on('pageerror', error => report.errors.push(error.stack || error.message));
    page.on('requestfailed', request => report.failedRequests.push(request.url()));
    page.on('response', response => { if (response.status() >= 400) report.failedRequests.push(response.url()); });
    page.on('websocket', ws => {
      assert.equal(new URL(ws.url()).port, process.env.WS_PORT);
      ws.on('framereceived', frame => {
        if (typeof frame.payload === 'string') return;
        const buffer = Buffer.from(frame.payload), cmd = buffer.readUInt16LE(4);
        if ([30110, 30111, 11102, 17021].includes(cmd)) report.packets.push({cmd, data: decode(recv[cmd], new ByteReader(buffer.subarray(6)))});
      });
    });
    await page.goto(rt.origin + '/index.html');
    await page.waitForFunction(() => globalThis.LoginCtrl?.gLoginCtrl?.m_sltPoy);
    await page.evaluate(account => LoginCtrl.gInst().startLogin(account), fixture.account);
    await page.waitForFunction(() => !!LoginCtrl.gInst().m_curSelectServerData);
    await page.evaluate(() => LoginCtrl.gInst().connectServer());
    await page.waitForFunction(() => !!RoleCtrl.gInst().getRoleInfo() && HangupCtrl.gInst().m_curStageId > 0, null, {timeout: 120000});
    await page.evaluate(() => {
      globalThis.__onlineBackgroundErrors = [];
      const net = NetMgr.gInst(), dispatch = net.dispatchEvent;
      net.dispatchEvent = function(event) { try { return dispatch.apply(this, arguments); } catch (error) { __onlineBackgroundErrors.push(error.stack || String(error)); throw error; } };
      ViewMgr.gInst().closeExceptPointView({[ViewConst.mainUpUi]: true});
    });
    return wait(start, 30110);
  }
  async function disconnect() {
    report.nativeErrors.push(...await page.evaluate(() => __onlineBackgroundErrors));
    await page.close(); page = undefined;
    await until(async () => (await health()).online === 0, 'Owning session did not disconnect');
  }
  async function openGift() {
    await page.evaluate(() => CGCtrl.gInst().openCGUi());
    await page.waitForFunction(() => ViewMgr.gInst().getViewByName(ViewConst.cGUi)?.awardList?.numChildren > 0);
  }
  async function shot(name) { await page.waitForTimeout(900); await page.screenshot({path: path.join(output, name + '.png')}); }
  try {
    const entered = await login();
    if (cold) {
      assert.equal(entered.online_time, fixture.state.olGift.onlineTime);
      assert.deepEqual(balances(state()), balances(fixture.state));
      assert.deepEqual(state().olGift.claimed, [first.id]);
      assert.deepEqual(state().olGift.metadata, {keep: 'background-native'});
      assert.equal((await ask(30111, {ol_gift_id: first.id})).res, 0);
      assert.deepEqual(balances(state()), balances(fixture.state));
      await openGift(); await shot('actual-restart-first-claimed');
      report.checks.push('Actual same-database server restart resumes exact disconnected online seconds, original claimed reward and balances; duplicate reward remains refused');
    } else {
      await until(() => state().olGift.onlineTime >= 10, 'Real background clock did not persist connected seconds', 45000);
      report.checks.push('Real elapsed connected time is persisted by the running world background timer without fixture time jumps');
      const original = record('olGift'), settingsBefore = record('systemSettings');
      const live = await ask(30110), projectedAt = Date.now();
      dbCall((_repo, db) => db.run('UPDATE role_module SET data=? WHERE rid=? AND module=?', '{broken', fixture.rid, 'olGift'));
      assert.equal((await ask(30110)).online_time, 0);
      await page.waitForTimeout(26000);
      assert.equal(record('olGift').data, '{broken');
      const settings = {...JSON.parse(settingsBefore.data), onlineBackgroundProbe: 1};
      assert.equal((await ask(11102, {content: JSON.stringify(settings)})).res, 0);
      assert.deepEqual(record('systemSettings'), settingsBefore);
      assert.equal(record('olGift').data, '{broken');
      report.checks.push('Warm corrupt online SQL survives real background save attempts and a rejected native settings transaction without changing the saved settings');

      await disconnect(); const closedAt = Date.now();
      assert.equal(record('olGift').data, '{broken');
      await new Promise(resolve => setTimeout(resolve, 12000));
      assert.equal(record('olGift').data, '{broken');
      dbCall((_repo, db) => db.run('UPDATE role_module SET data=?,updated_at=? WHERE rid=? AND module=?', original.data, original.updated_at, fixture.rid, 'olGift'));
      await until(() => state().olGift.onlineTime > JSON.parse(original.data).onlineTime, 'Retained disconnected save did not retry after repair', 25000);
      const frozen = state(), elapsed = Math.floor((closedAt - projectedAt) / 1000);
      assert.ok(frozen.olGift.onlineTime >= live.online_time + elapsed - 2);
      assert.ok(frozen.olGift.onlineTime <= live.online_time + elapsed + 2, 'offline seconds must not enter retained progress');
      assert.deepEqual(frozen.olGift.metadata, {keep: 'background-native'});
      report.timing = {before: live.online_time, connectedElapsed: elapsed, frozen: frozen.olGift.onlineTime};
      report.checks.push('Real socket close retains failed connected progress; after twelve actual offline seconds and SQL repair the world retries exactly that disconnected progress');

      const resumed = await login(); assert.equal(resumed.online_time, frozen.olGift.onlineTime);
      report.checks.push('Reentry on the running server resumes frozen seconds without counting the offline interval');
      let current;
      await until(async () => (current = await ask(30110)).online_time >= first.ol_time, 'Original first reward never unlocked', 75000);
      await openGift();
      const before = state(), expected = balances(before), awards = Object.values(first.award);
      for (const award of awards) {
        assert.equal(award.type, 'gain'); assert.equal(award.label, 'item');
        const label = resourceLabelOfItem(award.base_id), key = label ? 'asset:' + labelToAttr(label) : 'item:' + award.base_id;
        expected[key] = (expected[key] ?? 0) + award.num;
      }
      const point = await page.evaluate(id => {
        const view = ViewMgr.gInst().getViewByName(ViewConst.cGUi);
        for (let i = 0; i < view.awardList.numChildren; i++) {
          const slot = view.awardList.getChildAt(i).itemSlots?.find(slot => slot.info?.id === id);
          if (slot) { const o = slot.group, b = o.getTransformedBounds(o.stage), c = document.querySelector('canvas').getBoundingClientRect(); return {x: c.left + (b.x + b.width / 2) * c.width / o.stage.stageWidth, y: c.top + (b.y + b.height / 2) * c.height / o.stage.stageHeight}; }
        }
        throw Error('First native gift cell missing');
      }, first.id);
      const start = report.packets.length;
      await page.mouse.click(point.x, point.y);
      assert.equal((await wait(start, 30111)).res, 1);
      assert.deepEqual((await wait(start, 17021)).list, awards.map(award => ({base_id: award.base_id, num: award.num})));
      assert.deepEqual(balances(state()), expected); assert.deepEqual(state().olGift.claimed, [first.id]);
      await page.waitForFunction(() => ViewMgr.gInst().getViewByName(ViewConst.backpackGetAwardTipsUi)?.visible);
      await shot('real-online-first-reward');
      assert.equal((await ask(30111, {ol_gift_id: first.id})).res, 0);
      assert.deepEqual(balances(state()), expected);
      report.checks.push('After actual connected seconds unlock the first tier, the real mouse gift cell grants the exact original reward once and refuses duplicates');
      await disconnect();
      await fs.writeFile(fixtureFile, JSON.stringify({...fixture, state: state()}));
    }
    if (page) report.nativeErrors.push(...await page.evaluate(() => __onlineBackgroundErrors));
    assert.deepEqual(report.errors, []); assert.deepEqual(report.nativeErrors, []); assert.deepEqual(report.failedRequests, []);
    report.passed = true;
  } catch (error) {
    report.error = error.stack || String(error); process.exitCode = 1;
    await page?.screenshot({path: path.join(output, 'failure.png')}).catch(() => {});
  } finally {
    await fs.writeFile(path.join(output, 'report.json'), JSON.stringify(report, (_key, value) => typeof value === 'bigint' ? String(value) : value, 2));
    await browser.close();
  }
  console.log(JSON.stringify({output, passed: report.passed, checks: report.checks, timing: report.timing, error: report.error}));
}
main().catch(error => { console.error(error); process.exitCode = 1; });
