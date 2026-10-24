// Uses a dedicated account and isolated service; GM level only unlocks the panel.
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright-core');

async function main() {
  const origin = process.env.BROWSER_ORIGIN || 'http://127.0.0.1:19000';
  const account = process.env.BROWSER_ACCOUNT || `dungeon_${Date.now()}`;
  const restart = process.argv.includes('--reenter-only');
  const prefix = restart ? 'restart-' : '';
  const output = path.resolve(__dirname, '../data/runtime-verification', account);
  await fs.mkdir(output, { recursive: true });
  const browser = await chromium.launch({ channel: 'msedge', headless: true,
    args: ['--disable-background-timer-throttling', '--disable-renderer-backgrounding'] });
  const page = await browser.newPage({ viewport: { width: 900, height: 1000 } });
  const report = { account, origin, restart, errors: [], failedRequests: [], snapshots: [] };
  page.on('pageerror', e => report.errors.push(e.stack || e.message));
  page.on('requestfailed', req => report.failedRequests.push(req.url()));
  page.on('response', res => { if (res.status() >= 400) report.failedRequests.push(res.url()); });
  const shot = async name => { await page.screenshot({ path: path.join(output, prefix + name + '.png') }); report.snapshots.push(name); };
  async function enter() {
    await page.waitForFunction(() => globalThis.LoginCtrl?.gLoginCtrl?.m_sltPoy);
    await page.evaluate(account => LoginCtrl.gInst().startLogin(account), account);
    await page.waitForFunction(() => !!LoginCtrl.gInst().m_curSelectServerData);
    await page.evaluate(() => LoginCtrl.gInst().connectServer());
    await page.waitForFunction(() => !!RoleCtrl.gInst().getRoleInfo() && HangupCtrl.gInst().m_curStageId > 0);
    await page.waitForTimeout(1000);
    await page.mouse.click(10, 10);
    await page.evaluate(() => {
      globalThis.__dungeonPackets = [];
      for (const cmd of [10110, 11001, 11015, 11022, 11301, 11303, 12011, 14002, 14009, 14014, 17000, 17021]) {
        NetMgr.gInst().addEventListener(String(cmd), e => __dungeonPackets.push({ cmd, data: structuredClone(e.netData) }), globalThis, false, 2147483647);
      }
    });
  }
  async function state() {
    await page.evaluate(() => { __dungeonPackets = []; NetMgr.gInst().sendMsg(12066); NetMgr.gInst().sendMsg(11301, { is_hard: 0 }); NetMgr.gInst().sendMsg(17000, { storagetype: 1 }); });
    await page.waitForFunction(() => __dungeonPackets.some(p => p.cmd === 11301 && p.data.is_hard === 0) &&
      __dungeonPackets.some(p => p.cmd === 17000 && p.data.storagetype === 1) && __dungeonPackets.some(p => p.cmd === 12011));
    return page.evaluate(() => {
      const role = RoleCtrl.gInst().getRoleInfo();
      const tower = __dungeonPackets.findLast(p => p.cmd === 11301 && p.data.is_hard === 0).data;
      const bag = __dungeonPackets.findLast(p => p.cmd === 17000 && p.data.storagetype === 1).data;
      return { gold: role.gold, coin: role.coin, id: tower.id, free: tower.free_complete_times, bag };
    });
  }
  try {
    await page.goto(origin + '/index.html');
    await enter();
    if (!restart) {
      await page.evaluate(() => { NetMgr.gInst().sendMsg(10110, { cmd: '设等级 200' }); NetMgr.gInst().sendMsg(12066); });
      await page.waitForFunction(() => RoleCtrl.gInst().getRoleInfo().lev === 200);
      const before = await state();
      assert.equal(before.id, 1010001, 'needs fresh local account');
      await page.evaluate(() => DailyDungeonCtrl.gInst().openRunManUi(0, true, 0));
      await page.waitForFunction(() => ViewMgr.gInst().viewIsVisible(ViewConst.runningManUi));
      await page.waitForTimeout(500);
      await page.evaluate(() => DailyDungeonCtrl.gInst().send11001(1010001));
      await page.waitForFunction(() => __dungeonPackets.some(p => p.cmd === 14002) && EntityMgr.gInst().getIsFighting() && EntityMgr.gInst().m_curRoundIndex > 0);
      await shot('01-battle');
      await page.waitForFunction(() => !EntityMgr.gInst().getIsFighting(), null, { timeout: 120000 });
      report.challengePackets = await page.evaluate(() => __dungeonPackets);
      assert.equal(report.challengePackets.find(p => p.cmd === 11001).data.res, 1);
      assert.equal(report.challengePackets.find(p => p.cmd === 14002).data.result, 1);
      assert.ok(report.challengePackets.some(p => p.cmd === 17021));
      await shot('02-result');
      const settled = await state();
      assert.equal(settled.id, 1010002);
      assert.equal(settled.free, before.free);
      // The first clear awards five 1000050 items; the repeat reward contains coin.
      assert.notDeepEqual(settled.bag, before.bag);
      await fs.writeFile(path.join(output, 'settled-state.json'), JSON.stringify(settled, null, 2));
    } else assert.deepEqual(await state(), JSON.parse(await fs.readFile(path.join(output, 'settled-state.json'), 'utf8')));
    await page.reload();
    await enter();
    const beforeReplay = await state();
    await page.evaluate(() => { RgManCtrl.gInst().openVdUi(0, 1010001); DailyDungeonCtrl.gInst().send11015(1010001); DailyDungeonCtrl.gInst().sd11022(1010001); });
    await page.waitForFunction(() => [11015, 11022, 11303].every(cmd => __dungeonPackets.some(p => p.cmd === cmd)));
    const records = await page.evaluate(() => __dungeonPackets.filter(p => [11015, 11022, 11303].includes(p.cmd)));
    const own = records.find(p => p.cmd === 11303).data.self_record_id_list[0].record_id;
    assert.ok(own.m_highInt > 0 || own.m_lowInt > 0);
    for (const cmd of [11015, 11022]) assert.deepEqual(records.find(p => p.cmd === cmd).data.self_record_id, own);
    report.recordPackets = records;
    await shot('03-records');
    await page.evaluate(id => FightCtrl.gInst().send14009(new int64(id.m_highInt, id.m_lowInt)), own);
    await page.waitForFunction(() => __dungeonPackets.some(p => p.cmd === 14002) && EntityMgr.gInst().m_curRoundIndex > 0);
    await shot('04-replay');
    await page.waitForFunction(() => !EntityMgr.gInst().getIsFighting(), null, { timeout: 120000 });
    assert.equal(await page.evaluate(() => __dungeonPackets.find(p => p.cmd === 14002).data.record_type), 4);
    await page.evaluate(id => FightCtrl.gInst().sd14013(new int64(id.m_highInt, id.m_lowInt)), own);
    await page.waitForFunction(() => __dungeonPackets.some(p => p.cmd === 14014) && ViewMgr.gInst().viewIsVisible(ViewConst.fightCountUi));
    await shot('05-statistics');
    report.replayPackets = await page.evaluate(() => __dungeonPackets);
    assert.deepEqual(await state(), beforeReplay);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForFunction(() => { const r = document.querySelector('canvas')?.getBoundingClientRect(); return r && r.left >= -1 && r.right <= innerWidth + 1 && r.bottom <= innerHeight + 1; });
    await shot('06-mobile-statistics');
    assert.deepEqual(report.errors.filter(e => !e.includes("play() failed because the user didn't interact")), []);
    assert.deepEqual(report.failedRequests, []);
    report.passed = true;
  } finally {
    await fs.writeFile(path.join(output, prefix + 'dungeon-report.json'), JSON.stringify(report, null, 2));
    await browser.close();
    console.log(JSON.stringify({ output, passed: report.passed, errors: report.errors, failedRequests: report.failedRequests }));
  }
}
main().catch(e => { console.error(e); process.exitCode = 1; });
