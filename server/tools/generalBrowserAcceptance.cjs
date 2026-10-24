// Native browser acceptance on isolated 19000/19001, creating one disposable local account.
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright-core');

async function main() {
  const { Db } = await import('../src/db/db.ts');
  const { Repo } = await import('../src/db/repo.ts');
  const { Player } = await import('../src/game/player.ts');
  const { createHero } = await import('../src/game/modules/hero.ts');
  const { addItem } = await import('../src/game/services/item.ts');
  const { addRes } = await import('../src/game/services/wallet.ts');
  const { RES_ATTR } = await import('../src/game/services/attrs.ts');
  const { decode, ByteReader } = await import('../src/net/codec.ts');
  const schemas = JSON.parse(await fs.readFile(path.join(__dirname, '../data/protocol/recv.json')));
  const root = path.resolve(__dirname, '../data/runtime-verification');
  const dbFile = path.resolve(__dirname, '..', process.env.GENERAL_ACCEPTANCE_DB || 'data/runtime-verification/game.db');
  assert.ok(dbFile.startsWith(root + path.sep));
  const stamp = Date.now(), output = path.join(root, 'general-browser-' + stamp);
  await fs.mkdir(output, { recursive: true });
  const report = { origin: 'http://127.0.0.1:19000', dbFile, account: 'general_native_' + stamp, checks: [], errors: [], failedRequests: [] };
  let db = new Db(dbFile);
  try {
    const repo = new Repo(db), account = repo.findOrCreateAccount({ account: report.account, zoneId: 1 });
    const row = repo.createRole({ accountId: account.id, zoneId: 1, name: '将府' + String(stamp).slice(-6), lev: 180, career: 0, sex: 1, realm: 0, gold: 0 });
    report.rid = row.rid; const player = new Player(repo, row);
    player.set('hero', { heroes: [createHero(105010, 1, 100, 5), createHero(105060, 2, 100, 5), createHero(104010, 3, 100, 4)], next_id: 4, max_num: 100, buy_count: 0 });
    player.set('formation', { pos: { '6': 2 } });
    addItem(player, 1000130, 500); addItem(player, 1000120, 20);
    addItem(player, 105010, 100); addItem(player, 100031, 50);
    addItem(player, 18, 35); // Legacy misplaced jade must migrate exactly once on entry.
    for (const [id, num] of [[16, 30], [17, 40], [55, 60], [63, 200], [83, 2], [53, 3]]) addItem(player, id, num);
    for (const attr of [RES_ATTR.gold, RES_ATTR.artifact_soul, RES_ATTR.strategy, RES_ATTR.crushed_stone]) addRes(player, attr, 100000);
    player.flush(true);
  } finally { db.close(); }
  const browser = await chromium.launch({ channel: 'msedge', headless: true, args: ['--disable-background-timer-throttling', '--disable-renderer-backgrounding'] });
  let page, packets;
  const state = () => { const d = new Db(dbFile); try {
    const repo = new Repo(d); return Object.fromEntries(['hero', 'general', 'bag', 'wallet', 'shop'].map(key => [key, repo.loadModule(report.rid, key, {})]));
  } finally { d.close(); } };
  const quantity = (value, id) => value.bag.items.filter(item => item.base_id === id).reduce((n, item) => n + item.num, 0);
  const waitPacket = async (start, cmd) => {
    for (let i = 0; i < 200; i++) { const found = packets.slice(start).find(p => p.cmd === cmd); if (found) return found.data; await new Promise(r => setTimeout(r, 50)); }
    throw Error('Missing native response ' + cmd);
  };
  async function connect() {
    page = await browser.newPage({ viewport: { width: 390, height: 844 } }); packets = [];
    page.on('websocket', ws => ws.on('framereceived', frame => {
      if (typeof frame.payload === 'string') return; const b = Buffer.from(frame.payload), cmd = b.readUInt16LE(4);
      if (schemas[cmd]) packets.push({ cmd, data: decode(schemas[cmd], new ByteReader(b.subarray(6))) });
    }));
    page.on('pageerror', e => report.errors.push(e.stack || e.message));
    page.on('requestfailed', req => report.failedRequests.push({ url: req.url(), error: req.failure()?.errorText }));
    page.on('response', res => { if (res.status() >= 400) report.failedRequests.push({ url: res.url(), status: res.status() }); });
    await page.goto(report.origin + '/index.html');
    await page.waitForFunction(() => globalThis.LoginCtrl?.gLoginCtrl?.m_sltPoy);
    await page.evaluate(account => LoginCtrl.gInst().startLogin(account), report.account);
    await page.waitForFunction(() => !!LoginCtrl.gInst().m_curSelectServerData);
    await page.evaluate(() => LoginCtrl.gInst().connectServer());
    await page.waitForFunction(() => !!RoleCtrl.gInst().getRoleInfo() && HangupCtrl.gInst().m_curStageId > 0);
    await page.waitForFunction(() => !!HeroCtrl.gInst().getHeroDataByHeroId(1));
    await page.evaluate(() => GnrlCtrl.gInst().openMainUi(1));
    await page.waitForFunction(() => !!ViewMgr.gInst().getViewByName(ViewConst.gnrlMain)?.m_pageGroup?.[1]?.leftHeroItem);
    await page.evaluate(() => {
      const keep = {}; keep[ViewConst.gnrlMain] = true; keep[ViewConst.mainUpUi] = true;
      ViewMgr.gInst().closeExceptPointView(keep);
    });
  }
  const view = async () => page.evaluate(() => {
    const main = ViewMgr.gInst().getViewByName(ViewConst.gnrlMain), panel = main.m_pageGroup[1];
    const left = panel.leftHeroItem.m_item_data, right = panel.rightHeroItem.m_item_data;
    const h = HeroCtrl.gInst().getHeroDataByHeroId(1);
    return { left: left?.heroDt?.base_id || 0, right: right?.bId || 0, roster: h.base_id, replacing: h.replace_status,
      name: panel.leftHeroItem.m_itemView.getChildByName('itemGroup').getChildByName('infoGroup').getChildByName('nameLabel').text,
      jade: PropsCtrl.gInst().findGoodsNum(1000130), walletJade: RoleCtrl.gInst().getRoleInfo().jade, pending: GnrlCtrl.gInst().isSave };
  });
  async function selectAndReplace() {
    await page.evaluate(() => GnrlCtrl.gInst().clickHeroItem(HeroCtrl.gInst().getHeroDataByHeroId(1)));
    await page.waitForFunction(() => { const p = ViewMgr.gInst().getViewByName(ViewConst.gnrlMain).m_pageGroup[1]; return p.zhihuanBtn.visible && p.leftHeroItem.m_item_data?.heroDt; });
    const start = packets.length;
    await page.evaluate(() => { const p = ViewMgr.gInst().getViewByName(ViewConst.gnrlMain).m_pageGroup[1]; p.clickBtnHandler2({ currentTarget: p.zhihuanBtn }); });
    const response = await waitPacket(start, 30303); assert.equal(response.res, 1);
    await page.waitForFunction(() => GnrlCtrl.gInst().isSave); return response;
  }
  try {
    await connect(); const before = state();
    assert.equal(quantity(before, 18), 0); assert.equal(before.wallet.res['-55'], 35);
    await page.waitForFunction(() => RoleCtrl.gInst().getRoleInfo().jade === 35);
    for (const [id, attr, expected] of [[16, -53, 100030], [17, -54, 100040], [55, -74, 60], [63, -77, 200]]) {
      assert.equal(quantity(before, id), 0); assert.equal(before.wallet.res[attr], expected);
    }
    assert.equal(quantity(before, 83), 2); assert.equal(quantity(before, 53), 3);
    await page.waitForFunction(() => { const r = RoleCtrl.gInst().getRoleInfo();
      return r.artifact_soul === 100030 && r.strategy === 100040 && r.attr_assets_secret === 60 && r.knife_stone === 200; });
    report.checks.push('native resource wallets migrate independently: secret points never become jade; exchange and migration items stay in inventory');
    report.checks.push('legacy 35 jade-discs migrate from inventory to native wallet once on entry');
    const replacement = (await selectAndReplace()).base_id;
    await page.waitForFunction(base => { const p = ViewMgr.gInst().getViewByName(ViewConst.gnrlMain).m_pageGroup[1]; return p.rightHeroItem.m_item_data?.bId === base; }, replacement);
    report.preview = await view(); assert.equal(report.preview.left, 105010); assert.equal(report.preview.right, replacement);
    assert.equal(report.preview.roster, 105010); assert.equal(report.preview.replacing, 1);
    assert.equal(quantity(state(), 1000130), quantity(before, 1000130) - 100);
    await page.screenshot({ path: path.join(output, 'pending-preview.png') });
    report.checks.push('native left original/right candidate preview, unchanged live roster and exact 100-jade charge');
    await page.close(); await connect();
    await page.waitForFunction(base => ViewMgr.gInst().getViewByName(ViewConst.gnrlMain).m_pageGroup[1].rightHeroItem.m_item_data?.bId === base, replacement);
    const loaded = await view(); assert.equal(loaded.left, 105010); assert.equal(loaded.roster, 105010); assert.equal(loaded.replacing, 1);
    const start = packets.length;
    await page.evaluate(() => ViewMgr.gInst().getViewByName(ViewConst.gnrlMain).m_pageGroup[1].rightHeroItem.clickSaveBtn());
    assert.equal((await waitPacket(start, 30304)).res, 1);
    await page.waitForFunction(base => { const p = ViewMgr.gInst().getViewByName(ViewConst.gnrlMain).m_pageGroup[1]; return p.leftHeroItem.m_item_data?.heroDt?.base_id === base && !GnrlCtrl.gInst().isSave; }, replacement);
    report.saved = await view(); assert.equal(report.saved.roster, replacement); assert.equal(report.saved.replacing, 0);
    assert.equal(report.saved.right, 0); assert.equal(report.saved.jade, 400);
    assert.equal(state().hero.heroes[0].base_id, replacement); assert.deepEqual(state().general.pending, {});
    await page.screenshot({ path: path.join(output, 'saved-hero.png') });
    report.checks.push('pending survives re-login; native save updates the visible hero before success and does not charge twice');
    await selectAndReplace(); const cancelStart = packets.length;
    await page.evaluate(() => ViewMgr.gInst().getViewByName(ViewConst.gnrlMain).m_pageGroup[1].leftHeroItem.clickQxBtn());
    assert.equal((await waitPacket(cancelStart, 30305)).res, 1);
    await page.waitForFunction(() => !GnrlCtrl.gInst().isSave); const canceled = await view();
    assert.equal(canceled.roster, replacement); assert.equal(canceled.replacing, 0); assert.equal(canceled.jade, 300);
    report.checks.push('native cancel retains original saved identity and keeps the paid preview cost');
    const recruitBefore = state(), recruitStart = packets.length;
    await page.evaluate(() => {
      const main = ViewMgr.gInst().getViewByName(ViewConst.gnrlMain); main.clickTab(0);
      main.m_pageGroup[0].clickTab(1); main.m_pageGroup[0].clickBtnHandler({ currentTarget: main.m_pageGroup[0].cp1 });
    });
    assert.equal((await waitPacket(recruitStart, 30301)).res, 1);
    const notice = packets.slice(recruitStart).find(p => p.cmd === 17021 && p.data.notice_type === 5); assert.ok(notice);
    report.rewards = notice.data.list;
    assert.ok(report.rewards.some(row => row.base_id === 1000130 && row.num === 200));
    assert.ok(report.rewards.some(row => row.base_id === 18 && row.num === 10));
    const after = state(); assert.equal(quantity(after, 1000120), quantity(recruitBefore, 1000120) - 10);
    assert.equal(after.hero.heroes.length, recruitBefore.hero.heroes.length);
    assert.equal(quantity(after, 1000130), 500); assert.equal(quantity(after, 18), 0);
    assert.equal(after.wallet.res['-55'], 45);
    await page.waitForFunction(() => {
      const view = ViewMgr.gInst().getViewByName(ViewConst.backpackGetAwardTipsUi);
      return view?.group?.scaleY === 1 && view.itemScroll?.visible && view.itemList?.length > 0 &&
        view.index === view.itemList.length && view.itemList.every(item => item.visible && item.nameLabel?.visible && item.nameLabel.text);
    }, null, { timeout: 30000 });
    await page.waitForFunction(() => PropsCtrl.gInst().findGoodsNum(1000130) === 500);
    await page.screenshot({ path: path.join(output, 'recruit-rewards.png') });
    report.checks.push('native ten-draw animation reaches fully rendered reward UI; exact fragments, replacement jade and jade-discs persist without silently creating heroes');
    await page.evaluate(() => ViewMgr.gInst().getViewByName(ViewConst.backpackGetAwardTipsUi).closeGetAwardUi());
    await page.waitForFunction(() => RoleCtrl.gInst().getRoleInfo().jade === 45);
    await page.evaluate(() => {
      GnrlCtrl.gInst().openShopUi();
    });
    await page.waitForFunction(() => ViewMgr.gInst().getViewByName(ViewConst.gnrlShop)?.numLabel?.text === '45');
    report.shopBefore = await page.evaluate(() => ({ jade: RoleCtrl.gInst().getRoleInfo().jade,
      moneyText: ViewMgr.gInst().getViewByName(ViewConst.gnrlShop).numLabel.text }));
    await page.screenshot({ path: path.join(output, 'summon-shop-before.png') });
    await page.evaluate(() => GnrlCtrl.gInst().clkShopItem(GnrlCtrl.gInst().getShopDtByRlm(0).find(item => item.shopId === 601001)));
    await page.waitForFunction(() => !!ViewMgr.gInst().getViewByName(ViewConst.gnrlShopTip)?.m_data);
    const shopBefore = state(), shopStart = packets.length;
    await page.evaluate(() => ViewMgr.gInst().getViewByName(ViewConst.gnrlShopTip).clickSendBtn());
    const bought = await waitPacket(shopStart, 12101); assert.equal(bought.today_buy_count, 1);
    const shopAfter = state(); assert.equal(shopAfter.wallet.res['-55'], 0);
    assert.equal(quantity(shopAfter, 105010), quantity(shopBefore, 105010) + 50);
    assert.equal(shopAfter.shop.buy['601001'].total, 1);
    await page.waitForFunction(() => RoleCtrl.gInst().getRoleInfo().jade === 0);
    await page.evaluate(() => {
      ViewMgr.gInst().getViewByName(ViewConst.backpackGetAwardTipsUi)?.closeGetAwardUi();
      ViewMgr.gInst().getViewByName(ViewConst.gnrlShopTip)?.onHide();
    });
    await page.screenshot({ path: path.join(output, 'summon-shop-after.png') });
    report.checks.push('native summon shop spends exact 45 wallet jade for 50 Sima Yi fragments and persists the purchase count');
    for (const [id, num] of [[105010, 1], [105010, 2], [100031, 1]]) {
      const before = state(), start = packets.length;
      await page.evaluate(({ id, num }) => BackpackCtrl.gInst().send17051(id, num), { id, num });
      const result = await waitPacket(start, 17051); assert.equal(result.res, 1); assert.equal(result.ids.length, num);
      const after = state(); assert.equal(after.hero.heroes.length, before.hero.heroes.length + num);
      assert.equal(quantity(after, id), quantity(before, id) - num * 50);
      await page.waitForFunction(() => { const v = ViewMgr.gInst().getViewByName(ViewConst.backpackGetAwardTipsUi);
        return v?.group?.scaleY === 1 && v.itemList?.length > 0 && v.index === v.itemList.length &&
          v.itemList.every(item => item.visible && item.nameLabel?.visible && item.nameLabel.text && item.itemSlot?.is_hero_goods);
      });
      const shown = await page.evaluate(() => ViewMgr.gInst().getViewByName(ViewConst.backpackGetAwardTipsUi).itemDataGroup.map(item => ({ base_id: item.base_id, is_hero: item.is_hero })));
      assert.deepEqual(shown.map(item => item.base_id), result.ids.map(item => item.base_id));
      if (id === 105010) assert.ok(result.ids.every(item => item.base_id === 105010));
      else {
        const config = JSON.parse(await fs.readFile(path.join(__dirname, '../data/config/config/hero_data.json'))).heroBase;
        for (const item of result.ids) { assert.equal(config[item.base_id].realm, 1); assert.ok(config[item.base_id].max_star >= 10); }
      }
      await page.screenshot({ path: path.join(output, 'synthesis-' + id + '-' + num + '.png') });
      await page.evaluate(() => ViewMgr.gInst().getViewByName(ViewConst.backpackGetAwardTipsUi).closeGetAwardUi());
    }
    await page.evaluate(() => ViewMgr.gInst().closeExceptPointView({ [ViewConst.mainUpUi]: true }));
    const marketResults = [];
    for (const [tab, type, attr, refreshCost] of [[0, 3, -3, 20], [1, 4, -53, 100], [2, 5, -54, 100], [3, 6, -92, 10]]) {
      await page.evaluate(tab => ShopCtrl.gInst().openMarketUi(tab), tab);
      await page.waitForFunction(type => { const v = ViewMgr.gInst().getViewByName(ViewConst.marketUi);
        return v?.cur_type === type && v.shopList?.getVirtualElementAt(0)?.data?.[0]; }, type);
      const shelfBefore = state(), item = shelfBefore.shop.market[type].list[0];
      const buyStart = packets.length;
      await page.evaluate(() => ViewMgr.gInst().getViewByName(ViewConst.marketUi).shopList.getVirtualElementAt(0).gouMain(1));
      assert.equal((await waitPacket(buyStart, 12111)).res, 1);
      const boughtState = state(); assert.equal(boughtState.wallet.res[attr], shelfBefore.wallet.res[attr] - item.price);
      assert.equal(quantity(boughtState, item.base_id), quantity(shelfBefore, item.base_id) + item.num);
      assert.equal(boughtState.shop.market[type].list[0].is_buy, 1);
      await page.waitForFunction(() => { const v = ViewMgr.gInst().getViewByName(ViewConst.backpackGetAwardTipsUi);
        return v?.group?.scaleY === 1 && v.itemList?.length > 0 && v.index === v.itemList.length; });
      await page.evaluate(() => ViewMgr.gInst().getViewByName(ViewConst.backpackGetAwardTipsUi).closeGetAwardUi());
      const duplicateStart = packets.length; await page.evaluate(type => ShopCtrl.gInst().send12111(type, 0), type);
      assert.equal((await waitPacket(duplicateStart, 12111)).res, 0); assert.deepEqual(state(), boughtState);
      for (const free of [true, false]) {
        const beforeRefresh = state(), refreshStart = packets.length;
        await page.evaluate(() => { const v = ViewMgr.gInst().getViewByName(ViewConst.marketUi);
          v.btnClick({ currentTarget: v.refreshGroup }); });
        // A red-kit warning is a real native confirmation; accept only when it appears.
        for (let i = 0; i < 25 && !packets.slice(refreshStart).some(p => p.cmd === 12112); i++) {
          await page.evaluate(() => { const v = ViewMgr.gInst().getViewByName(ViewConst.aletNormalUi);
            if (v?.itemData?.str?.includes('红色锦囊') && v.itemData.backFun) v.clickOkBtn(); });
          await new Promise(r => setTimeout(r, 80));
        }
        assert.equal((await waitPacket(refreshStart, 12112)).res, 1);
        const afterRefresh = state(); assert.equal(afterRefresh.wallet.res[attr], beforeRefresh.wallet.res[attr] - (free ? 0 : refreshCost));
        assert.equal(afterRefresh.shop.market[type].free_used, 1);
        assert.equal(afterRefresh.shop.market[type].refresh_used, free ? 0 : 1);
        assert.deepEqual(afterRefresh.bag, beforeRefresh.bag);
      }
      const settled = state();
      await page.waitForFunction(expected => ViewMgr.gInst().getViewByName(ViewConst.marketUi).assetNumLab.text === String(expected), settled.wallet.res[attr]);
      await page.screenshot({ path: path.join(output, 'market-' + type + '.png') });
      marketResults.push({ type, purchased: item, balance: settled.wallet.res[attr], free_used: 1, paid_used: 1 });
      await page.evaluate(() => ViewMgr.gInst().getViewByName(ViewConst.marketUi).onHide());
    }
    report.markets = marketResults; report.checks.push('native four market tabs buy exact goods once, reject duplicates, refresh free then paid in the configured currency');
    const final = state(); await page.close(); await connect();
    await page.waitForFunction(expected => Object.keys(HeroCtrl.gInst().heroScmdDt).length === expected, final.hero.heroes.length);
    assert.deepEqual(state(), final);
    report.checks.push('native named and elite fragment synthesis displays actual heroes, consumes exact pieces and survives re-login');
    assert.equal(report.errors.length, 0); assert.equal(report.failedRequests.length, 0); report.passed = true;
  } catch (error) {
    report.passed = false; report.failure = error.stack || String(error);
    if (page && !page.isClosed()) { report.lastView = await view().catch(() => null);
      report.marketView = await page.evaluate(() => { const v = ViewMgr.gInst().getViewByName(ViewConst.marketUi);
        return v ? { type: v.cur_type, balance: v.assetNumLab?.text, roleGold: RoleCtrl.gInst().getRoleInfo().gold } : null; }).catch(() => null);
      await page.screenshot({ path: path.join(output, 'failure.png') }).catch(() => {}); }
    process.exitCode = 1;
  } finally {
    await fs.writeFile(path.join(output, 'report.json'), JSON.stringify(report, (_, x) => typeof x === 'bigint' ? String(x) : x, 2));
    await browser.close(); console.log(JSON.stringify({ output, ...report }, (_, x) => typeof x === 'bigint' ? String(x) : x, 2));
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
