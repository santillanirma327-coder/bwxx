const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { chromium } = require('./browserRuntime.cjs');
const runtime = require('./browserRuntime.cjs').settings();

async function main() {
  const { Db } = await import('../src/db/db.ts'), { Repo } = await import('../src/db/repo.ts');
  const { Player } = await import('../src/game/player.ts'), { createHero } = await import('../src/game/modules/hero.ts');
  const { addEquipItem, addItem, getBag, countItem } = await import('../src/game/services/item.ts');
  const { addByLabel, getByLabel } = await import('../src/game/services/wallet.ts');
  const { decode, ByteReader } = await import('../src/net/codec.ts');
  const stamp = Date.now(), root = path.resolve(runtime.outputRoot), dbFile = runtime.dbFile;
  const output = path.join(root, 'jinnang-economy-browser-' + stamp); await fs.mkdir(output, { recursive: true });
  const report = { account: 'silk_native_' + stamp, checks: [], errors: [], failedRequests: [], sockets: [] };
  const ids = {}, db = new Db(dbFile);
  try {
    const repo = new Repo(db), account = repo.findOrCreateAccount({ account: report.account, zoneId: 1 });
    const p = new Player(repo, repo.createRole({ accountId: account.id, zoneId: 1, name: '锦囊' + String(stamp).slice(-5), lev: 190, career: 0, sex: 1, realm: 0, gold: 0 }));
    report.rid = p.rid;
    const heroes = [105010, 105060, 205040, 105020, 105040].map((base, i) => createHero(base, i + 1, 100, 15));
    ids.normal = addEquipItem(p, 9030010).id; ids.redBag = addEquipItem(p, 9070020).id; ids.gold = addEquipItem(p, 9070010).id;
    ids.singleWearer = [9060060, 9060070, 9060085, 9060086].map(base => ({ base,
      first: addEquipItem(p, base).id, second: addEquipItem(p, base).id }));
    ids.otherNormal = getBag(p).next_id++; ids.otherRed = getBag(p).next_id++;
    heroes[1].jinnang_list = [{ id: ids.otherNormal, base_id: 9030020, pos: 3, exattr: [] }, { id: ids.otherRed, base_id: 9070020, pos: 11, exattr: [] }];
    p.set('hero', { heroes, next_id: 6, max_num: 100, buy_count: 0 }); p.set('formation', { pos: { '1': 1 } });
    addItem(p, 1000151, 10000); addByLabel(p, 'strategy', 10000); p.flush(true);
  } finally { db.close(); }
  const persisted = () => {
    const db = new Db(dbFile); try {
      const repo = new Repo(db), p = new Player(repo, repo.getRole(report.rid));
      return { strategy: getByLabel(p, 'strategy'), stones: countItem(p, 1000151), bag: getBag(p).items,
        heroes: repo.loadModule(report.rid, 'hero', {}).heroes.map(h => ({ id: h.id, silks: h.jinnang_list })), silk: repo.loadModule(report.rid, 'jinnang', {}) };
    } finally { db.close(); }
  };
  const browser = await chromium.launch({ channel: 'msedge', headless: true });
  const page = await browser.newPage({ viewport: { width: 900, height: 1000 } }), packets = [];
  const schemas = JSON.parse(await fs.readFile(path.join(__dirname, '../data/protocol/recv.json')));
  page.on('pageerror', e => report.errors.push(e.stack || e.message));
  page.on('requestfailed', r => report.failedRequests.push({ url: r.url(), error: r.failure()?.errorText }));
  page.on('response', r => { if (r.status() >= 400) report.failedRequests.push({ url: r.url(), status: r.status() }); });
  page.on('websocket', ws => { report.sockets.push(ws.url()); ws.on('framereceived', f => {
    if (typeof f.payload === 'string') return;
    const b = Buffer.from(f.payload), cmd = b.readUInt16LE(4);
    if (schemas[cmd]) packets.push({ cmd, data: decode(schemas[cmd], new ByteReader(b.subarray(6))) });
  }); });
  const waitPacket = async (start, cmd) => {
    for (let n = 0; n < 200; n++) { const p = packets.slice(start).find(p => p.cmd === cmd); if (p) return p.data; await page.waitForTimeout(50); }
    throw Error('Missing native response ' + cmd);
  };
  const native = async (cmd, fn, value) => { const start = packets.length; await page.evaluate(fn, value); return waitPacket(start, cmd); };
  const ask = (cmd, data = {}) => native(cmd, ({ cmd, data }) => NetMgr.gInst().sendMsg(cmd, data), { cmd, data });
  const shot = async name => {
    await page.evaluate(() => { const a = ViewMgr.gInst().getViewByName(ViewConst.aletNormalUi); if (a?.visible && /挂机收益/.test(a.contentLab?.text || a.descLab?.text || '')) a.onHide(); });
    await page.waitForTimeout(3800); await page.screenshot({ path: path.join(output, name + '.png') });
  };
  const login = async () => {
    if (page.url() !== 'about:blank') await page.waitForLoadState('networkidle', { timeout: 25000 });
    await page.goto(runtime.origin + '/index.html'); await page.waitForFunction(() => globalThis.LoginCtrl?.gLoginCtrl?.m_sltPoy);
    await page.evaluate(account => LoginCtrl.gInst().startLogin(account), report.account);
    await page.waitForFunction(() => !!LoginCtrl.gInst().m_curSelectServerData); await page.evaluate(() => LoginCtrl.gInst().connectServer());
    await page.waitForFunction(() => !!HeroCtrl.gInst().getHeroDataByHeroId(2) && HangupCtrl.gInst().m_curStageId > 0);
    await page.evaluate(() => { ViewMgr.gInst().closeExceptPointView({ [ViewConst.mainUpUi]: true }); HeroCtrl.gInst().opHMainFun(HeroCtrl.gInst().getHeroDataByHeroId(1)); });
    await page.waitForFunction(() => HeroCtrl.gInst().curHDt?.id === 1);
  };
  const equip = async (pos, id, other = false, otherHero = 2) => {
    await page.evaluate(pos => HeroCtrl.gInst().openHeroChoiceSilkUi(HeroCtrl.gInst().curHDt, pos), pos);
    await page.waitForFunction(() => ViewMgr.gInst().getViewByName(ViewConst.heroChoiceSilkUi)?.lsction);
    if (other) await page.evaluate(() => ViewMgr.gInst().getViewByName(ViewConst.heroChoiceSilkUi).cp0.getChildByName('itemGroup2').dispatchEventWith(egret.TouchEvent.TOUCH_TAP, true));
    const target = { id, other, otherHero };
    await page.waitForFunction(({ id, other, otherHero }) => {
      const l = ViewMgr.gInst().getViewByName(ViewConst.heroChoiceSilkUi)?.cp5;
      return l && Array.from({ length: l.numChildren }, (_, i) => l.getChildAt(i)).some(r => other ? r.item_data?.hero_id === otherHero && r.item_data?.silk_base_id === id : r.item_data?.silk_id === id);
    }, target);
    if (other) await shot('01-other-hero-replacement');
    assert.equal((await native(other ? 20032 : 20030, ({ id, other, otherHero }) => {
      const l = ViewMgr.gInst().getViewByName(ViewConst.heroChoiceSilkUi).cp5;
      const r = Array.from({ length: l.numChildren }, (_, i) => l.getChildAt(i)).find(r => other ? r.item_data?.hero_id === otherHero && r.item_data?.silk_base_id === id : r.item_data?.silk_id === id);
      r.btn.dispatchEventWith(egret.TouchEvent.TOUCH_TAP, true);
    }, target)).res, 1);
    await page.waitForFunction(pos => HeroCtrl.gInst().curHDt?.jinnang_list?.some(e => e.pos === pos), pos);
    await page.waitForFunction(() => !ViewMgr.gInst().getViewByName(ViewConst.heroChoiceSilkUi)?.visible);
  };
  const openRecast = async (id, source) => {
    const start = packets.length;
    await page.evaluate(({ id, source }) => {
      const h = HeroCtrl.gInst().curHDt, item = source === 1 ? BackpackCtrl.gInst().GetItemById(id) : h.jinnang_list.find(e => e.id === id);
      TipsCtrl.gInst().sSpSilkTsDt(item, source, source === 1 ? 0 : h.id, item.pos || 0);
    }, { id, source });
    await page.waitForFunction(() => ViewMgr.gInst().getViewByName(ViewConst.spSilkTs)?.cp8?.visible);
    await page.evaluate(() => ViewMgr.gInst().getViewByName(ViewConst.spSilkTs).cp8.dispatchEventWith(egret.TouchEvent.TOUCH_TAP, true));
    const cost = await waitPacket(start, 20038); assert.equal(cost.max_count, source === 1 ? 10 : 20);
    await page.waitForFunction(id => ViewMgr.gInst().getViewByName(ViewConst.hSpSilkCzUi)?.id === id, id);
  };
  const recast = async (id, source, fee, count) => {
    const before = persisted(), start = packets.length;
    assert.equal((await native(20034, () => ViewMgr.gInst().getViewByName(ViewConst.hSpSilkCzUi).cp25.dispatchEventWith(egret.TouchEvent.TOUCH_TAP, true))).res, 1);
    await page.waitForFunction(() => ViewMgr.gInst().getViewByName(ViewConst.hSpSilkCzUi).listC2.source.length > 0);
    const state = persisted(); assert.equal(state.strategy, before.strategy - fee); assert.equal(state.stones, before.stones - fee);
    assert.equal(packets.slice(start).find(p => p.cmd === 20034).data.type, source);
    assert.equal(packets.slice(start).find(p => p.cmd === 20038).data.count, count);
    const entry = source === 1 ? state.bag.find(e => e.id === id) : state.heroes[0].silks.find(e => e.id === id);
    const candidate = entry.exattr.filter(e => e.type >= 30 && e.type <= 33);
    assert.equal((await native(20035, () => ViewMgr.gInst().getViewByName(ViewConst.hSpSilkCzUi).cp12.dispatchEventWith(egret.TouchEvent.TOUCH_TAP, true))).res, 1);
    await page.waitForFunction(() => !ViewMgr.gInst().getViewByName(ViewConst.hSpSilkCzUi).listC2.source.length);
    const saved = persisted(), e = source === 1 ? saved.bag.find(e => e.id === id) : saved.heroes[0].silks.find(e => e.id === id);
    for (const c of candidate) assert.equal(e.exattr.find(v => v.type === c.type + 4)?.value || 0, c.value);
    return candidate;
  };
  try {
    await login();
    await equip(1, ids.normal); await equip(2, 9030020, true); await equip(11, ids.gold); await equip(12, 9070020, true);
    assert.equal(persisted().heroes[0].silks.length, 4); assert.equal(persisted().heroes[1].silks.length, 0);
    report.checks.push('Native wear and other-hero replacement buttons work across ordinary and special slots; exact instance IDs persist');
    await openRecast(ids.redBag, 1);
    assert.equal((await native(20036, () => ViewMgr.gInst().getViewByName(ViewConst.hSpSilkCzUi).cp13.dispatchEventWith(egret.TouchEvent.TOUCH_TAP, true))).skill_list.length, 0);
    await page.waitForFunction(() => ViewMgr.gInst().getViewByName(ViewConst.hSkillXyUi)?.cp3?.numChildren > 0);
    const wish = await page.evaluate(() => {
      const l = ViewMgr.gInst().getViewByName(ViewConst.hSkillXyUi).cp3, r = Array.from({ length: l.numChildren }, (_, i) => l.getChildAt(i)).find(r => r.data?.id);
      const id = r.data.id; r.dispatchEventWith(egret.TouchEvent.TOUCH_TAP, true); return id;
    });
    assert.equal((await native(20037, () => ViewMgr.gInst().getViewByName(ViewConst.hSkillXyUi).cp5.dispatchEventWith(egret.TouchEvent.TOUCH_TAP, true))).res, 1);
    assert.deepEqual(persisted().silk.skills, [wish]); report.wish = wish;
    for (let i = 1; i <= 10; i++) { await recast(ids.redBag, 1, 300, i); if (i === 10) await shot('02-red-lucky-ready'); }
    const candidate = await recast(ids.redBag, 1, 300, 0); assert.ok(candidate.some(e => [30, 31].includes(e.type) && e.value === wish));
    await shot('03-red-lucky-saved');
    await page.evaluate(() => ViewMgr.gInst().getViewByName(ViewConst.hSpSilkCzUi).cp11.dispatchEventWith(egret.TouchEvent.TOUCH_TAP, true));
    await openRecast(ids.gold, 2); await recast(ids.gold, 2, 1000, 1); await shot('04-gold-equipped-saved');
    let state = persisted(); assert.equal(state.strategy, 5700); assert.equal(state.stones, 5700);
    report.checks.push('Native bag-red and worn-gold recast/save charge 300/1000 each, update the open panel immediately and save lucky wishes with independent10/20 progress');
    assert.equal((await ask(20035, { hero_id: 1, item_id: ids.gold, type: 2 })).res, 0); assert.deepEqual(persisted(), state);
    assert.equal((await ask(20034, { hero_id: 1, item_id: ids.normal, type: 2 })).res, 0); assert.deepEqual(persisted(), state);
    assert.equal(await page.evaluate(() => HeroCtrl.gInst().getIsSyByHeroBaseIdAnySilkBaseId(HeroCtrl.gInst().curHDt, 9060060)), false);
    assert.equal((await ask(20030, { hero_id: 1, pos: 4, item_id: ids.singleWearer[0].first })).res, 0);
    assert.deepEqual(persisted(), state);
    const selectHero = async id => {
      await page.evaluate(id => { ViewMgr.gInst().closeExceptPointView({ [ViewConst.mainUpUi]: true });
        HeroCtrl.gInst().opHMainFun(HeroCtrl.gInst().getHeroDataByHeroId(id)); }, id);
      await page.waitForFunction(id => HeroCtrl.gInst().curHDt?.id === id, id);
    };
    for (const [index, item] of ids.singleWearer.entries()) {
      const [firstHero, secondHero] = item.base === 9060086 ? [4, 5] : [2, 3], pos = index + 4;
      await selectHero(firstHero); await equip(pos, item.first);
      assert.equal(await page.evaluate(({ id, base }) => HeroCtrl.gInst().getIsSyByHeroBaseIdAnySilkBaseId(
        HeroCtrl.gInst().getHeroDataByHeroId(id), base), { id: secondHero, base: item.base }), false);
      const before = persisted();
      assert.equal((await ask(20030, { hero_id: secondHero, pos, item_id: item.second })).res, 0);
      assert.deepEqual(persisted(), before);
      await selectHero(secondHero); await equip(pos, item.base, true, firstHero);
      assert.equal(persisted().heroes[secondHero - 1].silks.find(e => e.pos === pos)?.id, item.first);
      assert.equal((await ask(20031, { hero_id: secondHero, pos })).res, 1);
      await selectHero(firstHero); await equip(pos, item.second);
      const saved = persisted();
      assert.equal(saved.heroes.flatMap(h => h.silks).filter(e => e.base_id === item.base).length, 1);
    }
    await shot('05-single-wearer-transferred-and-equipped');
    state = persisted();
    report.checks.push('Hero allowlists and all four single-wearer silks agree with native eligibility, reject invalid wear without mutation, transfer via real replacement buttons and re-equip after removal');
    await login(); await ask(17000, { storagetype: 2 }); assert.deepEqual(persisted(), state);
    assert.deepEqual(await page.evaluate(() => Object.values(HeroCtrl.gInst().heroScmdDt).map(h => ({
      id: h.id, silks: h.jinnang_list.map(e => ({ id: e.id, base_id: e.base_id, pos: e.pos })).sort((a, b) => a.pos - b.pos),
    })).sort((a, b) => a.id - b.id)), state.heroes.map(h => ({ id: h.id,
      silks: h.silks.map(e => ({ id: e.id, base_id: e.base_id, pos: e.pos })).sort((a, b) => a.pos - b.pos),
    })).sort((a, b) => a.id - b.id));
    assert.ok(report.sockets.length >= 2 && report.sockets.every(url => {
      const socket = new URL(url); return socket.hostname === new URL(runtime.origin).hostname && socket.port === String(process.env.WS_PORT || 19001);
    }), 'Every native login must use this isolated WebSocket server');
    assert.deepEqual((await ask(20036)).skill_list, [{ skill_id: wish }]);
    assert.deepEqual(await ask(20038, { type: 3 }), { type: 3, count: 0, max_count: 10, if_free: 0 });
    assert.deepEqual(await ask(20038, { type: 4 }), { type: 4, count: 1, max_count: 20, if_free: 0 });
    report.checks.push('Normal silk and repeated save are rejected without changes; cold login agrees on slots, wallet, candidates, saved skills and lucky progress');
    report.final = state; assert.deepEqual(report.errors, []); assert.deepEqual(report.failedRequests, []); report.passed = true;
  } catch (error) { report.failure = error.stack || String(error); await page.screenshot({ path: path.join(output, 'failure.png') }); throw error; }
  finally { await browser.close(); await fs.writeFile(path.join(output, 'report.json'), JSON.stringify(report, null, 2)); console.log(JSON.stringify({ output, ...report }, null, 2)); }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
