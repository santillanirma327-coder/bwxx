const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { chromium, settings } = require('./browserRuntime.cjs');

async function main() {
  const runtime = settings();
  const { Db } = await import('../src/db/db.ts'), { Repo } = await import('../src/db/repo.ts');
  const { Player } = await import('../src/game/player.ts'), { createHero, getHeroes } = await import('../src/game/modules/hero.ts');
  const { addEquipItem, getBag } = await import('../src/game/services/item.ts');
  const { GameData } = await import('../src/data/configLoader.ts');
  const { heroAttrs, heroFightCapacity } = await import('../src/game/services/fighting.ts');
  const { ourUnits } = await import('../src/game/services/battle.ts');
  const { WORLD_DEPS } = await import('./testEnv.ts');
  const { decode, ByteReader } = await import('../src/net/codec.ts');
  const data = new GameData(path.resolve(__dirname, '../data/config'));
  const stamp = Date.now(), output = path.join(runtime.outputRoot, 'jinnang-stats-browser-' + stamp);
  await fs.mkdir(output, { recursive: true });
  const report = { account: 'silk_stats_' + stamp, checks: [], errors: [], failedRequests: [], sockets: [] };
  const itemIds = [];
  const db = new Db(runtime.dbFile);
  try {
    const repo = new Repo(db), account = repo.findOrCreateAccount({ account: report.account, zoneId: 1 });
    const player = new Player(repo, repo.createRole({ accountId: account.id, zoneId: 1, name: '属性' + String(stamp).slice(-5), lev: 190, career: 0, sex: 1, realm: 0, gold: 0 }));
    report.rid = player.rid;
    player.set('hero', { heroes: [createHero(105010, 1, 101, 6)], next_id: 2, max_num: 100, buy_count: 0 });
    player.set('formation', { pos: { '1': 1 } });
    for (const base of [9030010,9030020,9030030,9030040,9030050,9030060,9030070,9030080,9040080,9060050]) itemIds.push(addEquipItem(player, base).id);
    player.flush(true);
  } finally { db.close(); }
  const persisted = () => {
    const db = new Db(runtime.dbFile);
    try {
      const repo = new Repo(db), player = new Player(repo, repo.getRole(report.rid));
      const hero = getHeroes(player).heroes[0], base = data.record('hero_data', 'heroBase', hero.base_id);
      const attrs = Object.fromEntries(heroAttrs(data, hero, base));
      const unit = ourUnits({ world: { deps: WORLD_DEPS(data) } }, player)[0];
      return { attrs, fc: heroFightCapacity(data, hero, base), equipment: hero.jinnang_list, bag: getBag(player),
        combat: { hp: unit.hp_max, atk: unit.atk, def: unit.def, spellDef: unit.spellDef,
          crit: unit.critRateBonus, antiCrit: unit.antiCritBonus, anger: unit.anger } };
    } finally { db.close(); }
  };
  const browser = await chromium.launch({ headless: true }), page = await browser.newPage({ viewport: { width: 900, height: 1000 } });
  const packets = [], schemas = JSON.parse(await fs.readFile(path.resolve(__dirname, '../data/protocol/recv.json')));
  page.on('pageerror', error => report.errors.push(error.stack || error.message));
  page.on('requestfailed', req => report.failedRequests.push({ url: req.url(), error: req.failure()?.errorText }));
  page.on('response', res => { if (res.status() >= 400) report.failedRequests.push({ url: res.url(), status: res.status() }); });
  page.on('websocket', ws => {
    report.sockets.push(ws.url());
    ws.on('framereceived', frame => {
      if (typeof frame.payload === 'string') return;
      const bytes = Buffer.from(frame.payload), cmd = bytes.readUInt16LE(4);
      if (schemas[cmd]) packets.push({ cmd, data: decode(schemas[cmd], new ByteReader(bytes.subarray(6))) });
    });
  });
  const request = async (cmd, fn, arg) => {
    const start = packets.length;
    await page.evaluate(fn, arg);
    for (let n = 0; n < 200; n++) {
      const packet = packets.slice(start).find(p => p.cmd === cmd);
      if (packet) return packet.data;
      await page.waitForTimeout(50);
    }
    throw Error('Missing native packet ' + cmd);
  };
  const login = async () => {
    await page.goto(runtime.origin + '/index.html');
    await page.waitForFunction(() => globalThis.LoginCtrl?.gLoginCtrl?.m_sltPoy);
    await page.evaluate(account => LoginCtrl.gInst().startLogin(account), report.account);
    await page.waitForFunction(() => !!LoginCtrl.gInst().m_curSelectServerData);
    await page.evaluate(() => LoginCtrl.gInst().connectServer());
    await page.waitForFunction(() => HeroCtrl.gInst().getHeroDataByHeroId(1)?.lev === 101 && HangupCtrl.gInst().m_curStageId > 0);
    await page.evaluate(() => { ViewMgr.gInst().closeExceptPointView({ [ViewConst.mainUpUi]: true });
      HeroCtrl.gInst().opHMainFun(HeroCtrl.gInst().getHeroDataByHeroId(1)); });
    await page.waitForFunction(() => HeroCtrl.gInst().curHDt?.id === 1);
  };
  const verify = async label => {
    const state = persisted();
    const native = await page.evaluate(() => {
      const h = HeroCtrl.gInst().getHeroDataByHeroId(1);
      return { attrs: Object.fromEntries(h.attr_list.map(a => [a.key, Number(a.value?.dataNum ?? a.value)])), fc: h.fc,
        equipment: h.jinnang_list.map(e => ({ id: e.id, base_id: e.base_id, pos: e.pos })).sort((a,b) => a.pos - b.pos) };
    });
    for (const key of [11,13,29,30,18,77,78,22,23,83]) assert.equal(native.attrs[key] ?? 0, state.attrs[key] ?? 0, label + ' attribute ' + key);
    assert.equal(native.fc, state.fc, label + ' fight capacity');
    assert.deepEqual(native.equipment, state.equipment.map(e => ({ id: e.id, base_id: e.base_id, pos: e.pos })).sort((a,b) => a.pos - b.pos));
    assert.equal(state.combat.hp, state.attrs[11]); assert.equal(state.combat.atk, state.attrs[13]);
    assert.equal(state.combat.def, state.attrs[29]); assert.equal(state.combat.spellDef, state.attrs[30]);
    assert.equal(state.combat.anger, 2 + (state.attrs[83] ?? 0));
    report.checks.push(label);
    return state;
  };
  try {
    await login();
    const baseline = await verify('Bare hero panel agrees with persisted combat attributes');
    // Native ordinary items are sorted by descending base id. Consume the top
    // row each time so real virtual-list rendering remains enabled.
    for (const [index, id] of [...itemIds].reverse().entries()) {
      const pos = index + 1;
      await page.evaluate(pos => HeroCtrl.gInst().openHeroChoiceSilkUi(HeroCtrl.gInst().curHDt, pos), pos);
      await page.waitForFunction(id => {
        const list = ViewMgr.gInst().getViewByName(ViewConst.heroChoiceSilkUi)?.cp5;
        return list && Array.from({ length: list.numChildren }, (_, i) => list.getChildAt(i)).some(r => r.item_data?.silk_id === id);
      }, id);
      if (pos === 9) { await page.waitForTimeout(1200); await page.screenshot({ path: path.join(output, '01-level-scaled-choice.png') }); }
      assert.equal((await request(20030, id => {
        const list = ViewMgr.gInst().getViewByName(ViewConst.heroChoiceSilkUi).cp5;
        Array.from({ length: list.numChildren }, (_, i) => list.getChildAt(i)).find(r => r.item_data?.silk_id === id).btn.dispatchEventWith(egret.TouchEvent.TOUCH_TAP, true);
      }, id)).res, 1);
      await page.waitForFunction(pos => HeroCtrl.gInst().curHDt.jinnang_list.some(e => e.pos === pos), pos);
      await page.waitForFunction(() => !ViewMgr.gInst().getViewByName(ViewConst.heroChoiceSilkUi)?.visible);
      await verify('Native wear slot ' + pos + ' immediately updates attributes and combat snapshot');
    }
    const equipped = await verify('All ten ordinary silks equipped');
    assert.equal((equipped.attrs[83] ?? 0) - (baseline.attrs[83] ?? 0), 3);
    assert.equal((equipped.attrs[18] ?? 0) - (baseline.attrs[18] ?? 0), 500);
    assert.equal((equipped.attrs[22] ?? 0) - (baseline.attrs[22] ?? 0), 500);
    assert.equal((equipped.attrs[23] ?? 0) - (baseline.attrs[23] ?? 0), 500);
    await login(); assert.deepEqual(await verify('Cold login keeps equipment and all attributes'), equipped);
    for (let pos = 10; pos >= 1; pos--) {
      assert.equal((await request(20031, pos => HeroCtrl.gInst().send20031(1, pos), pos)).res, 1);
      await page.waitForFunction(pos => !HeroCtrl.gInst().curHDt.jinnang_list.some(e => e.pos === pos), pos);
      await verify('Native takeoff slot ' + pos + ' removes its attribute contribution');
    }
    const removed = await verify('All ordinary attributes removed exactly');
    assert.deepEqual(removed.attrs, baseline.attrs); assert.equal(removed.fc, baseline.fc);
    assert.deepEqual(removed.combat, baseline.combat);
    await login(); await verify('Second cold login stays at bare attributes');
    assert.ok(report.sockets.length === 3 && report.sockets.every(url => new URL(url).port === String(process.env.WS_PORT || 19001)));
    assert.deepEqual(report.errors, []); assert.deepEqual(report.failedRequests, []);
    report.passed = true;
  } catch (error) {
    report.failure = error.stack || String(error);
    await page.screenshot({ path: path.join(output, 'failure.png') }).catch(() => {});
    throw error;
  } finally {
    await browser.close(); await fs.writeFile(path.join(output, 'report.json'), JSON.stringify(report, null, 2));
    console.log(JSON.stringify({ output, ...report }));
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
