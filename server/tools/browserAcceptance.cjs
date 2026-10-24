// Run against an isolated server. Uses only a fresh local account, never GM boosts.
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright-core');

async function main() {
  const origin = process.env.BROWSER_ORIGIN || 'http://127.0.0.1:19000';
  const wsOrigin = process.env.BROWSER_WS_ORIGIN || 'ws://127.0.0.1:19001';
  const account = process.env.BROWSER_ACCOUNT || `boot_${Date.now()}`;
  const output = path.resolve(__dirname, '../data/runtime-verification', account);
  const reenterOnly = process.argv.includes('--reenter-only');
  const quickBattle = process.argv.includes('--quick-battle');
  const heroLoop = process.argv.includes('--hero-loop');
  const artifactPrefix = reenterOnly ? 'restart-' : '';
  await fs.mkdir(output, { recursive: true });
  const browser = await chromium.launch({ channel: 'msedge', headless: true,
    args: ['--disable-background-timer-throttling', '--disable-renderer-backgrounding'] });
  const report = { account, origin, wsOrigin, errors: [], failedRequests: [], externalRequests: [], sockets: [], snapshots: [] };
  const context = await browser.newContext({ viewport: { width: 900, height: 1000 } });
  const page = await context.newPage();
  page.on('pageerror', error => report.errors.push(error.stack || error.message));
  page.on('request', req => {
    if (/^https?:/.test(req.url()) && new URL(req.url()).origin !== origin) report.externalRequests.push(req.url());
  });
  page.on('requestfailed', req => report.failedRequests.push({ url: req.url(), error: req.failure()?.errorText }));
  page.on('response', res => { if (res.status() >= 400) report.failedRequests.push({ url: res.url(), status: res.status() }); });
  page.on('websocket', ws => report.sockets.push(ws.url()));
  const state = () => page.evaluate(heroLoop => {
    const role = RoleCtrl.gInst().getRoleInfo();
    return { name: role?.name, level: role?.lev, gold: role?.gold, coin: role?.coin,
      exp: Number(role?.exp?.dataNum ?? role?.exp ?? 0),
      dailyActive: AcvCtrl.gInst().curActive,
      heroExp: role?.hero_exp, travel: role?.travel,
      stage: HangupCtrl.gInst().m_curStageId, connected: NetMgr.gInst().isSocketConnect(),
      fighting: EntityMgr.gInst().getIsFighting(), round: EntityMgr.gInst().m_curRoundIndex,
      ...(heroLoop ? { heroes: Object.values(HeroCtrl.gInst().getHeroData()).map(h => ({
        id: h.id, base_id: h.base_id, lev: h.lev, stage: h.stage, star: h.star,
        field_list: h.field_list,
      })).sort((a, b) => a.id - b.id) } : {}) };
  }, heroLoop);
  async function snapshot(name) {
    await page.screenshot({ path: path.join(output, artifactPrefix + name + '.png') });
    const value = await state();
    report.snapshots.push({ step: name, ...value });
    return value;
  }
  async function login() {
    await page.waitForFunction(() => globalThis.LoginCtrl?.gLoginCtrl?.m_sltPoy, null, { timeout: 30000 });
    await page.evaluate(account => LoginCtrl.gInst().startLogin(account), account);
    await page.waitForFunction(() => !!LoginCtrl.gInst().m_curSelectServerData, null, { timeout: 15000 });
    const selected = await page.evaluate(() => {
      const server = LoginCtrl.gInst().m_curSelectServerData;
      return { host: server.ip, port: server.port2 };
    });
    assert.equal(`ws://${selected.host}:${selected.port}`, wsOrigin);
    await page.evaluate(() => LoginCtrl.gInst().connectServer());
    await page.waitForFunction(() => !!RoleCtrl.gInst().getRoleInfo() && HangupCtrl.gInst().m_curStageId > 0, null, { timeout: 30000 });
    await page.waitForTimeout(1500);
  }
  try {
    await page.goto(origin + '/index.html');
    await login();
    const before = await snapshot('01-enter');
    assert.ok(before.connected);
    if (reenterOnly) {
      const previous = JSON.parse(await fs.readFile(path.join(output, 'settled-state.json'), 'utf8'));
      for (const key of ['name', 'level', 'exp', 'dailyActive', 'gold', 'coin', 'heroExp', 'travel', 'stage']) {
        if (key in previous) assert.equal(before[key], previous[key], `Restart changed ${key}`);
      }
      if (heroLoop) assert.deepEqual(before.heroes, previous.heroes, 'Restart changed recruited heroes or formation membership');
    }
    if (!reenterOnly) {
      assert.equal(before.stage, 1, 'Fresh-account acceptance must start at stage 1');
      assert.equal(before.dailyActive, 0, 'completed login task grants no activity until claimed');
      await page.evaluate(() => {
        globalThis.__acceptancePackets = [];
        const owner = {};
        for (const cmd of [14101, 14102, 14105, 14106, 14002, 17021, 30503, 30401, 30402, 20004, 14010, 14012]) NetMgr.gInst().addEventListener(String(cmd), event => {
          __acceptancePackets.push({ cmd, data: structuredClone(event.netData) });
        }, owner, false, 2147483647);
      });
      // Enter the fight tab explicitly; the ignored dungeon_id=0 startup probe has no UI side effects.
      await page.mouse.click(450, 950);
      await page.waitForTimeout(500);
      await page.mouse.click(450, 860);
      await page.waitForTimeout(500);
      await page.mouse.click(574, 860);
      await page.waitForFunction(() => __acceptancePackets.some(p => p.cmd === 14002), null, { timeout: 15000 });
      await page.waitForFunction(() => EntityMgr.gInst().m_curRoundIndex > 0, null, { timeout: 20000 });
      await snapshot('02-battle');
      await page.waitForFunction(() => !EntityMgr.gInst().getIsFighting() && HangupCtrl.gInst().m_curStageId === 2, null, { timeout: 60000 });
      const after = await snapshot('03-result');
      const packets = await page.evaluate(() => __acceptancePackets);
      await fs.writeFile(path.join(output, 'battle-packets.json'), JSON.stringify(packets, null, 2));
      const battle = packets.find(p => p.cmd === 14002)?.data;
      assert.equal(battle.result, 1);
      assert.ok(battle.round_list.length > 0);
      assert.equal(after.coin - before.coin, 2000);
      assert.equal(after.heroExp - before.heroExp, 10);
      assert.equal(after.travel - before.travel, 100);
      assert.equal(after.level, 2);
      assert.equal(after.exp, 80);
      assert.equal(after.gold, before.gold);
      if (quickBattle) {
        await page.evaluate(() => {
          ViewMgr.gInst().closeView(ViewConst.hgGainUi);
          HangupCtrl.gInst().openQuickView();
        });
        await page.waitForFunction(() => ViewMgr.gInst().viewIsVisible(ViewConst.hgQuickUi));
        const lastTime = await page.evaluate(() => HangupCtrl.gInst().m_stageBaseInfo.last_time);
        assert.equal(await page.evaluate(() => HangupCtrl.gInst().m_stageBaseInfo.left_free_count), 1);
        assert.equal(await page.evaluate(() => HangupCtrl.gInst().m_stageBaseInfo.is_active), 0);
        await page.evaluate(() => HangupCtrl.gInst().reqGetWipeoutAwards());
        await page.waitForFunction(() => __acceptancePackets.some(p => p.cmd === 14106 && p.data.type === 2));
        await page.waitForFunction(() => ViewMgr.gInst().viewIsVisible(ViewConst.hgGainUi));
        await page.waitForTimeout(1000);
        const quick = await snapshot('06-quick-reward');
        assert.equal(quick.heroExp - after.heroExp, 25 * 120);
        assert.equal(quick.travel - after.travel, 10 * 120);
        assert.equal(quick.gold, after.gold);
        assert.equal(quick.dailyActive, 0);
        assert.equal(await page.evaluate(() => HangupCtrl.gInst().m_stageBaseInfo.last_time), lastTime);
        const rewards = await page.evaluate(() => __acceptancePackets.filter(p => [14105, 14106].includes(p.cmd)));
        assert.equal(rewards.find(p => p.cmd === 14105).data.res, 1);
        assert.equal(rewards.find(p => p.cmd === 14105).data.left_free_count, 0);
        assert.equal(rewards.find(p => p.cmd === 14106).data.res, 7200);
        await fs.writeFile(path.join(output, 'quick-packets.json'), JSON.stringify(rewards, null, 2));
        await page.setViewportSize({ width: 390, height: 844 });
        await page.waitForTimeout(1000);
        await snapshot('07-mobile-quick-reward');
        await page.setViewportSize({ width: 900, height: 1000 });
        await page.evaluate(() => {
          ViewMgr.gInst().closeView(ViewConst.hgGainUi);
          NetMgr.gInst().sendMsg(NProtoNum.S30503, { task_id: 1 });
        });
        await page.waitForFunction(() => __acceptancePackets.some(p => p.cmd === 30503));
        assert.equal(await page.evaluate(() => __acceptancePackets.find(p => p.cmd === 30503).data.res), 1);
        await page.waitForFunction(() => ViewMgr.gInst().viewIsVisible(ViewConst.backpackGetAwardTipsUi));
        await page.waitForTimeout(1000);
        const daily = await snapshot('08-daily-reward');
        assert.equal(daily.gold - quick.gold, 20);
        assert.equal(daily.dailyActive, 5);
      }
      if (heroLoop) {
        const heroCount = (await state()).heroes.length;
        await page.evaluate(() => {
          ViewMgr.gInst().closeView(ViewConst.backpackGetAwardTipsUi);
          ViewMgr.gInst().closeView(ViewConst.hgGainUi);
          RecruitCtrl.gInst().showRecruitView();
        });
        await page.waitForFunction(() => ViewMgr.gInst().viewIsVisible(ViewConst.recruitUi));
        assert.equal(await page.evaluate(() => RecruitCtrl.gInst().m_recruitBaseInfo.war_item_count), 10);
        await page.evaluate(() => RecruitCtrl.gInst().tenRecruit(1));
        await page.waitForFunction(() => __acceptancePackets.some(p => p.cmd === 30402));
        const draw = await page.evaluate(() => __acceptancePackets.find(p => p.cmd === 30402).data);
        assert.equal(draw.res, 1); assert.equal(draw.change_list.length, 10);
        assert.equal(draw.change_list[0].base_id, 303010);
        await page.waitForFunction(count => Object.keys(HeroCtrl.gInst().getHeroData()).length === count + 10, heroCount);
        await page.waitForFunction(() => ViewMgr.gInst().viewIsVisible(ViewConst.recruitEffectUi));
        await page.waitForTimeout(2500);
        await snapshot('09-recruit');
        await page.evaluate(() => {
          RecruitCtrl.gInst().closeRecruitEffectView();
          RecruitCtrl.gInst().resetReStatus();
          RecruitCtrl.gInst().closeRecruitView();
        });
        const leader = await page.evaluate(() => Object.values(HeroCtrl.gInst().getHeroData()).find(h => h.base_id === 303010).id);
        const beforeLevel = await state();
        await page.evaluate(id => HeroCtrl.gInst().send20004(id), leader);
        await page.waitForFunction(() => __acceptancePackets.some(p => p.cmd === 20004));
        assert.equal(await page.evaluate(() => __acceptancePackets.find(p => p.cmd === 20004).data.res), 1);
        await page.waitForFunction(id => HeroCtrl.gInst().getHeroData()[id]?.lev === 2, leader);
        const afterLevel = await snapshot('10-upgrade');
        assert.ok(afterLevel.coin < beforeLevel.coin); assert.ok(afterLevel.heroExp < beforeLevel.heroExp);
        const team = afterLevel.heroes.slice(0, 6).map((h, i) => ({ pos: i + 1, id: h.id }));
        await page.evaluate(team => {
          EmbattleCtrl.gInst().openEmbattle(EmbattleConst.embattleType.base);
          EmbattleCtrl.gInst().send14010(1, team, 0);
        }, team);
        await page.waitForFunction(() => __acceptancePackets.some(p => p.cmd === 14010));
        assert.equal(await page.evaluate(() => __acceptancePackets.find(p => p.cmd === 14010).data.res), 1);
        await page.waitForTimeout(1000);
        await snapshot('11-formation');
        await page.evaluate(() => {
          ViewMgr.gInst().closeView(ViewConst.embattleUi);
          MainCtrl.gInst().selectMainFunc(MainConst.funcGroup.fight);
          HangupCtrl.gInst().reqChanllgeStage();
        });
        await page.waitForFunction(() => __acceptancePackets.filter(p => p.cmd === 14002).length === 2);
        await page.waitForFunction(() => EntityMgr.gInst().m_curRoundIndex > 0 && EntityMgr.gInst().getIsFighting(), null, { timeout: 20000 });
        await snapshot('12-team-battle');
        await page.waitForFunction(() => !EntityMgr.gInst().getIsFighting() && HangupCtrl.gInst().m_curStageId === 3, null, { timeout: 90000 });
        await snapshot('13-team-result');
        const battles = await page.evaluate(() => __acceptancePackets.filter(p => p.cmd === 14002).map(p => p.data));
        assert.equal(battles[1].result, 1);
        assert.equal(battles[1].role_list[0].hero_list.length, 6);
        await fs.writeFile(path.join(output, 'hero-loop-packets.json'), JSON.stringify(await page.evaluate(() => __acceptancePackets), null, 2));
      }
    }
    const settled = await state();
    if (!reenterOnly) await fs.writeFile(path.join(output, 'settled-state.json'), JSON.stringify(settled, null, 2));
    await page.reload();
    await login();
    const restored = await snapshot('04-refresh');
    for (const key of ['name', 'level', 'exp', 'dailyActive', 'gold', 'coin', 'heroExp', 'travel', 'stage']) assert.equal(restored[key], settled[key], `Refresh changed ${key}`);
    if (heroLoop) assert.deepEqual(restored.heroes, settled.heroes, 'Refresh changed recruited heroes or formation membership');
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(500);
    await snapshot('05-mobile');
    const relevantErrors = report.errors.filter(error => !/play\(\) failed because the user didn't interact/.test(error));
    assert.deepEqual(relevantErrors, []);
    assert.deepEqual(report.failedRequests, []);
    assert.deepEqual(report.externalRequests, []);
    assert.ok(report.sockets.length >= 2);
    assert.ok(report.sockets.every(url => url.replace(/\/$/, '') === wsOrigin));
    report.passed = true;
  } finally {
    await fs.writeFile(path.join(output, artifactPrefix + 'report.json'), JSON.stringify(report, null, 2));
    await browser.close();
    console.log(JSON.stringify({ output, ...report }));
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
