// Native CLI Playwright acceptance on disposable local accounts and the isolated database only.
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
  const { decode, ByteReader } = await import('../src/net/codec.ts');
  const root = path.resolve(__dirname, '../data/runtime-verification'), dbFile = path.join(root, 'game.db');
  const stamp = Date.now(), output = path.join(root, 'activity-draw-browser-' + stamp);
  await fs.mkdir(output, { recursive: true });
  const schemas = JSON.parse(await fs.readFile(path.join(__dirname, '../data/protocol/recv.json')));
  const report = { origin: 'http://127.0.0.1:19000', account: 'activity_draw_native_' + stamp, checks: [], errors: [], failedRequests: [] };
  const db = new Db(dbFile);
  try {
    const repo = new Repo(db), account = repo.findOrCreateAccount({ account: report.account, zoneId: 1 });
    const row = repo.createRole({ accountId: account.id, zoneId: 1, name: '活动' + String(stamp).slice(-6), lev: 180, career: 0, sex: 1, realm: 0, gold: 0 });
    report.rid = row.rid;
    const player = new Player(repo, row);
    player.set('hero', { heroes: [createHero(105010, 1, 100, 5)], next_id: 2, max_num: 100, buy_count: 0 });
    player.set('formation', { pos: { '6': 1 } });
    player.set('activity', { pjsets: { wish: 105130, had: {}, remain: 1, free_at: 0, gold_date: '', gold_used: 0, first_red: 0 },
      jade: { wish: {}, total: 0, claimed: [], free_at: 0, gold_date: '', gold_used: 0, pity: 29, first_red: 0 } });
    addItem(player, 1000380, 10); player.flush(true);
  } finally { db.close(); }
  const state = () => { const db = new Db(dbFile); try {
    const repo = new Repo(db); return Object.fromEntries(['activity', 'bag', 'wallet', 'hero'].map(key => [key, repo.loadModule(report.rid, key, {})]));
  } finally { db.close(); } };
  const count = (s, id) => s.bag.items.filter(i => i.base_id === id).reduce((n, i) => n + i.num, 0);
  const browser = await chromium.launch({ channel: 'msedge', headless: true });
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } }), packets = [];
  page.on('websocket', ws => ws.on('framereceived', frame => { if (typeof frame.payload !== 'string') {
    const b = Buffer.from(frame.payload), cmd = b.readUInt16LE(4);
    if (schemas[cmd]) packets.push({ cmd, data: decode(schemas[cmd], new ByteReader(b.subarray(6))) });
  } }));
  page.on('pageerror', error => report.errors.push(error.stack || error.message));
  page.on('requestfailed', r => report.failedRequests.push({ url: r.url(), error: r.failure()?.errorText }));
  page.on('response', r => { if (r.status() >= 400) report.failedRequests.push({ url: r.url(), status: r.status() }); });
  const waitPacket = async (start, cmd) => {
    for (let i = 0; i < 200; i++) { const found = packets.slice(start).find(p => p.cmd === cmd); if (found) return found.data; await new Promise(r => setTimeout(r, 50)); }
    throw Error('Missing native response ' + cmd);
  };
  const ask = async (cmd, data = {}) => { const start = packets.length;
    await page.evaluate(({ cmd, data }) => NetMgr.gInst().sendMsg(cmd, data), { cmd, data }); return waitPacket(start, cmd); };
  async function login() {
    await page.goto(report.origin + '/index.html');
    await page.waitForFunction(() => globalThis.LoginCtrl?.gLoginCtrl?.m_sltPoy);
    await page.evaluate(account => LoginCtrl.gInst().startLogin(account), report.account);
    await page.waitForFunction(() => !!LoginCtrl.gInst().m_curSelectServerData);
    await page.evaluate(() => LoginCtrl.gInst().connectServer());
    await page.waitForFunction(() => !!RoleCtrl.gInst().getRoleInfo() && HangupCtrl.gInst().m_curStageId > 0);
    await ask(30607); await ask(19305);
    await page.waitForFunction(() => !!DesenoActivityCtrl.gInst().getCurlModel().scmd30607Data && !!DesenoActivityCtrl.gInst().getCurlModel().scmd19305Data);
    await page.evaluate(() => ViewMgr.gInst().closeExceptPointView({ [ViewConst.mainUpUi]: true }));
  }
  async function rewardsScreenshot(name) {
    await page.waitForFunction(() => { const v = ViewMgr.gInst().getViewByName(ViewConst.backpackGetAwardTipsUi);
      return v?.group?.scaleY === 1 && v.itemList?.length > 0 && v.index === v.itemList.length
        && v.itemList.every(i => { const icon = i.itemSlot?.m_itemView?.getChildByName('itemGroup')?.getChildByName('upGroup')?.getChildByName('iconImg');
          return i.visible && i.nameLabel?.visible && i.nameLabel.text && icon?.visible && icon.texture?.textureWidth > 1; }); });
    await page.screenshot({ path: path.join(output, name) });
    const shown = await page.evaluate(() => ViewMgr.gInst().getViewByName(ViewConst.backpackGetAwardTipsUi).itemDataGroup.map(i => ({ base_id: i.base_id, is_hero: i.is_hero })));
    await page.evaluate(() => ViewMgr.gInst().getViewByName(ViewConst.backpackGetAwardTipsUi).closeGetAwardUi());
    return shown;
  }
  try {
    await login();
    await page.evaluate(() => DesenoActivityCtrl.gInst().openDesenoActivityUi(12));
    await page.waitForFunction(() => ViewMgr.gInst().getViewByName(ViewConst.desenoActivityUi)?.m_pageGroup?.[12]?.freeBtn1?.visible);
    const start = packets.length;
    await page.evaluate(() => { const v = ViewMgr.gInst().getViewByName(ViewConst.desenoActivityUi).m_pageGroup[12]; v.btnClick({ currentTarget: v.freeBtn1 }); });
    const result = await waitPacket(start, 30609); assert.equal(result.res, 1); assert.equal(result.remain_stage, 60); assert.equal(result.had_times, 1);
    const won = state(); assert.equal(count(won, 105130), 50); assert.equal(won.hero.heroes.length, 1);
    const shown = await rewardsScreenshot('wish-fifty-fragments.png');
    assert.equal(shown[0].base_id, 105130); assert.equal(Boolean(shown[0].is_hero), false);
    report.checks.push('native point-hero free button plays its animation and shows fifty configured wish fragments without creating a full hero');
    assert.equal((await ask(17051, { id: 105130, num: 1 })).res, 1);
    await rewardsScreenshot('wish-synthesized-hero.png');
    assert.equal(count(state(), 105130), 0); assert.equal(state().hero.heroes.filter(h => h.base_id === 105130).length, 1);
    report.checks.push('fifty wish fragments combine through the actual 17051 native flow into one matching hero');
    await page.evaluate(() => { const v = ViewMgr.gInst().getViewByName(ViewConst.desenoActivityUi); v.btnClick({ currentTarget: v.tabBtn14 }); });
    await page.waitForFunction(() => ViewMgr.gInst().getViewByName(ViewConst.desenoActivityUi)?.m_pageGroup?.[14]?.wishBtn);
    await page.evaluate(() => DesenoActivityCtrl.gInst().showJadeWishUi());
    await page.waitForFunction(() => ViewMgr.gInst().getViewByName(ViewConst.tgysActWishUi)?.listC?.length === 9);
    const libraries = await page.evaluate(() => ViewMgr.gInst().getViewByName(ViewConst.tgysActWishUi).listC.source.map(l => ({ id: l.lib_id, name: l.lib_name, ids: l.items.map(i => i.base_id) })));
    assert.ok(libraries.every(l => l.ids.length === 4 && l.id !== 990001));
    await page.waitForFunction(() => { const list = ViewMgr.gInst().getViewByName(ViewConst.tgysActWishUi).cpL1;
      return list.numChildren > 0 && Array.from({ length: list.numChildren }, (_, n) => list.getChildAt(n)).every(r =>
        [1, 2, 3, 4].every(i => { const icon = r['item' + i]?.m_itemView?.getChildByName('itemGroup')?.getChildByName('upGroup')?.getChildByName('iconImg');
          return icon?.visible && icon.texture?.textureWidth > 1; })); });
    await page.screenshot({ path: path.join(output, 'nine-jade-wish-libraries.png') });
    const wishStart = packets.length;
    await page.evaluate(() => { const v = ViewMgr.gInst().getViewByName(ViewConst.tgysActWishUi);
      v.listC.source[1].items.forEach((item, i) => item.selected = i === 0 ? 1 : 0); v.onClick({ currentTarget: v.cpB2 }); });
    assert.equal((await waitPacket(wishStart, 19307)).res, 1);
    assert.equal(state().activity.jade.wish['1001002'], 4000102);
    report.checks.push('native jade wish UI renders nine real four-slot libraries and saves a blue-jade wish using its real confirm handler');
    const before = state(), drawStart = packets.length;
    await page.evaluate(() => { const v = ViewMgr.gInst().getViewByName(ViewConst.desenoActivityUi).m_pageGroup[14]; v.btnClick({ currentTarget: v.onceBtn2 }); });
    const drawn = await waitPacket(drawStart, 19308); assert.equal(drawn.res, 1); assert.equal(drawn.item_list.length, 10);
    const after = state(); assert.equal(count(after, 1000380), count(before, 1000380) - 10); assert.equal(after.hero.heroes.length, before.hero.heroes.length);
    assert.equal(after.activity.jade.total, 10); assert.equal(after.activity.jade.free_at, 0);
    const cfg = JSON.parse(await fs.readFile(path.join(__dirname, '../data/config/config/activity_jade_draw_data.json')));
    const valid = new Set(Object.values(cfg[6]).filter(r => r.unique_id === 1999051).map(r => r.item_id));
    assert.ok(drawn.item_list.every(i => valid.has(i.base_id)));
    await rewardsScreenshot('ten-jade-rewards.png');
    report.checks.push('native jade ten-draw consumes ten stones, shows ten configured materials, preserves its free single and never injects a synthetic demon reward');
    const claimStart = packets.length;
    await page.evaluate(() => { const v = ViewMgr.gInst().getViewByName(ViewConst.desenoActivityUi).m_pageGroup[14]; v.btnClick({ currentTarget: v.cpG1 }); });
    assert.equal((await waitPacket(claimStart, 19309)).res, 1);
    await rewardsScreenshot('jade-stage-reward.png');
    assert.equal(count(state(), 1000380), 2); assert.deepEqual(state().activity.jade.claimed, [10]);
    const final = state(); assert.equal((await ask(19309, { stage: 10 })).res, 0); assert.deepEqual(state(), final);
    await login(); assert.deepEqual(state(), final);
    report.checks.push('native stage reward grants two stones exactly once; wish, quantities, free use, pity and synthesis survive re-login');
    assert.deepEqual(report.errors, []); assert.deepEqual(report.failedRequests, []);
    report.libraries = libraries; report.drawn = drawn.item_list; report.passed = true;
  } catch (error) {
    report.passed = false; report.failure = error.stack || String(error); process.exitCode = 1;
    report.ui = await page.evaluate(() => { const v = ViewMgr.gInst().getViewByName(ViewConst.desenoActivityUi);
      const wish = ViewMgr.gInst().getViewByName(ViewConst.tgysActWishUi), reward = ViewMgr.gInst().getViewByName(ViewConst.backpackGetAwardTipsUi);
      const inspect = slot => { const icon = slot?.m_itemView?.getChildByName('itemGroup')?.getChildByName('upGroup')?.getChildByName('iconImg');
        return { path: slot?.m_loadIconPath, visible: icon?.visible, width: icon?.texture?.textureWidth }; };
      return { day: NetMgr.gInst().getTheServerDay(), select: v?.select_index,
        reward: reward?.itemList?.map(i => ({ keys: Object.keys(i).filter(k => /slot|item/i.test(k)), name: i.nameLabel?.text, slot: inspect(i.itemSlot) })),
        wish: wish?.cpL1 && Array.from({ length: wish.cpL1.numChildren }, (_, n) => { const r = wish.cpL1.getChildAt(n);
          return { keys: Object.keys(r).filter(k => /item/.test(k)), items: [1,2,3,4].map(i => inspect(r['item' + i])) }; }) }; }).catch(() => null);
    await page.screenshot({ path: path.join(output, 'failure.png') }).catch(() => {});
  } finally {
    await fs.writeFile(path.join(output, 'report.json'), JSON.stringify(report, null, 2));
    await fs.writeFile(path.join(output, 'packets.json'), JSON.stringify(packets, (_, v) => typeof v === 'bigint' ? String(v) : v, 2));
    await browser.close(); console.log(JSON.stringify({ output, ...report }, null, 2));
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
