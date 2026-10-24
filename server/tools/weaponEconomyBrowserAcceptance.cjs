// Real native controls, disposable account, isolated service/database only.
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright-core');

async function main() {
  const { Db } = await import('../src/db/db.ts'), { Repo } = await import('../src/db/repo.ts');
  const { Player } = await import('../src/game/player.ts'), { createHero } = await import('../src/game/modules/hero.ts');
  const { addItem, getBag, countItem } = await import('../src/game/services/item.ts');
  const { addByLabel, getByLabel } = await import('../src/game/services/wallet.ts');
  const { decode, ByteReader } = await import('../src/net/codec.ts');
  const stamp = Date.now(), root = path.resolve(__dirname, '../data/runtime-verification'), dbFile = path.join(root, 'game.db');
  const output = path.join(root, 'weapon-economy-browser-' + stamp); await fs.mkdir(output, { recursive: true });
  const report = { account: 'weapon_native_' + stamp, checks: [], errors: [], failedRequests: [] };
  const db = new Db(dbFile); let weaponId;
  try {
    const repo = new Repo(db), account = repo.findOrCreateAccount({ account: report.account, zoneId: 1 });
    const player = new Player(repo, repo.createRole({ accountId: account.id, zoneId: 1, name: '神兵' + String(stamp).slice(-5), lev: 160, career: 0, sex: 1, realm: 0, gold: 0 }));
    report.rid = player.rid;
    player.set('hero', { heroes: [createHero(105010, 1, 100, 6), createHero(105010, 2, 100, 6)], next_id: 3, max_num: 100, buy_count: 0 });
    player.set('formation', { pos: { '1': 1 } });
    weaponId = addItem(player, 11105010, 3).id; addItem(player, 1000150, 1);
    addByLabel(player, 'coin', 40000); addByLabel(player, 'gold', 200); player.flush(true);
  } finally { db.close(); }
  const persisted = () => {
    const db = new Db(dbFile); try {
      const repo = new Repo(db), player = new Player(repo, repo.getRole(report.rid));
      return { coin: getByLabel(player, 'coin'), gold: getByLabel(player, 'gold'), soul: getByLabel(player, 'artifact_soul'),
        copies: countItem(player, 11105010), universal: countItem(player, 1000150), bag: getBag(player).items,
        heroes: repo.loadModule(report.rid, 'hero', {}).heroes.map(h => ({ id: h.id, weapons: h.weapon_list })) };
    } finally { db.close(); }
  };
  const browser = await chromium.launch({ channel: 'msedge', headless: true });
  const page = await browser.newPage({ viewport: { width: 900, height: 1000 } }), packets = [];
  const schemas = JSON.parse(await fs.readFile(path.join(__dirname, '../data/protocol/recv.json')));
  page.on('pageerror', e => report.errors.push(e.stack || e.message));
  page.on('requestfailed', r => report.failedRequests.push({ url: r.url(), error: r.failure()?.errorText }));
  page.on('response', r => { if (r.status() >= 400) report.failedRequests.push({ url: r.url(), status: r.status() }); });
  page.on('websocket', ws => ws.on('framereceived', f => {
    if (typeof f.payload === 'string') return;
    const b = Buffer.from(f.payload), cmd = b.readUInt16LE(4);
    if (schemas[cmd]) packets.push({ cmd, data: decode(schemas[cmd], new ByteReader(b.subarray(6))) });
  }));
  const waitPacket = async (start, cmd) => {
    for (let n = 0; n < 200; n++) { const p = packets.slice(start).find(p => p.cmd === cmd); if (p) return p.data; await page.waitForTimeout(50); }
    throw Error('Missing native response ' + cmd);
  };
  const native = async (cmd, fn, value) => { const start = packets.length; await page.evaluate(fn, value); return waitPacket(start, cmd); };
  const ask = (cmd, data = {}) => native(cmd, ({ cmd, data }) => NetMgr.gInst().sendMsg(cmd, data), { cmd, data });
  const snapshot = async name => {
    await page.evaluate(() => { const a = ViewMgr.gInst().getViewByName(ViewConst.aletNormalUi); if (a?.visible && /挂机收益/.test(a.contentLab?.text || a.descLab?.text || '')) a.onHide(); });
    await page.waitForTimeout(900); await page.screenshot({ path: path.join(output, name + '.png') });
  };
  const login = async () => {
    if (page.url() !== 'about:blank') await page.waitForLoadState('networkidle', { timeout: 25000 });
    await page.goto('http://127.0.0.1:19000/index.html');
    await page.waitForFunction(() => globalThis.LoginCtrl?.gLoginCtrl?.m_sltPoy);
    await page.evaluate(account => LoginCtrl.gInst().startLogin(account), report.account);
    await page.waitForFunction(() => !!LoginCtrl.gInst().m_curSelectServerData); await page.evaluate(() => LoginCtrl.gInst().connectServer());
    await page.waitForFunction(() => !!HeroCtrl.gInst().getHeroDataByHeroId(2) && HangupCtrl.gInst().m_curStageId > 0);
    await page.evaluate(() => { ViewMgr.gInst().closeExceptPointView({ [ViewConst.mainUpUi]: true }); HeroCtrl.gInst().opHMainFun(HeroCtrl.gInst().getHeroDataByHeroId(1)); });
    await page.waitForFunction(() => HeroCtrl.gInst().curHDt?.id === 1);
  };
  const strengthen = async expectedLevel => {
    const start = packets.length;
    await page.evaluate(() => ViewMgr.gInst().getViewByName(ViewConst.shenBingStrengthenUi).cp8.dispatchEventWith(egret.TouchEvent.TOUCH_TAP, true));
    if (expectedLevel === 8) {
      await page.waitForFunction(() => ViewMgr.gInst().getViewByName(ViewConst.shenBingCostAlertUi)?.itemData);
      await snapshot('02-universal-confirmation');
      await page.evaluate(() => ViewMgr.gInst().getViewByName(ViewConst.shenBingCostAlertUi).cp0.dispatchEventWith(egret.TouchEvent.TOUCH_TAP, true));
    }
    assert.equal((await waitPacket(start, 20022)).res, 1);
    await page.waitForFunction(expected => {
      const h = HeroCtrl.gInst().getHeroDataByHeroId(1), b = BackpackCtrl.gInst();
      return h?.weapon_list?.length && b.gSbStrengLev(b.gItemData(h.weapon_list[0])) === expected &&
        ViewMgr.gInst().getViewByName(ViewConst.shenBingStrengthenUi)?.listC?.source?.[0]?.curValue === expected;
    }, expectedLevel);
    const viewLevel = await page.evaluate(() => ViewMgr.gInst().getViewByName(ViewConst.shenBingStrengthenUi).listC.source[0].curValue);
    assert.equal(viewLevel, expectedLevel, 'open strengthening window must repaint immediately');
    const current = persisted(); assert.equal(current.bag.find(i => i.id === weaponId).lev, expectedLevel);
    assert.ok(packets.slice(start).findIndex(p => p.cmd === 17000) < packets.slice(start).findIndex(p => p.cmd === 20022));
  };
  try {
    await login();
    await page.evaluate(() => HeroCtrl.gInst().opHCiceEUi(HeroConst.equipTypeList.shenbing));
    await page.waitForFunction(id => {
      const list = ViewMgr.gInst().getViewByName(ViewConst.heroChoiceEquipUi)?.goodsList;
      return list && Array.from({ length: list.numChildren }, (_, i) => list.getChildAt(i)).some(r => r.equip_data?.id === id && r.btn?.visible);
    }, weaponId);
    assert.equal((await native(20020, id => {
      const list = ViewMgr.gInst().getViewByName(ViewConst.heroChoiceEquipUi).goodsList;
      Array.from({ length: list.numChildren }, (_, i) => list.getChildAt(i)).find(r => r.equip_data?.id === id).btn.dispatchEventWith(egret.TouchEvent.TOUCH_TAP, true);
    }, weaponId)).res, 1);
    await page.waitForFunction(id => HeroCtrl.gInst().getHeroDataByHeroId(1)?.weapon_list?.[0]?.id === id, weaponId);
    let state = persisted(); assert.equal(state.bag.find(i => i.id === weaponId).num, 1); assert.equal(state.copies, 3);
    assert.equal((await ask(20020, { hero_id: 2, item_id: weaponId })).res, 0);
    await page.evaluate(() => {
      HeroCtrl.gInst().closeHeroChoiceEquipUiFunc();
      const h = HeroCtrl.gInst().getHeroDataByHeroId(1), item = BackpackCtrl.gInst().gItemData(h.weapon_list[0]);
      HeroCtrl.gInst().openShenBingStrengthenUi({ base_id: item.base_id, hero_id: h.id, itemShowData: { ...item, pos: 1 } });
    });
    await page.waitForFunction(() => ViewMgr.gInst().getViewByName(ViewConst.shenBingStrengthenUi)?.m_itemData);
    for (let lev = 1; lev <= 5; lev++) await strengthen(lev);
    assert.equal(persisted().coin, 0);
    state = persisted();
    assert.equal((await native(20022, () => ViewMgr.gInst().getViewByName(ViewConst.shenBingStrengthenUi).cp8.dispatchEventWith(egret.TouchEvent.TOUCH_TAP, true))).res, 0);
    assert.deepEqual(persisted(), state);
    report.checks.push('Native wear row splits a stack without duplicating ownership; five real upgrades cost exactly40000 coin, insufficient coin consumes no copy');
    await ask(10110, { cmd: '获得非绑铜钱 100000' });
    await page.waitForFunction(() => RoleCtrl.gInst().getRoleInfo().coin === 100000);
    await strengthen(6); await strengthen(7); await strengthen(8);
    state = persisted(); assert.equal(state.coin, 4000); assert.equal(state.copies, 1); assert.equal(state.universal, 0);
    await snapshot('03-level-eight');
    report.checks.push('Native upgrades6/7 consume two untrained copies, upgrade8 confirms one universal weapon; open panel, inventory and SQLite levels match each response');
    assert.equal((await ask(20023, { list: [{ id: weaponId, num: 1 }] })).res, 0);
    assert.deepEqual(persisted(), state);
    await page.evaluate(() => { HeroCtrl.gInst().closeShenBingStrengthenUi(); HeroCtrl.gInst().opHCiceEUi(HeroConst.equipTypeList.shenbing); });
    await page.waitForFunction(() => !!ViewMgr.gInst().getViewByName(ViewConst.heroChoiceEquipUi)?.putOnData);
    assert.equal((await native(20021, () => ViewMgr.gInst().getViewByName(ViewConst.heroChoiceEquipUi).btn.dispatchEventWith(egret.TouchEvent.TOUCH_TAP, true))).res, 1);
    await page.waitForFunction(() => HeroCtrl.gInst().getHeroDataByHeroId(1).weapon_list.length === 0);
    await page.evaluate(id => HeroCtrl.gInst().openShenBingResolvetUi(BackpackCtrl.gInst().gBagData().find(i => i.id === id)), weaponId);
    await page.waitForFunction(() => ViewMgr.gInst().getViewByName(ViewConst.shenBingResolveUi)?.itemLs?.length === 3);
    report.preview = await page.evaluate(() => { const v = ViewMgr.gInst().getViewByName(ViewConst.shenBingResolveUi); return { text: v.cp2.text, awards: HeroCtrl.gInst().getShenBingBackGoodsList(v.itemData.base_id, 8) }; });
    assert.match(report.preview.text, /50/); await snapshot('04-recycle-preview');
    assert.equal((await native(20023, () => ViewMgr.gInst().getViewByName(ViewConst.shenBingResolveUi).cp0.dispatchEventWith(egret.TouchEvent.TOUCH_TAP, true))).res, 1);
    state = persisted(); assert.equal(state.gold, 150); assert.equal(state.coin, 140000); assert.equal(state.soul, 4500); assert.equal(state.universal, 3); assert.equal(state.copies, 0);
    assert.equal((await ask(20023, { list: [{ id: weaponId, num: 1 }] })).res, 0); assert.deepEqual(persisted(), state);
    await login(); await ask(17000, { storagetype: 2 });
    assert.deepEqual(persisted(), state);
    assert.equal(await page.evaluate(() => RoleCtrl.gInst().getRoleInfo().coin), 140000);
    assert.equal(await page.evaluate(id => BackpackCtrl.gInst().gBagData().some(i => i.id === id), weaponId), false);
    report.checks.push('Native takeoff/recycle preview and confirmation consume exactly50 gold and return4500 soul/136000coin/3universals; worn, duplicate and cold-login checks agree');
    report.final = state; assert.deepEqual(report.errors, []); assert.deepEqual(report.failedRequests, []); report.passed = true;
  } catch (error) { report.failure = error.stack || String(error); await page.screenshot({ path: path.join(output, 'failure.png') }); throw error; }
  finally { await browser.close(); await fs.writeFile(path.join(output, 'report.json'), JSON.stringify(report, null, 2)); console.log(JSON.stringify({ output, ...report }, null, 2)); }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
