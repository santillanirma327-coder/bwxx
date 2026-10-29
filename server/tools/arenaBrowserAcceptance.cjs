// Local isolated-server acceptance: actual playback, results, stored replay and statistics.
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { chromium } = require('./browserRuntime.cjs');

async function main() {
  const origin = process.env.BROWSER_ORIGIN || 'http://127.0.0.1:19000';
  const account = process.env.BROWSER_ACCOUNT || `arena_${Date.now()}`;
  const reenter = process.argv.includes('--reenter-only');
  const output = path.resolve(process.env.ACCEPTANCE_OUTPUT || path.resolve(__dirname, '../data/runtime-verification'), account);
  const prefix = reenter ? 'restart-' : '';
  await fs.mkdir(output, { recursive: true });
  const browser = await chromium.launch({ channel: 'msedge', headless: true,
    args: ['--disable-background-timer-throttling', '--disable-renderer-backgrounding'] });
  const page = await browser.newPage({ viewport: { width: 900, height: 1000 } });
  const report = { account, origin, reenter, errors: [], failedRequests: [], snapshots: [] };
  page.on('pageerror', e => report.errors.push(e.stack || e.message));
  page.on('requestfailed', req => report.failedRequests.push(req.url()));
  page.on('response', res => { if (res.status() >= 400) report.failedRequests.push(res.url()); });
  const state = () => page.evaluate(() => ({
    name: RoleCtrl.gInst().getRoleInfo().name, gold: RoleCtrl.gInst().getRoleInfo().gold,
    point: ArenaCtrl.gInst().m_selfInfo.point, pos: ArenaCtrl.gInst().m_selfInfo.queue, free: ArenaCtrl.gInst().m_freeCount,
    total: ArenaCtrl.gInst().m_selfInfo.chanllageCount,
    records: ArenaCtrl.gInst().m_recordsData.map(r => ({ id: r.record_id.m_lowInt, result: r.result })),
  }));
  const shot = async name => {
    await page.screenshot({ path: path.join(output, prefix + name + '.png') });
    report.snapshots.push({ name, ...await state() });
  };
  async function enter() {
    await page.waitForFunction(() => globalThis.LoginCtrl?.gLoginCtrl?.m_sltPoy);
    await page.evaluate(account => LoginCtrl.gInst().startLogin(account), account);
    await page.waitForFunction(() => !!LoginCtrl.gInst().m_curSelectServerData);
    await page.evaluate(() => LoginCtrl.gInst().connectServer());
    await page.waitForFunction(() => !!RoleCtrl.gInst().getRoleInfo() && HangupCtrl.gInst().m_curStageId > 0);
    await page.waitForTimeout(1000);
    await page.mouse.click(10, 10);
    await page.evaluate(() => {
      globalThis.__arenaPackets = [];
      for (const cmd of [14002, 14009, 14013, 14014, 14201, 14202, 14206, 15001]) {
        NetMgr.gInst().addEventListener(String(cmd), e => {
          __arenaPackets.push({ cmd, data: structuredClone(e.netData) });
        }, globalThis, false, 2147483647);
      }
      NetMgr.gInst().sendMsg(14201);
    });
    await page.waitForFunction(() => __arenaPackets.some(p => p.cmd === 14201));
    await page.evaluate(() => NetMgr.gInst().sendMsg(15001, {type: 7, page: 1, num: 20}));
    await page.waitForFunction(() => __arenaPackets.some(p => p.cmd === 15001 && p.data.type === 7));
    const standing = await page.evaluate(() => ({
      panel: ArenaCtrl.gInst().m_selfInfo.queue,
      rank: __arenaPackets.find(p => p.cmd === 15001 && p.data.type === 7).data.self_rank,
    }));
    assert.equal(standing.panel, standing.rank, 'Native arena and15001 must agree on self rank');
    assert.equal(standing.panel, 1, 'Isolated singleton arena role ranks first');
  }
  try {
    await page.goto(origin + '/index.html');
    await enter();
    if (!reenter) {
      // Unlock this feature on a dedicated local role without boosting hero attributes.
      await page.evaluate(() => { NetMgr.gInst().sendMsg(10110, { cmd: '设等级 8' }); NetMgr.gInst().sendMsg(12066); });
      await page.waitForFunction(() => RoleCtrl.gInst().getRoleInfo().lev === 8);
      await page.evaluate(() => ArenaCtrl.gInst().opAnUi());
      await shot('01-panel');
      const before = await state();
      assert.equal(before.total, 0, 'Acceptance needs a fresh local account');
      await page.evaluate(() => {
        const enemy = ArenaCtrl.gInst().m_enemyList[0];
        ArenaCtrl.gInst().reqChnlgeEmy(enemy.order, enemy.id);
      });
      await page.waitForFunction(() => __arenaPackets.some(p => p.cmd === 14002));
      await page.waitForFunction(() => EntityMgr.gInst().getIsFighting() && EntityMgr.gInst().m_curRoundIndex > 0);
      await shot('02-battle');
      await page.waitForFunction(() => !EntityMgr.gInst().getIsFighting() &&
        (ViewMgr.gInst().viewIsVisible(ViewConst.anSucUi) || ViewMgr.gInst().viewIsVisible(ViewConst.anFailUi)), null, { timeout: 90000 });
      await shot('03-result');
      const after = await state();
      const battle = await page.evaluate(() => __arenaPackets.find(p => p.cmd === 14002).data);
      assert.equal(battle.type, 7);
      assert.equal(after.point - before.point, battle.result === 1 ? 12 : -8);
      assert.equal(after.free, before.free - 1);
      assert.equal(after.total, before.total + 1);
      assert.equal(after.gold, before.gold);
      await fs.writeFile(path.join(output, 'settled-state.json'), JSON.stringify(after, null, 2));
    } else {
      assert.deepEqual(await state(), JSON.parse(await fs.readFile(path.join(output, 'settled-state.json'), 'utf8')));
    }
    // A browser reload retrieves the record through the real network codec, then replays it.
    await page.reload();
    await enter();
    const beforeReplay = await state();
    assert.equal(beforeReplay.records.length, 1);
    await page.evaluate(() => { ArenaCtrl.gInst().opAnUi(); ArenaCtrl.gInst().showRecordUi(); });
    await shot('04-records');
    await page.evaluate(() => ArenaCtrl.gInst().showFightRcrd(ArenaCtrl.gInst().m_recordsData[0].record_id));
    await page.waitForFunction(() => __arenaPackets.some(p => p.cmd === 14002));
    await page.waitForFunction(() => EntityMgr.gInst().getIsFighting() && EntityMgr.gInst().m_curRoundIndex > 0);
    await shot('05-replay');
    assert.equal(await page.evaluate(() => __arenaPackets.find(p => p.cmd === 14002).data.record_type), 5);
    await page.waitForFunction(() => !EntityMgr.gInst().getIsFighting(), null, { timeout: 90000 });
    await page.evaluate(() => FightCtrl.gInst().sd14013(ArenaCtrl.gInst().m_recordsData[0].record_id));
    await page.waitForFunction(() => __arenaPackets.some(p => p.cmd === 14014) && ViewMgr.gInst().viewIsVisible(ViewConst.fightCountUi));
    await shot('06-statistics');
    assert.deepEqual(await state(), beforeReplay);
    report.packets = await page.evaluate(() => __arenaPackets);
    assert.ok(await page.evaluate(() => __arenaPackets.find(p => p.cmd === 14014).data.hero_stat
      .some(h => h.id > 0 && (h.total_dmg.m_highInt > 0 || h.total_dmg.m_lowInt > 0))));
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForFunction(() => {
      const rect = document.querySelector('canvas')?.getBoundingClientRect();
      return rect && rect.width > 0 && rect.left >= -1 && rect.right <= innerWidth + 1 && rect.bottom <= innerHeight + 1;
    });
    await shot('07-mobile-statistics');
    report.packets = await page.evaluate(() => __arenaPackets);
    assert.deepEqual(report.errors.filter(e => !e.includes("play() failed because the user didn't interact")), []);
    assert.deepEqual(report.failedRequests, []);
    report.passed = true;
  } finally {
    await fs.writeFile(path.join(output, prefix + 'arena-report.json'), JSON.stringify(report, null, 2));
    await browser.close();
    console.log(JSON.stringify({ output, passed: report.passed, errors: report.errors, failedRequests: report.failedRequests }));
  }
}
main().catch(e => { console.error(e); process.exitCode = 1; });
