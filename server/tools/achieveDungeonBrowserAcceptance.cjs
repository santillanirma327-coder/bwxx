// Disposable saved progress is explicit; actual sweep, trial wave and Jiuzhou battle use native controls.
const assert = require('node:assert/strict'), fs = require('node:fs/promises'), path = require('node:path');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright-core');

async function main() {
  const { Db } = await import('../src/db/db.ts'), { Repo } = await import('../src/db/repo.ts');
  const { Player } = await import('../src/game/player.ts'), { createHero } = await import('../src/game/modules/hero.ts');
  const { getDungeonSave } = await import('../src/game/services/dungeonState.ts');
  const { getByLabel } = await import('../src/game/services/wallet.ts');
  const { getBag } = await import('../src/game/services/item.ts');
  const { decode, ByteReader } = await import('../src/net/codec.ts');
  const stamp = Date.now(), root = path.resolve(__dirname, '../data/runtime-verification'), dbFile = path.join(root, 'game.db');
  const output = path.join(root, 'achieve-dungeon-browser-' + stamp); await fs.mkdir(output, { recursive: true });
  const report = { isolatedFixture: true, checks: [], errors: [], failedRequests: [], fixture: '19 daily successes, Jingzhou best 99 and four countries floor 10; no Jiuzhou completion' };
  const json = v => JSON.stringify(v, (_, v) => typeof v === 'bigint' ? String(v) : v, 2);
  const withRepo = fn => { const db = new Db(dbFile); try { return fn(new Repo(db)); } finally { db.close(); } };
  const role = withRepo(repo => {
    const account = 'achieve_dungeon_' + stamp, a = repo.findOrCreateAccount({ account, zoneId: 1 });
    const p = new Player(repo, repo.createRole({ accountId: a.id, zoneId: 1, name: '历练' + String(stamp).slice(-6), lev: 200, career: 0, sex: 1, realm: 0, gold: 10000 }));
    const heroes = [105010, 105020, 105030, 105040, 105050, 205010].map((id, i) => createHero(id, i + 1, 600, 12));
    const positions = Object.fromEntries(heroes.map((h, i) => [i + 1, h.id]));
    p.set('hero', { heroes, next_id: 7, max_num: 100, buy_count: 0 });
    p.set('formation', { pos: positions, bySign: { '1': positions, '7': positions } });
    const d = getDungeonSave(p);
    d.his['1020001'] = { dungeon_id: 1020001, count: 19, first_time: 1, is_pass_award: 1 };
    for (const id of [1080010, 1090010, 1100010, 1110010]) d.his[id] = { dungeon_id: id, count: 1, first_time: 1, is_pass_award: 1 };
    d.trial = { best: 99, start: 100, next: 100, status: 2, passed: [] };
    p.markDirty('dungeon'); assert.equal(p.flush(true), true); return { account, rid: p.rid };
  }); report.role = role;
  const state = () => withRepo(repo => {
    const p = new Player(repo, repo.getRole(role.rid));
    return { dungeon: repo.loadModule(p.rid, 'dungeon', {}), achieve: repo.loadModule(p.rid, 'achieve', {}),
      coin: getByLabel(p, 'coin'), gold: getByLabel(p, 'gold'), soul: getByLabel(p, 'ware_soul'), destiny: getByLabel(p, 'seal_destiny_exp'),
      maps: getBag(p).items.filter(i => i.base_id === 1000230).reduce((n, i) => n + i.num, 0) };
  });
  const schemas = JSON.parse(await fs.readFile(path.join(__dirname, '../data/protocol/recv.json'))), packets = [];
  const browser = await chromium.launch({ channel: 'msedge', headless: true, args: ['--disable-background-timer-throttling', '--disable-renderer-backgrounding'] });
  const page = await browser.newPage({ viewport: { width: 900, height: 1000 } });
  page.on('pageerror', e => report.errors.push(e.stack || e.message));
  page.on('requestfailed', r => report.failedRequests.push({ url: r.url(), error: r.failure()?.errorText }));
  page.on('response', r => { if (r.status() >= 400) report.failedRequests.push({ url: r.url(), status: r.status() }); });
  page.on('websocket', ws => ws.on('framereceived', f => {
    if (typeof f.payload === 'string') return; const b = Buffer.from(f.payload), cmd = b.readUInt16LE(4);
    if (schemas[cmd]) packets.push({ cmd, data: decode(schemas[cmd], new ByteReader(b.subarray(6))) });
  }));
  const wait = async (start, cmd) => {
    const end = Date.now() + 25000;
    while (Date.now() < end) { const p = packets.slice(start).find(p => p.cmd === cmd); if (p) return p.data; await page.waitForTimeout(50); }
    throw Error('Missing packet ' + cmd);
  };
  const native = async (cmd, fn, args) => { const start = packets.length; await page.evaluate(fn, args); return wait(start, cmd); };
  const ask = (cmd, data = {}) => native(cmd, ({ cmd, data }) => NetMgr.gInst().sendMsg(cmd, data), { cmd, data });
  const clean = () => page.evaluate(() => ViewMgr.gInst().closeExceptPointView({ [ViewConst.mainUpUi]: true }));
  const login = async () => {
    await page.goto('http://127.0.0.1:19000/index.html'); await page.waitForFunction(() => globalThis.LoginCtrl?.gLoginCtrl?.m_sltPoy);
    await page.evaluate(a => LoginCtrl.gInst().startLogin(a), role.account); await page.waitForFunction(() => !!LoginCtrl.gInst().m_curSelectServerData);
    await page.evaluate(() => LoginCtrl.gInst().connectServer()); await page.waitForFunction(() => !!RoleCtrl.gInst().getRoleInfo() && HangupCtrl.gInst().m_curStageId > 0);
    await page.waitForTimeout(500); await clean();
  };
  const entry = (list, id) => list.achieve_list.find(r => r.id === id);
  const open = async () => {
    await clean(); await page.evaluate(() => AcvCtrl.gInst().openAcvAct(1));
    await page.waitForFunction(() => ViewMgr.gInst().getViewByName(ViewConst.achieveActUi)?.m_pageGroup?.some(p => p instanceof AcvPage && p.itemCltn?.source?.length));
  };
  const claim = async (id, file) => {
    await open();
    await native(12501, () => AcvCtrl.gInst().send12501());
    await page.waitForTimeout(1000);
    await page.waitForFunction(() => {
      const p = ViewMgr.gInst().getViewByName(ViewConst.achieveActUi).m_pageGroup.find(p => p instanceof AcvPage);
      return p.itemList.numChildren > 0 && p.itemList.getChildAt(0).height > 0;
    });
    const row = await page.evaluate(id => {
      const p = ViewMgr.gInst().getViewByName(ViewConst.achieveActUi).m_pageGroup.find(p => p instanceof AcvPage);
      const index = p.itemCltn.source.findIndex(r => r.achieveId === id); if (index < 0) throw Error('Missing native achievement ' + id);
      const first = p.itemList.getChildAt(0), data = p.itemCltn.source[index];
      const second = p.itemList.getChildAt(1), stride = second.y - first.y;
      if (!(stride > 0)) throw Error('Native achievement row stride not laid out');
      p.scroller.stopAnimation(); p.validateNow(); p.itemList.validateNow();
      p.scroller.viewport.scrollV = index * stride;
      return { id: data.achieveId, progress: data.curValue, target: data.maxValue, state: data.state };
    }, id); assert.ok(row.progress >= row.target, json(row));
    await page.waitForTimeout(500);
    await page.waitForFunction(id => {
      const p = ViewMgr.gInst().getViewByName(ViewConst.achieveActUi).m_pageGroup.find(p => p instanceof AcvPage);
      const index = p.itemCltn.source.findIndex(r => r.achieveId === id);
      const stride = p.itemList.getChildAt(1).y - p.itemList.getChildAt(0).y;
      p.scroller.stopAnimation(); p.validateNow(); p.itemList.validateNow();
      p.scroller.viewport.scrollV = index * stride;
      const r = Array.from({ length: p.itemList.numChildren }, (_, i) => p.itemList.getChildAt(i)).find(r => r.data?.achieveId === id);
      if (!r) return false;
      const point = r.cp3.localToGlobal(0, 0), top = p.scroller.localToGlobal(0, 0), bottom = p.scroller.localToGlobal(0, p.scroller.height);
      return r.visible && r.cp3.visible && point.y >= top.y && point.y + 30 <= bottom.y;
    }, id);
    await page.screenshot({ path: path.join(output, file) });
    const response = await native(12503, id => {
      const p = ViewMgr.gInst().getViewByName(ViewConst.achieveActUi).m_pageGroup.find(p => p instanceof AcvPage);
      const r = Array.from({ length: p.itemList.numChildren }, (_, i) => p.itemList.getChildAt(i)).find(r => r.data?.achieveId === id);
      if (!r.cp3.visible) throw Error('Native claim button hidden for ' + id); r.cp3.dispatchEventWith(egret.TouchEvent.TOUCH_TAP, true);
    }, id); assert.equal(response.res, 1, response.msg); await page.waitForTimeout(150); return row;
  };
  const playback = async (type, expected) => {
    const end = Date.now() + 360000; let last = '', progressAt = Date.now(), loggedAt = 0;
    while (await page.evaluate(({ type, expected }) => __achievementFinishes.filter(f => f.type === type).length < expected || EntityMgr.gInst().getIsFighting(), { type, expected })) {
      const progress = await page.evaluate(() => { const m = EntityMgr.gInst(); return [ETCtrl.gInst().fightId, m.m_curRoundIndex, m.m_curFrameParentIndex, m.m_curFrameChildIndex]; });
      const key = json(progress); if (key !== last) { last = key; progressAt = Date.now(); }
      assert.ok(Date.now() < end && Date.now() - progressAt < 60000, 'Native playback stalled ' + last);
      if (Date.now() - loggedAt > 15000) { loggedAt = Date.now(); console.log(json({ type, progress })); }
      await page.waitForTimeout(250);
    }
  };
  try {
    await login(); const before = await ask(12501);
    assert.equal(entry(before, 1601).progress, 19); assert.equal(entry(before, 3401).progress, 99);
    assert.equal(entry(before, 3701).status, 0); assert.equal(entry(before, 5301).progress, 4); assert.equal(entry(before, 5302).status, 0);
    await open();
    await page.waitForFunction(() => ViewMgr.gInst().getViewByName(ViewConst.achieveActUi).m_pageGroup.find(p => p instanceof AcvPage).itemCltn.source.some(r => r.achieveId === 1601 && r.curValue === 19));
    await ask(11004, { type: 2 }); const start = packets.length, dailyBefore = state();
    assert.equal((await native(11005, () => DailyDungeonCtrl.gInst().send11005(1020001))).res, 1);
    assert.equal(entry(await wait(start, 12501), 1601).status, 1);
    await page.waitForFunction(() => ViewMgr.gInst().getViewByName(ViewConst.achieveActUi).m_pageGroup.find(p => p instanceof AcvPage).itemCltn.source.some(r => r.achieveId === 1601 && r.curValue === 20 && r.state === AcvConst.EState.finish));
    assert.equal(state().dungeon.his['1020001'].count, 20); assert.equal(state().coin - dailyBefore.coin, 100000);
    report.dailyRow = await claim(1601, '01-daily-twenty.png'); assert.equal(state().coin - dailyBefore.coin, 200000);
    const countryBefore = state(); report.countryRow = await claim(5301, '02-four-countries.png'); assert.equal(state().destiny - countryBefore.destiny, 200);
    report.checks.push('Native daily sweep 19 to 20 automatically updates achievement; real claim buttons give exact 100000 coin and 200 destiny EXP');
    await clean(); await ask(14010, { type: 7, sign: 0, list: [1, 2, 3, 4, 5, 6].map(id => ({ pos: id, id })) });
    await page.evaluate(() => {
      globalThis.__achievementFinishes = []; const m = EntityMgr.gInst(), finish = m.finishRoundFight;
      m.finishRoundFight = function(...args) { if (this.getIsFighting()) __achievementFinishes.push({ type: FightCtrl.gInst().getFightType(), stage: ETCtrl.gInst().fightId }); return finish.apply(this, args); };
      GlobalCtrl.gInst().curSpeedIndex = GlobalCtrl.gInst().maxSpeedIndex; ETCtrl.gInst().opEBuffUi(null);
    });
    await page.waitForFunction(() => ViewMgr.gInst().getViewByName(ViewConst.eTBfUi)?.cp2?.numChildren > 0);
    const trialStart = packets.length;
    const wave = await native(11031, () => ViewMgr.gInst().getViewByName(ViewConst.eTBfUi).cp2.getChildAt(0).cp2.dispatchEventWith(egret.TouchEvent.TOUCH_TAP, true));
    assert.equal(wave.res, 1); assert.ok(wave.ids.some(r => r.id === 100));
    assert.equal(entry(await wait(trialStart, 12501), 3401).status, 1); await playback(5, wave.ids.length);
    assert.ok(state().dungeon.trial.best >= 100); const trialBefore = state(); report.trialRow = await claim(3401, '03-jingzhou-hundred.png');
    assert.equal(state().gold - trialBefore.gold, 200); assert.equal(state().coin - trialBefore.coin, 50000);
    report.checks.push('Actual native wave starting 100 completes playback and pushes the independent Jingzhou achievement; exact 200 gold and 50000 coin claim');
    await clean(); await page.evaluate(() => DailyDungeonCtrl.gInst().openFaSelUi(1));
    await page.waitForFunction(() => ViewMgr.gInst().getViewByName(ViewConst.faSelectUi)?.cp11?.getChildAt(0)?.itemData?.id === 1071001);
    await page.evaluate(() => ViewMgr.gInst().getViewByName(ViewConst.faSelectUi).cp11.getChildAt(0).cp7.dispatchEventWith(egret.TouchEvent.TOUCH_TAP, true));
    await page.waitForFunction(() => ViewMgr.gInst().getViewByName(ViewConst.embattleUi)?.cp10);
    const jiuzhouStart = packets.length;
    assert.equal((await native(14010, () => ViewMgr.gInst().getViewByName(ViewConst.embattleUi).cp10.dispatchEventWith(egret.TouchEvent.TOUCH_TAP, true))).res, 1);
    assert.equal((await wait(jiuzhouStart, 11001)).res, 1); assert.equal((await wait(jiuzhouStart, 14002)).result, 1);
    assert.equal(entry(await wait(jiuzhouStart, 12501), 3701).status, 1); await playback(13, 1);
    const jzBefore = state(); report.jiuzhouRow = await claim(3701, '04-jiuzhou-simple.png');
    assert.equal(state().soul - jzBefore.soul, 100); assert.equal(state().maps - jzBefore.maps, 2);
    report.checks.push('Actual Jiuzhou victory and native full playback unlock simple difficulty; real claim gives exact 100 soul and two 1000230 items');
    for (const id of [1601, 3401, 3701, 5301]) assert.equal((await native(12503, id => AcvCtrl.gInst().send12503(id), id)).res, 0);
    const durable = state(); await login(); const final = await ask(12501);
    for (const id of [1601, 3401, 3701, 5301]) assert.equal(entry(final, id).status, 2);
    assert.equal(entry(final, 3702).status, 0); assert.equal(entry(final, 5302).status, 0); assert.deepEqual(state(), durable);
    report.checks.push('Duplicate claims rejected; all four claims, exact balances and histories persist after cold login without unlocking next thresholds');
    assert.deepEqual(report.errors, []); assert.deepEqual(report.failedRequests, []); report.passed = true;
  } catch (error) { report.passed = false; report.failure = error.stack || String(error); report.tail = packets.slice(-15).map(p => ({ cmd: p.cmd, res: p.data.res, msg: p.data.msg })); process.exitCode = 1; await page.screenshot({ path: path.join(output, 'failure.png') }).catch(() => {});
  } finally { await fs.writeFile(path.join(output, 'report.json'), json(report)); await fs.writeFile(path.join(output, 'packets.json'), json(packets)); await browser.close(); console.log(json({ output, ...report })); }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
