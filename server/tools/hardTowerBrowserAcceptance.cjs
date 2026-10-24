const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright-core');

async function main() {
  const origin = process.env.BROWSER_ORIGIN || 'http://127.0.0.1:19000';
  const account = process.env.BROWSER_ACCOUNT || `hard_${Date.now()}`;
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
      globalThis.__hardPackets = [];
      for (const cmd of [10110, 11301, 11303, 11304, 11305, 11309, 11312, 12011, 14002, 17000, 20000]) {
        NetMgr.gInst().addEventListener(String(cmd), e => __hardPackets.push({ cmd, data: structuredClone(e.netData) }), globalThis, false, 2147483647);
      }
    });
  }
  async function state() {
    await page.evaluate(() => { __hardPackets = []; NetMgr.gInst().sendMsg(12066); NetMgr.gInst().sendMsg(11301, { is_hard: 1 }); NetMgr.gInst().sendMsg(17000, { storagetype: 1 }); });
    await page.waitForFunction(() => __hardPackets.some(p => p.cmd === 11301 && p.data.is_hard === 1) &&
      __hardPackets.some(p => p.cmd === 17000 && p.data.storagetype === 1) && __hardPackets.some(p => p.cmd === 12011));
    return page.evaluate(() => {
      const role = RoleCtrl.gInst().getRoleInfo();
      const tower = __hardPackets.findLast(p => p.cmd === 11301 && p.data.is_hard === 1).data;
      const bag = __hardPackets.findLast(p => p.cmd === 17000 && p.data.storagetype === 1).data;
      return { gold: role.gold, coin: role.coin, id: tower.id, free: tower.free_complete_times, bag };
    });
  }
  try {
    await page.goto(origin + '/index.html');
    await enter();
    if (!restart) {
      await page.evaluate(() => {
        for (const cmd of ['设等级 200', '发武将 105010 15 600', '发武将 105020 15 600']) NetMgr.gInst().sendMsg(10110, { cmd });
        NetMgr.gInst().sendMsg(12066);
        NetMgr.gInst().sendMsg(20000);
      });
      await page.waitForFunction(() => __hardPackets.some(p => p.cmd === 20000 && p.data.list.filter(h => h.lev === 600).length === 2));
      const before = await state();
      assert.equal(before.id, 1, 'Acceptance needs a fresh local account');
      await page.evaluate(() => {
        DailyDungeonCtrl.gInst().openRunManUi(0, true, 1);
        RgManCtrl.gInst().saveFbId(1);
        NetMgr.gInst().sendMsg(20000);
      });
      await page.waitForFunction(() => __hardPackets.some(p => p.cmd === 20000));
      await shot('01-panel');
      await page.evaluate(() => {
        const heroes = __hardPackets.find(p => p.cmd === 20000).data.list.filter(h => h.lev === 600);
        RgManCtrl.gInst().saveEmb(heroes.map((h, i) => ({ type: 44 + i, pos_list: [{ pos: i + 2, id: h.id }] })));
      });
      await page.waitForFunction(() => __hardPackets.filter(p => p.cmd === 14002).length === 1 && EntityMgr.gInst().m_curRoundIndex > 0);
      await shot('02-first-battle');
      await page.waitForFunction(() => __hardPackets.filter(p => p.cmd === 14002).length === 2 && EntityMgr.gInst().getIsFighting(), null, { timeout: 120000 });
      await shot('03-second-battle');
      await page.waitForFunction(() => !EntityMgr.gInst().getIsFighting() && ViewMgr.gInst().viewIsVisible(ViewConst.ggzjRtUi), null, { timeout: 120000 });
      await shot('04-result');
      report.challengePackets = await page.evaluate(() => __hardPackets);
      const result = report.challengePackets.find(p => p.cmd === 11304).data;
      assert.equal(result.is_all_win, 1);
      assert.equal(report.challengePackets.filter(p => p.cmd === 14002).length, 2);
      assert.deepEqual(report.challengePackets.filter(p => p.cmd === 14002).map(p => p.data.result), result.index_list.map(i => i.is_win));
      const settled = await state();
      assert.equal(settled.id, 2);
      assert.equal(settled.free, before.free);
      assert.equal(settled.gold, before.gold);
      assert.notDeepEqual(settled.bag, before.bag);
      await fs.writeFile(path.join(output, 'settled-state.json'), JSON.stringify(settled, null, 2));
    } else {
      assert.deepEqual(await state(), JSON.parse(await fs.readFile(path.join(output, 'settled-state.json'), 'utf8')));
    }
    await page.reload();
    await enter();
    const beforeReplay = await state();
    await page.evaluate(() => { RgManCtrl.gInst().openVdUi(1, 1); });
    await page.waitForFunction(() => __hardPackets.some(p => p.cmd === 11303));
    const own = await page.evaluate(() => __hardPackets.find(p => p.cmd === 11303).data.self_record_id_list);
    assert.equal(own.length, 2);
    await shot('05-records');
    await page.evaluate(() => RgManCtrl.gInst().cs11312(1, 1));
    await page.waitForFunction(() => __hardPackets.some(p => p.cmd === 14002) && EntityMgr.gInst().getIsFighting());
    await shot('06-replay');
    await page.waitForFunction(() => !EntityMgr.gInst().getIsFighting(), null, { timeout: 120000 });
    report.replayPackets = await page.evaluate(() => __hardPackets);
    assert.equal(report.replayPackets.find(p => p.cmd === 14002).data.record_type, 16);
    assert.deepEqual(await state(), beforeReplay);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForFunction(() => { const r = document.querySelector('canvas')?.getBoundingClientRect(); return r && r.left >= -1 && r.right <= innerWidth + 1 && r.bottom <= innerHeight + 1; });
    await shot('07-mobile');
    assert.deepEqual(report.errors.filter(e => !e.includes("play() failed because the user didn't interact")), []);
    assert.deepEqual(report.failedRequests, []);
    report.passed = true;
  } finally {
    await fs.writeFile(path.join(output, prefix + 'hard-tower-report.json'), JSON.stringify(report, null, 2));
    await browser.close();
    console.log(JSON.stringify({ output, passed: report.passed, errors: report.errors, failedRequests: report.failedRequests }));
  }
}
main().catch(e => { console.error(e); process.exitCode = 1; });
