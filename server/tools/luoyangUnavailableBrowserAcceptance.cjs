'use strict';
const assert = require('node:assert/strict'), fs = require('node:fs/promises'), path = require('node:path');
const {chromium, settings} = require('./browserRuntime.cjs');
async function main() {
  const availability = process.env.CHARGE_AVAILABILITY_AUDIT === '1';
  const rt = settings(); assert.ok(new RegExp('/runtime-verification/' + (availability ? 'charge-availability' : 'luoyang-unavailable') + '/').test(rt.dbFile.replaceAll('\\', '/')));
  const {Db} = await import('../src/db/db.ts'), {Repo} = await import('../src/db/repo.ts'), {Player} = await import('../src/game/player.ts');
  const {GameData} = await import('../src/data/configLoader.ts'), {createHero} = await import('../src/game/modules/hero.ts');
  const {RES_ATTR} = await import('../src/game/services/attrs.ts'), {ByteReader, decode} = await import('../src/net/codec.ts');
  const data = new GameData(path.join(__dirname, '../data/config'));
  const deferred = new Set([6,12,13,14,15,16,17,18,21,22,23,24,25,26,27,33,35,36,37,38,39]);
  const products = data.records('charge_data', 'product').filter(row => availability ? deferred.has(Number(row.type)) : Number(row.type) === 19);
  const control = data.records('charge_data', 'product').find(row => Number(row.type) === 0);
  assert.equal(products.length, availability ? 141 : 16);
  const unavailableMessage = availability ? /商品.*未开放/ : /洛阳商队.*未开放/;
  const cold = process.argv.includes('--cold'), stamp = Date.now(), fixtureFile = path.join(rt.outputRoot, 'caravan-fixture.json');
  const output = path.join(rt.outputRoot, 'luoyang-unavailable-browser-' + stamp); await fs.mkdir(output, {recursive: true});
  const dbCall = action => {const db = new Db(rt.dbFile); try {return action(new Repo(db), db);} finally {db.close();}};
  const fixture = cold ? JSON.parse(await fs.readFile(fixtureFile, 'utf8')) : dbCall(repo => {
    const account = 'caravan_' + stamp, a = repo.findOrCreateAccount({account, zoneId: 1});
    const p = new Player(repo, repo.createRole({accountId: a.id, zoneId: 1, name: '购买验收', lev: availability ? 220 : 150, career: 0, sex: 1, realm: 1, gold: 0}));
    p.set('hero', {heroes: [createHero(105010, 1, 100, 5)], next_id: 2, max_num: 100, buy_count: 0}); p.set('formation', {pos: {1: 1}});
    p.set('wallet', {res: {}, metadata: {keep: 'caravan-native'}}); p.set('bag', {items: [], next_id: 1000, metadata: {keep: 'caravan-native'}});
    if (availability) {const rows = data.records('welfare_data', '4'); p.set('olGift', {loginTime: Math.floor(stamp/1000), lastTick: Math.floor(stamp/1000), onlineTime: rows.reduce((n,row)=>n+row.ol_time,0), claimed: rows.map(row=>row.id), version: 2});}
    assert.equal(p.flush(true), true);
    return {account, rid: p.rid};
  });
  const core = () => dbCall(repo => Object.fromEntries(['wallet', 'bag', 'recharge', 'welfare', ...(availability ? ['jadeMine','mingzhao'] : [])].map(key => [key, repo.loadModule(fixture.rid, key, null)])));
  const records = () => dbCall((_repo, db) => db.all('SELECT module,data,updated_at FROM role_module WHERE rid=? ORDER BY module', fixture.rid));
  const report = {passed: false, cold, checks: [], errors: [], nativeErrors: [], resources: [], packets: []};
  let settingsInFlight = 0, settingsSerial = 0, lastSettingsAt = Date.now();
  report.concurrentSettingsSaves = 0;
  const recv = JSON.parse(await fs.readFile(path.join(__dirname, '../data/protocol/recv.json'), 'utf8'));
  const browser = await chromium.launch({headless: true}), page = await browser.newPage({viewport: {width: 900, height: 1000}});
  page.on('pageerror', error => report.errors.push(error.stack || error.message));
  page.on('requestfailed', request => report.resources.push(request.url()));
  page.on('response', response => {if (response.status() >= 400) report.resources.push(response.url());});
  page.on('websocket', ws => {assert.equal(new URL(ws.url()).port, process.env.WS_PORT);
    ws.on('framesent', frame => {if (typeof frame.payload === 'string') return; const buffer = Buffer.from(frame.payload);
      if (buffer.readUInt16LE(4) === 11102) {settingsInFlight++; settingsSerial++; lastSettingsAt = Date.now();}});
    ws.on('framereceived', frame => {
    if (typeof frame.payload === 'string') return; const buffer = Buffer.from(frame.payload), cmd = buffer.readUInt16LE(4);
    if (cmd === 11102) {settingsInFlight--; settingsSerial++; lastSettingsAt = Date.now();}
    if ([12302, 10110, 17021, 12011].includes(cmd)) report.packets.push({cmd, data: decode(recv[cmd], new ByteReader(buffer.subarray(6)))});
  });});
  const wait = async (start, cmd) => {for (let i = 0; i < 400; i++) {const packet = report.packets.slice(start).find(packet => packet.cmd === cmd); if (packet) return packet.data; await page.waitForTimeout(50);} throw Error('Missing ' + cmd);};
  const ask = async (cmd, payload) => {const start = report.packets.length; await page.evaluate(({cmd, payload}) => NetMgr.gInst().sendMsg(cmd, payload), {cmd, payload}); return wait(start, cmd);};
  try {
    await page.goto(rt.origin + '/index.html'); await page.waitForFunction(() => globalThis.LoginCtrl?.gLoginCtrl?.m_sltPoy);
    await page.evaluate(account => LoginCtrl.gInst().startLogin(account), fixture.account); await page.waitForFunction(() => !!LoginCtrl.gInst().m_curSelectServerData);
    await page.evaluate(() => LoginCtrl.gInst().connectServer()); await page.waitForFunction(() => !!RoleCtrl.gInst().getRoleInfo() && HangupCtrl.gInst().m_curStageId > 0, null, {timeout: 120000});
    await page.evaluate(() => {globalThis.__caravanErrors = []; const net = NetMgr.gInst(), dispatch = net.dispatchEvent;
      net.dispatchEvent = function(event) {try {return dispatch.apply(this, arguments);} catch (error) {__caravanErrors.push(error.stack || String(error)); throw error;}};
      ViewMgr.gInst().closeExceptPointView({[ViewConst.mainUpUi]: true});});
    for (let i = 0; i < 400; i++) {if (settingsInFlight === 0 && Date.now() - lastSettingsAt >= 1500 && dbCall(repo => repo.loadModule(fixture.rid, 'systemSettings', {})).rfScale !== undefined) break; if (i === 399) throw Error('Native render settings did not settle'); await page.waitForTimeout(50);}
    if (cold) {assert.deepEqual(core(), fixture.state); report.checks.push('Actual same-database server restart restores exact ordinary payment, wallet, bag, metadata and welfare state');}
    for (const product of products) for (const type of [Number(product.type), 0]) {
      const before = records(), priorSettings = settingsSerial, priorInFlight = settingsInFlight;
      const start = report.packets.length, reply = await ask(12302, {type, reward_id: product.id});
      assert.equal(reply.res, 0); assert.match(reply.msg, unavailableMessage);
      const after = records(), separateSettingsSave = priorInFlight > 0 || settingsSerial !== priorSettings;
      // The native client may independently re-save identical settings while
      // booting. Only that observed writer may change its own timestamp; every
      // module's complete data and every other timestamp still must match.
      const comparable = rows => rows.map(row => separateSettingsSave && row.module === 'systemSettings' ? {...row, updated_at: 0} : row);
      assert.deepEqual(comparable(after), comparable(before));
      if (separateSettingsSave) report.concurrentSettingsSaves++;
      assert.ok(!report.packets.slice(start).some(packet => packet.cmd === 17021 || packet.cmd === 12302 && packet.data.res === 1));
    }
    report.checks.push(`All ${products.length} SKUs reject canonical and disguised requests with all module data, non-settings timestamps and rewards unchanged; observed independent settings saves alone may update their timestamp`);
    const prior = core(), start = report.packets.length;
    await page.evaluate(id => RechargeCtrl.gInst().rechargeMoney(id), products[0].id);
    assert.equal((await wait(start, 12302)).res, 0); assert.match((await wait(start, 10110)).msg, unavailableMessage); assert.deepEqual(core(), prior);
    // The original local GM route calls saveAll even on command refusal; compare
    // business data here, while raw12302 above compares every SQL timestamp too.
    report.checks.push('Original RechargeCtrl purchase route through the local GM command also refuses an unavailable SKU without paid benefits');
    if (availability) await page.waitForTimeout(4500); // Let bulk refusal toasts finish before photographing a valid purchase.
    if (!cold) {
      const initial = core(), start = report.packets.length;
      await page.evaluate(id => RechargeCtrl.gInst().rechargeMoney(id), control.id); assert.equal((await wait(start, 12302)).res, 1);
      await wait(start, 17021); const final = core();
      assert.equal((final.wallet.res[String(RES_ATTR.gold)] ?? 0) - (initial.wallet.res[String(RES_ATTR.gold)] ?? 0), Number(control.gift) + Number(control.gold));
      assert.equal((final.wallet.res[String(RES_ATTR.money)] ?? 0) - (initial.wallet.res[String(RES_ATTR.money)] ?? 0), Number(control.price));
      assert.equal(final.recharge.total_yuan - initial.recharge.total_yuan, Number(control.price));
      assert.deepEqual(final.bag, initial.bag); assert.deepEqual(final.wallet.metadata, {keep: 'caravan-native'});
      await page.waitForFunction(() => ViewMgr.gInst().getViewByName(ViewConst.backpackGetAwardTipsUi)?.visible);
      await page.waitForTimeout(1000); await page.screenshot({path: path.join(output, 'supported-topup-reward.png')});
      report.checks.push('Supported ordinary top-up through the original controller still delivers exact configured gold and payment progress durably');
      if (availability) for (const id of [1303,1306]) {
        const product = data.record('charge_data','product',id), before = core(), start = report.packets.length;
        await page.evaluate(()=>ViewMgr.gInst().closeExceptPointView({[ViewConst.mainUpUi]:true}));
        await page.evaluate(id=>RechargeCtrl.gInst().rechargeMoney(id),id); assert.equal((await wait(start,12302)).res,1); await wait(start,17021);
        const after = core(); assert.equal(after.wallet.res[String(RES_ATTR.gold)]-before.wallet.res[String(RES_ATTR.gold)],Number(product.gift)+Number(product.gold));
        assert.equal(after.wallet.res[String(RES_ATTR.money)]-before.wallet.res[String(RES_ATTR.money)],Number(product.price));
        assert.equal(id===1303 ? after.jadeMine.order.is_adv : after.mingzhao.zlAdv,1);
        report.checks.push(`Implemented independent pass ${id} grants its original rights and exact gold via native purchase controller`);
      }
      await fs.writeFile(fixtureFile, JSON.stringify({...fixture, state: core()}));
    } else {assert.deepEqual(core(), fixture.state); await page.waitForTimeout(900); await page.screenshot({path: path.join(output, 'actual-restart-rejected.png')});}
    report.nativeErrors = await page.evaluate(() => __caravanErrors);
    assert.deepEqual(report.errors, []); assert.deepEqual(report.nativeErrors, []); assert.deepEqual(report.resources, []); report.passed = true;
  } catch (error) {report.error = error.stack || String(error); process.exitCode = 1; await page.screenshot({path: path.join(output, 'failure.png')}).catch(() => {});}
  finally {await fs.writeFile(path.join(output, 'report.json'), JSON.stringify(report, (_key, value) => typeof value === 'bigint' ? String(value) : value, 2)); await browser.close();}
  console.log(JSON.stringify({output, passed: report.passed, checks: report.checks, error: report.error}));
}
main().catch(error => {console.error(error); process.exitCode = 1;});
