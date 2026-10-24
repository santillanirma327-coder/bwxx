// Only isolated 19000/19001 and a disposable fixture in runtime-verification/game.db.
const assert = require('node:assert/strict'), fs = require('node:fs/promises'), path = require('node:path');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright-core');
async function main() {
  const { Db } = await import('../src/db/db.ts'), { Repo } = await import('../src/db/repo.ts');
  const { Player } = await import('../src/game/player.ts'), { createHero } = await import('../src/game/modules/hero.ts');
  const { addItem, countItem } = await import('../src/game/services/item.ts');
  const { addRes, getByLabel } = await import('../src/game/services/wallet.ts');
  const { RES_ATTR } = await import('../src/game/services/attrs.ts');
  const { decode, ByteReader } = await import('../src/net/codec.ts');
  const root = path.resolve(__dirname, '../data/runtime-verification'), stamp = Date.now();
  const output = path.join(root, 'gameplay-achievement-browser-' + stamp), dbFile = path.join(root, 'game.db');
  await fs.mkdir(output, { recursive: true });
  const json = v => JSON.stringify(v, (_, v) => typeof v === 'bigint' ? String(v) : v, 2);
  const report = { isolatedFixture: true, account: 'gameplay_achievement_' + stamp, checks: [], errors: [], failedRequests: [] };
  const withRepo = fn => { const db = new Db(dbFile); try { return fn(new Repo(db)); } finally { db.close(); } };
  const rid = withRepo(repo => {
    const a = repo.findOrCreateAccount({ account: report.account, zoneId: 1 });
    const p = new Player(repo, repo.createRole({ accountId: a.id, zoneId: 1, name: '累计' + String(stamp).slice(-6), lev: 200, career: 0, sex: 1, realm: 0, gold: 0 }));
    const strong = Array.from({ length: 20 }, (_, i) => createHero([105020, 205010, 305010, 405010][i % 4], i + 1, 100, 6));
    strong[0].star = 10; strong[0].wake_lev = 1; strong[1].star = 10;
    p.set('hero', { heroes: [...strong, ...Array.from({ length: 10 }, (_, i) => createHero(101010, i + 21, 1, 1))], next_id: 31, max_num: 100, buy_count: 0 });
    p.set('formation', { pos: { '3': 1 } });
    const day = new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 10);
    p.set('travel', { day, seq: 7, freeUsed: 0, lastRefresh: 0, finished: [], events:
      [5, 6, 4, 1, 1, 1].map((rare_id, i) => ({ id: i + 1, base_id: [100025, 100031, 100019, 100001, 100002, 100003][i], rare_id,
        cond_ids: rare_id >= 5 ? [rare_id - 1, 6, 7, 8] : rare_id === 4 ? [3, 6, 7] : [1, 6], hero_ids: [], accept_time: 0, finish_time: 0, done: false })) });
    addItem(p, 1000120, 10); addRes(p, RES_ATTR.travel, 22000); addRes(p, RES_ATTR.gold, 5000); assert.equal(p.flush(true), true); return p.rid;
  }); report.rid = rid;
  const state = () => withRepo(repo => { const p = new Player(repo, repo.getRole(rid)); return {
    progress: repo.loadModule(rid, 'gameplayAchievementProgress', {}), heroes: repo.loadModule(rid, 'hero', {}),
    acquisition: repo.loadModule(rid, 'achievementProgress', {}), tactics: repo.loadModule(rid, 'tactics', {}), stones: countItem(p, 8000900),
    travel: repo.loadModule(rid, 'travel', {}), achieve: repo.loadModule(rid, 'achieve', {}),
    coin: getByLabel(p, 'coin'), travelValue: getByLabel(p, 'travel'), gold: getByLabel(p, 'gold'),
    generalTokens: countItem(p, 1000120), travelTokens: countItem(p, 1000160), wines: countItem(p, 1000080),
  }; });
  const schemas = JSON.parse(await fs.readFile(path.join(__dirname, '../data/protocol/recv.json'))), packets = [];
  const browser = await chromium.launch({ channel: 'msedge', headless: true, args: ['--disable-background-timer-throttling', '--disable-renderer-backgrounding'] });
  const page = await browser.newPage({ viewport: { width: 900, height: 1000 } });
  page.on('pageerror', e => report.errors.push(e.stack || e.message));
  page.on('requestfailed', r => report.failedRequests.push({ url: r.url(), error: r.failure()?.errorText }));
  page.on('response', r => { if (r.status() >= 400) report.failedRequests.push({ url: r.url(), status: r.status() }); });
  page.on('websocket', ws => ws.on('framereceived', f => { if (typeof f.payload === 'string') return; const b = Buffer.from(f.payload), cmd = b.readUInt16LE(4);
    if (schemas[cmd]) packets.push({ cmd, data: decode(schemas[cmd], new ByteReader(b.subarray(6))) }); }));
  const wait = async (start, cmd) => { const end = Date.now() + 25000; while (Date.now() < end) { const p = packets.slice(start).find(p => p.cmd === cmd); if (p) return p.data; await page.waitForTimeout(50); } throw Error('Missing packet ' + cmd); };
  const native = async (cmd, fn, arg) => { const start = packets.length; await page.evaluate(fn, arg); return wait(start, cmd); };
  const ask = (cmd, data = {}) => native(cmd, ({ cmd, data }) => NetMgr.gInst().sendMsg(cmd, data), { cmd, data });
  const clean = () => page.evaluate(() => ViewMgr.gInst().closeExceptPointView({ [ViewConst.mainUpUi]: true }));
  const entry = (list, id) => list.achieve_list.find(r => r.id === id);
  const login = async () => {
    await page.goto('http://127.0.0.1:19000/index.html'); await page.waitForFunction(() => globalThis.LoginCtrl?.gLoginCtrl?.m_sltPoy);
    await page.evaluate(a => LoginCtrl.gInst().startLogin(a), report.account); await page.waitForFunction(() => !!LoginCtrl.gInst().m_curSelectServerData);
    await page.evaluate(() => LoginCtrl.gInst().connectServer()); await page.waitForFunction(() => !!RoleCtrl.gInst().getRoleInfo() && HangupCtrl.gInst().m_curStageId > 0);
    await page.waitForTimeout(700); await clean();
  };
  const claim = async id => {
    await clean(); await page.evaluate(() => AcvCtrl.gInst().openAcvAct(1));
    await native(12501, () => AcvCtrl.gInst().send12501()); await page.waitForTimeout(1000);
    await page.waitForFunction(id => {
      const p = ViewMgr.gInst().getViewByName(ViewConst.achieveActUi)?.m_pageGroup?.find(p => p instanceof AcvPage);
      if (!p?.itemList || p.itemList.numChildren < 2) return false;
      const index = p.itemCltn.source.findIndex(r => r.achieveId === id), stride = p.itemList.getChildAt(1).y - p.itemList.getChildAt(0).y;
      p.scroller.stopAnimation(); p.validateNow(); p.itemList.validateNow(); p.scroller.viewport.scrollV = index * stride;
      const r = Array.from({ length: p.itemList.numChildren }, (_, i) => p.itemList.getChildAt(i)).find(r => r.data?.achieveId === id);
      if (!r?.cp3?.visible) return false; const pt = r.cp3.localToGlobal(0, 0), top = p.scroller.localToGlobal(0, 0), end = p.scroller.localToGlobal(0, p.scroller.height);
      return pt.y >= top.y && pt.y + 30 <= end.y;
    }, id);
    await page.screenshot({ path: path.join(output, 'achievement-' + id + '.png') });
    const result = await native(12503, id => {
      const p = ViewMgr.gInst().getViewByName(ViewConst.achieveActUi).m_pageGroup.find(p => p instanceof AcvPage);
      const r = Array.from({ length: p.itemList.numChildren }, (_, i) => p.itemList.getChildAt(i)).find(r => r.data?.achieveId === id);
      if (!r?.cp3?.visible) throw Error('Native achievement claim hidden ' + id); r.cp3.dispatchEventWith(egret.TouchEvent.TOUCH_TAP, true);
    }, id); assert.equal(result.res, 1, result.msg);
  };
  try {
    await login(); const initial = await ask(12501);
    for (const id of [1701, 1801, 1901, 2001]) assert.equal(entry(initial, id).progress, 0);
    await page.evaluate(() => GnrlCtrl.gInst().openMainUi(0));
    await page.waitForFunction(() => ViewMgr.gInst().getViewByName(ViewConst.gnrlMain)?.m_pageGroup?.[0]?.cp1);
    const draw = await native(30301, () => { const m = ViewMgr.gInst().getViewByName(ViewConst.gnrlMain); m.clickTab(0); m.m_pageGroup[0].clickTab(1); m.m_pageGroup[0].clickBtnHandler({ currentTarget: m.m_pageGroup[0].cp1 }); });
    assert.equal(draw.res, 1); assert.equal(state().progress.generalDraws, 10); assert.equal(state().generalTokens, 0); assert.equal(state().heroes.heroes.length, 30);
    await page.waitForFunction(() => { const v = ViewMgr.gInst().getViewByName(ViewConst.backpackGetAwardTipsUi); return v?.group?.scaleY === 1 && v.index === v.itemList.length && v.itemList.every(i => i.visible && i.nameLabel?.visible); });
    await page.screenshot({ path: path.join(output, 'general-ten.png') });
    await page.evaluate(() => ViewMgr.gInst().getViewByName(ViewConst.backpackGetAwardTipsUi).closeGetAwardUi());
    const generalBefore = state(); await claim(1701);
    assert.equal(state().generalTokens - generalBefore.generalTokens, 1); assert.equal(state().coin - generalBefore.coin, 100000);
    report.checks.push('Native general ten-draw and complete rewards animation count ten; real achievement claim grants exactly one token and 100000 coin');

    await clean(); await page.evaluate(() => HeroCtrl.gInst().openHeroResolveUi(0));
    await page.waitForFunction(() => ViewMgr.gInst().getViewByName(ViewConst.resolveSystemUi)?.pageGro?.[0]?.cp10);
    for (const expected of [8, 10]) {
      await page.evaluate(() => ViewMgr.gInst().getViewByName(ViewConst.resolveSystemUi).pageGro[0].cp10.dispatchEventWith(egret.TouchEvent.TOUCH_TAP, true));
      await page.waitForFunction(n => HeroCtrl.gInst().resolveList.length === n, expected === 8 ? 8 : 2); await page.waitForTimeout(1500);
      await page.evaluate(() => ViewMgr.gInst().getViewByName(ViewConst.resolveSystemUi).pageGro[0].cp9.dispatchEventWith(egret.TouchEvent.TOUCH_TAP, true));
      await page.waitForFunction(() => ViewMgr.gInst().getViewByName(ViewConst.heroResolveRewardUi)?.cp5);
      assert.equal((await native(20012, () => ViewMgr.gInst().getViewByName(ViewConst.heroResolveRewardUi).cp5.dispatchEventWith(egret.TouchEvent.TOUCH_TAP, true))).res, 1);
      assert.equal(state().progress.sacrificedHeroes, expected); await page.waitForTimeout(1500);
      await clean();
      if (expected === 8) { await page.evaluate(() => HeroCtrl.gInst().openHeroResolveUi(0)); await page.waitForFunction(() => ViewMgr.gInst().getViewByName(ViewConst.resolveSystemUi)?.pageGro?.[0]?.cp10); }
    }
    assert.equal(state().heroes.heroes.length, 20); const sacrificeBefore = state(); await claim(2001);
    assert.equal(state().wines - sacrificeBefore.wines, 1); assert.equal(state().coin - sacrificeBefore.coin, 50000);
    report.checks.push('Native sacrifice quick-select, reward preview and confirm remove 8 then 2 actual heroes; exact achievement wine and 50000 coin');

    for (const id of [3, 1, 2]) {
      await clean(); await page.evaluate(() => TravelCtrl.gInst().openTravelViewWithOut());
      await page.waitForFunction(() => ViewMgr.gInst().getViewByName(ViewConst.travelUi)?.travelInfo?.event_list?.length);
      await page.evaluate(id => {
        const v = ViewMgr.gInst().getViewByName(ViewConst.travelUi); let row;
        for (let i = 0; i < v.travelList.dataProvider.length; i++) { const r = v.travelList.getVirtualElementAt(i); row = r.m_itemSlotGroup.find(r => r.info?.id === id); if (row) break; }
        if (!row) throw Error('Missing native travel event ' + id); row.excuteGroup.dispatchEventWith(egret.TouchEvent.TOUCH_TAP, true);
      }, id);
      await page.waitForFunction(() => !!ViewMgr.gInst().getViewByName(ViewConst.travelDispatchUi)?.info);
      await page.evaluate(() => ViewMgr.gInst().getViewByName(ViewConst.travelDispatchUi).oneKeyBtn.dispatchEventWith(egret.TouchEvent.TOUCH_TAP, true));
      report.travelSelections ??= [];
      report.travelSelections.push(await page.evaluate(() => { const v = ViewMgr.gInst().getViewByName(ViewConst.travelDispatchUi); return { id: v.info.id, conditions: v.info.cond_list,
        selected: v.select_item_list.map(h => ({ id: h.id, star: h.star, realm: h.realm, base_id: h.base_id })) }; }));
      const before = state(); assert.equal((await native(30202, () => ViewMgr.gInst().getViewByName(ViewConst.travelDispatchUi).excuteBtn.dispatchEventWith(egret.TouchEvent.TOUCH_TAP, true))).res, 1);
      assert.equal(before.travelValue - state().travelValue, 2000);
      assert.equal(state().progress.travelOrange || 0, id === 3 ? 0 : 1); assert.equal(state().progress.travelRed || 0, id === 2 ? 1 : 0);
    }
    const travelBefore = state(); await claim(1801); await claim(1901);
    assert.equal(state().travelTokens - travelBefore.travelTokens, 3); assert.equal(state().coin - travelBefore.coin, 150000);
    report.checks.push('Native purple/orange/red dispatches: rarity4 contributes neither; 5/6 count separate acceptance immediately, exact three refresh tokens and 150000 coin claimed before order completion');
    const slotBefore = state(); assert.equal(entry(await ask(12501), 5701).progress, 0);
    for (const [hero, pos] of [[1, 2], [1, 3], [2, 2]]) {
      await clean(); await page.evaluate(id => HeroCtrl.gInst().opHMainFun(HeroCtrl.gInst().getHeroDataByHeroId(id)), hero);
      await page.waitForFunction(id => ViewMgr.gInst().getViewByName(ViewConst.heroMainUi)?.m_data?.id === id, hero);
      await page.waitForTimeout(1500); await page.evaluate(() => ViewMgr.gInst().getViewByName(ViewConst.heroMainUi).selectTab('tacui'));
      await page.waitForFunction(() => Object.values(ViewMgr.gInst().getViewByName(ViewConst.heroMainUi).pageG).some(p => p instanceof HeroTacUi && p.visible && p.m_list?.length === 3));
      await page.evaluate(pos => { const p = Object.values(ViewMgr.gInst().getViewByName(ViewConst.heroMainUi).pageG).find(p => p instanceof HeroTacUi);
        p[pos === 2 ? 'cp3' : 'cp4'].dispatchEventWith(egret.TouchEvent.TOUCH_TAP, true); }, pos);
      await page.waitForFunction(() => ViewMgr.gInst().getViewByName(ViewConst.aletNormalUi)?.visible);
      const result = await native(12703, () => { const v = ViewMgr.gInst().getViewByName(ViewConst.aletNormalUi); v.okBtn.dispatchEventWith(egret.TouchEvent.TOUCH_TAP, true); });
      assert.equal(result.res, 1, result.msg); await page.waitForTimeout(300);
    }
    assert.equal(slotBefore.gold - state().gold, 2000); assert.equal(state().acquisition.tacticsSlots.length, 3);
    await claim(5701); assert.equal(state().stones - slotBefore.stones, 5);
    assert.equal((await native(12503, () => AcvCtrl.gInst().send12503(5701))).res, 0);
    report.checks.push('Native hero tactics tab and actual 500/1000 gold confirmation unlock three paid slots, exact 2000 gold spent and five tactics stones achievement claimed once');
    for (const id of [1701, 1801, 1901, 2001]) assert.equal((await native(12503, id => AcvCtrl.gInst().send12503(id), id)).res, 0);
    const durable = state(); await login(); const final = await ask(12501);
    for (const id of [1701, 1801, 1901, 2001, 5701]) assert.equal(entry(final, id).status, 2);
    assert.equal(entry(final, 5702).status, 0);
    assert.equal(entry(final, 1702).status, 1); for (const id of [1703, 1802, 1902, 2002]) assert.equal(entry(final, id).status, 0);
    assert.deepEqual(state(), durable); report.checks.push('All actual action counters, exact balances, accepted teams and claim states survive cold login; duplicates refused and next unmet thresholds remain locked');
    assert.deepEqual(report.errors, []); assert.deepEqual(report.failedRequests, []); report.passed = true;
  } catch (error) { report.passed = false; report.failure = error.stack || String(error); report.tail = packets.slice(-15).map(p => ({ cmd: p.cmd, res: p.data.res, msg: p.data.msg })); process.exitCode = 1; await page.screenshot({ path: path.join(output, 'failure.png') }).catch(() => {});
  } finally { await fs.writeFile(path.join(output, 'report.json'), json(report)); await fs.writeFile(path.join(output, 'packets.json'), json(packets)); await browser.close(); console.log(json({ output, ...report })); }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
