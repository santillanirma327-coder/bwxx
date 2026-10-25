// Run against an isolated service with the audited YanshanModule enabled (including main).
const assert = require('node:assert/strict'), fs = require('node:fs/promises'), path = require('node:path');
const { chromium, settings } = require('./browserRuntime.cjs');
async function main() {
  const runtime = settings(); assert.ok(runtime.dbFile.replaceAll('\\', '/').includes('/runtime-verification/'));
  const { Db } = await import('../src/db/db.ts'), { Repo } = await import('../src/db/repo.ts'), { Player } = await import('../src/game/player.ts');
  const { createHero } = await import('../src/game/modules/hero.ts'), { countItem } = await import('../src/game/services/item.ts');
  const { GameData } = await import('../src/data/configLoader.ts'), { decode, ByteReader } = await import('../src/net/codec.ts');
  const data = new GameData(path.join(__dirname, '../data/config')), stamp = Date.now(), output = path.join(runtime.outputRoot, 'yanshan-browser-' + stamp);
  await fs.mkdir(output, { recursive: true });
  const bases = [105010, 205010, 305010, 405010, 105020, 205020, 105030, 205030, 305030, 405030, 105040, 205040];
  for (const id of bases) assert.ok(data.record('hero_data', 'heroBase', id), 'Missing fixture hero ' + id);
  const create = (weak, late = 0, offline = false, cycle = '') => {
    const d = new Db(runtime.dbFile), r = new Repo(d), account = 'yanshan_native_' + stamp + (cycle ? '_' + cycle : offline ? '_offline' : late ? '_tier' + late : weak ? '_loss' : '_win');
    try {
      const a = r.findOrCreateAccount({ account, zoneId: 1 }), p = new Player(r, r.createRole({ accountId: a.id, zoneId: 1, name: (weak ? '焰败' : '焰胜') + String(stamp).slice(-5), lev: late ? 330 : 220, career: 0, sex: 1, realm: 0, gold: 0 }));
      const roster = late ? [105010, 105020, 105030, 105040, 105050, 105060, 105070, 105080, 105130, 105140, 105150, 105160] : bases;
      p.set('hero', { heroes: roster.map((id, i) => ({ ...createHero(id, i + 1, late ? 330 : weak ? 1 : 220, late ? 15 : weak ? 1 : 10), stage: weak ? 0 : late ? 6 : 5, wake_lev: late ? 1 : 0 })), next_id: 13, max_num: 200, buy_count: 0 });
      p.set('formation', { pos: { '1': 1 } });
      const stars = Object.fromEntries([1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map(b => [b, b === 10 ? 2 : 3]));
      p.set('yanshan', { difficulty: offline ? 29 : late ? late - 1 : weak ? 8 : 0,
        rounds: offline ? { '29': { cond: {}, stars, passed: {}, firstGot: {}, starClaimed: [], passClaimed: 0 } } : {},
        teams: [], perfect: 0, notice: 0, needReset: 0, opened: offline ? 1 : 0 });
      if (cycle) {
        const s = p.read('yanshan'), complete = cycle === 'highest-complete';
        const keys = Array.from({ length: complete ? 10 : 4 }, (_, i) => i + 1);
        s.nextReset = 1; s.opened = 1;
        s.rounds[s.difficulty] = { cond: Object.fromEntries(keys.map(b => [b, [1, 1, 1]])),
          stars: Object.fromEntries(keys.map(b => [b, 3])), passed: Object.fromEntries(keys.map(b => [b, 1])),
          firstGot: Object.fromEntries(keys.map(b => [b, 1])), starClaimed: complete ? [10, 20, 30] : [], passClaimed: complete ? 1 : 0 };
      }
      assert.equal(p.flush(true), true); return { account, rid: p.rid, weak, late };
    } finally { d.close(); }
  };
  const strong = create(false), weak = create(true), lateFixtures = process.argv.includes('--late-difficulty') ? [create(false, 10), create(false, 30)] : [];
  const offlineRank = process.argv.includes('--rank') ? create(false, 0, true) : null;
  const cycleFixtures = process.argv.includes('--weekly-reset') ? [create(false, 30, false, 'highest-complete'), create(false, 0, false, 'pending')] : [];
  if (process.argv.includes('--cycle-only')) assert.ok(cycleFixtures.length, '--cycle-only requires --weekly-reset');
  const recv = JSON.parse(await fs.readFile(path.join(__dirname, '../data/protocol/recv.json')));
  const report = { origin: runtime.origin, isolatedFixture: true, strong, weak, lateFixtures, offlineRank, cycleFixtures, checks: [], packets: [], requests: [], errors: [], failedRequests: [] };
  const browser = await chromium.launch({ headless: true }); let page, current;
  const saved = fixture => {
    const d = new Db(runtime.dbFile), r = new Repo(d), p = new Player(r, r.getRole(fixture.rid));
    try { return { save: p.get('yanshan', () => ({})), scraps: countItem(p, 1000140), books: countItem(p, 1000141) }; } finally { d.close(); }
  };
  const waitPacket = async (start, cmd, accept = () => true) => {
    for (let n = 0; n < 400; n++) { const p = report.packets.slice(start).find(p => p.account === current.account && p.cmd === cmd && accept(p.data)); if (p) return p.data; await page.waitForTimeout(50); }
    throw Error('Missing packet ' + cmd);
  };
  const open = async () => {
    await page.evaluate(() => { ViewMgr.gInst().closeExceptPointView({ [ViewConst.mainUpUi]: true }); YsyjCtrl.gInst().opMain(); });
    await page.waitForFunction(() => ViewMgr.gInst().getViewByName(ViewConst.ysyjui)?._dt ||
      (YsyjCtrl.gInst()._hasOpen && YsyjCtrl.gInst()._yjDt && !ViewMgr.gInst().getViewByName(ViewConst.ysyjui)?.visible));
    // The original one-shot reset response closes this panel. Reopen normally.
    if (await page.evaluate(() => !ViewMgr.gInst().getViewByName(ViewConst.ysyjui)?._dt)) {
      await page.evaluate(() => YsyjCtrl.gInst().opMain());
    }
    await page.waitForFunction(() => ViewMgr.gInst().getViewByName(ViewConst.ysyjui)?.visible && ViewMgr.gInst().getViewByName(ViewConst.ysyjui)?._dt);
    await page.waitForTimeout(150); await page.evaluate(() => YsyjCtrl.gInst().closeView(ViewConst.ysyjTip));
  };
  const login = async fixture => {
    current = fixture; page = await browser.newPage({ viewport: { width: 900, height: 1000 } });
    page.on('pageerror', e => report.errors.push(e.stack || e.message));
    page.on('requestfailed', r => report.failedRequests.push({ url: r.url(), error: r.failure()?.errorText }));
    page.on('response', r => { if (r.status() >= 400) report.failedRequests.push({ url: r.url(), status: r.status() }); });
    page.on('websocket', ws => { report.ws = ws.url(); ws.on('framesent', f => { if (typeof f.payload !== 'string') report.requests.push({ account: fixture.account, cmd: Buffer.from(f.payload).readUInt16LE(4) }); });
      ws.on('framereceived', f => { if (typeof f.payload === 'string') return; const b = Buffer.from(f.payload), cmd = b.readUInt16LE(4);
        if ([11330, 11331, 11332, 11333, 11334, 11335, 11336, 15001].includes(cmd)) report.packets.push({ account: fixture.account, cmd, data: decode(recv[cmd], new ByteReader(b.subarray(6))) });
        if (cmd === 11337) report.errors.push('Unexpected nonexistent R11337');
      }); });
    await page.goto(runtime.origin + '/index.html'); await page.waitForFunction(() => globalThis.LoginCtrl?.gLoginCtrl?.m_sltPoy);
    await page.evaluate(account => LoginCtrl.gInst().startLogin(account), fixture.account); await page.waitForFunction(() => !!LoginCtrl.gInst().m_curSelectServerData);
    await page.evaluate(() => LoginCtrl.gInst().connectServer()); await page.waitForFunction(() => !!RoleCtrl.gInst().getRoleInfo() && HangupCtrl.gInst().m_curStageId > 0);
    await open(); assert.equal(new URL(report.ws).port, process.env.WS_PORT || '19011');
    await page.waitForFunction(() => YsyjCtrl.gInst()._yjDt?.list?.length === 10);
  };
  const teams = [48, 49].map((type, i) => ({ type, pos_list: [1, 2, 3, 4, 5, 6].map(pos => ({ pos, id: i * 6 + pos })) }));
  const ranking = async (difficulty, stars, label) => {
    const start = report.packets.length;
    await page.evaluate(() => ViewMgr.gInst().getViewByName(ViewConst.ysyjui).cp14.dispatchEventWith(egret.TouchEvent.TOUCH_TAP, true));
    const rank = await waitPacket(start, 15001, r => r.type === 26);
    assert.ok(rank.self_rank > 0); assert.equal(Number(rank.self_val1), difficulty); assert.equal(rank.self_val2, stars);
    const offline = rank.list.find(r => Number(r.id) === offlineRank.rid);
    assert.ok(offline, 'Persisted offline player must be visible on native board');
    assert.equal(Number(offline.val1), 29); assert.equal(offline.val2, 29); assert.equal(rank.is_worship, 1);
    await page.waitForFunction(({ difficulty, stars }) => {
      const v = ViewMgr.gInst().getViewByName(ViewConst.faRankUi);
      return v?.visible && v.cp3.text === `难度${difficulty}  ${stars}星` && v.listCol?.length > 0;
    }, { difficulty, stars });
    await page.waitForTimeout(500); await page.screenshot({ path: path.join(output, 'rank-' + label + '.png') });
    await page.evaluate(() => DailyDungeonCtrl.gInst().closeFaRaUi());
    report.checks.push(`Native leaderboard button renders live ${difficulty}/${stars} progress and persisted offline rank (${label})`);
  };
  const challenge = async id => {
    let start = report.packets.length; await page.evaluate(id => YsyjCtrl.gInst().sd11332(id), id);
    const detail = await waitPacket(start, 11332); assert.equal(detail.res, 1);
    assert.ok(detail.enemy_index_list.every(g => Number(g.fc) > 0 && g.enemy_list.length === 6));
    await page.waitForFunction(() => ViewMgr.gInst().getViewByName(ViewConst.symbolChallUi)?.info?.dt?.barriers_id > 0);
    if (id === 1 && !current.weak) { await page.waitForTimeout(250); await page.screenshot({ path: path.join(output, current.late ? `07-tier${current.late}-opponents.png` : '02-opponents.png') }); }
    if (current.late) assert.ok(detail.enemy_index_list.every(g => g.enemy_list.every(h => h.lev === 195 + (current.late - 10) * 10)));
    start = report.packets.length; await page.evaluate(teams => YsyjCtrl.gInst().cs11333(teams), teams);
    assert.equal((await waitPacket(start, 11333)).res, 1); const result = await waitPacket(start, 11331); assert.equal(result.res, 1);
    assert.equal(result.index_list.length, 2);
    for (let i = 0; i < 2; i++) assert.deepEqual(result.index_list[i].hero_stat.filter(h => h.group === 1 && h.id > 0).map(h => h.id), teams[i].pos_list.map(p => p.id));
    await page.waitForFunction(() => YsyjCtrl.gInst()._curIndex === 1 && ViewMgr.gInst().getViewByName(ViewConst.ggzjFrUi)?.visible);
    await page.evaluate(() => YsyjCtrl.gInst().remainStage());
    await page.waitForFunction(() => YsyjCtrl.gInst()._curIndex === 2);
    await page.evaluate(() => YsyjCtrl.gInst().remainStage());
    await page.waitForFunction(() => ViewMgr.gInst().getViewByName(ViewConst.symbolRwUi)?.visible);
    if (id === 1) { await page.waitForTimeout(400); await page.screenshot({ path: path.join(output, current.late ? `08-tier${current.late}-result.png` : current.weak ? '06-real-defeat.png' : '03-first-clear.png') }); }
    await page.evaluate(() => SymbolCtrl.gInst().closeRrUi()); await open(); return result;
  };
  const claim = async (star, control) => {
    const start = report.packets.length;
    await page.evaluate(({ star, control }) => { const v = ViewMgr.gInst().getViewByName(ViewConst.ysyjui);
      if (control) v[control].dispatchEventWith(egret.TouchEvent.TOUCH_TAP, true);
      else v.group.getChildByName('awardBox' + (star / 10 - 1)).dispatchEventWith(egret.TouchEvent.TOUCH_TAP, true);
    }, { star, control });
    const result = await waitPacket(start, 11336); assert.equal(result.res, 1); assert.equal(result.star, star);
    await page.waitForFunction(star => { const y = YsyjCtrl.gInst()._yjDt; return star === 9999 ? y.aWard_state === 2 : y.rwList.find(r => r.star === star)?.is_reward === 2; }, star);
  };
  try {
    if (!process.argv.includes('--cycle-only')) {
    await login(strong); await page.waitForTimeout(300); await page.screenshot({ path: path.join(output, '01-panel.png') });
    const first = await challenge(1); assert.equal(first.is_all_win, 1); assert.equal(saved(strong).scraps, 600); assert.equal(saved(strong).save.rounds['0'].firstGot['1'], 1);
    if (offlineRank) await ranking(0, first.cond_list.filter(c => c.has_star).length, 'after-clear');
    let start = report.packets.length; await page.evaluate(() => YsyjCtrl.gInst().sd11334()); assert.deepEqual((await waitPacket(start, 11334)).list, teams);
    assert.deepEqual((await challenge(1)).award, []); assert.equal(saved(strong).scraps, 600);
    report.checks.push('Native detail shows two real opponents; team-save triggers real battles using each saved roster, with a durable first clear and no replay reward');
    for (let id = 2; id <= 10; id++) { const r = await challenge(id); assert.equal(r.is_all_win, 1); assert.equal(r.cond_list.filter(c => c.has_star).length, 3); }
    assert.equal(saved(strong).scraps, 6000); assert.equal(saved(strong).save.difficulty, 0);
    await page.waitForFunction(() => YsyjCtrl.gInst()._yjDt.star === 30 && YsyjCtrl.gInst()._yjDt.curNum === 10);
    await page.screenshot({ path: path.join(output, '04-perfect-unclaimed.png') });
    await claim(10); start = report.packets.length; await page.evaluate(() => YsyjCtrl.gInst().sd11336(10)); assert.equal((await waitPacket(start, 11336)).res, 0);
    await claim(20); await claim(30); await claim(9999, 'cp10');
    report.claimed = saved(strong); assert.equal(report.claimed.scraps, 7500); assert.equal(report.claimed.books, 500);
    assert.deepEqual(report.claimed.save.rounds['0'].starClaimed, [10, 20, 30]); assert.equal(report.claimed.save.rounds['0'].passClaimed, 1);
    report.checks.push('All ten stages reach 30 stars; actual native star boxes and endpoint button grant 1500 scraps plus 500 books exactly once before advancing');
    await page.close(); await login(strong); await page.waitForFunction(() => YsyjCtrl.gInst()._yjDt.diff === 1);
    assert.equal(saved(strong).save.difficulty, 1); assert.equal(saved(strong).scraps, 7500); assert.equal(saved(strong).books, 500);
    await page.screenshot({ path: path.join(output, '05-cold-next-difficulty.png') });
    if (offlineRank) await ranking(1, 0, 'cold-next-difficulty');
    report.checks.push('Cold login retains both claim markers and exact inventory while advancing one difficulty only after all rewards are claimed');
    await page.close(); await login(weak); const loss = await challenge(1); assert.equal(loss.is_all_win, 0); assert.deepEqual(loss.award, []);
    assert.equal(saved(weak).scraps, 0); assert.deepEqual(saved(weak).save.rounds['8'].stars, {});
    await page.close(); await login(weak); assert.equal(saved(weak).scraps, 0); assert.equal(await page.evaluate(() => YsyjCtrl.gInst()._yjDt.curNum), 0);
    report.checks.push('Actual higher-difficulty defeat produces two loss records and no stars or reward through another cold login');
    for (const fixture of lateFixtures) {
      await page.close(); await login(fixture); const result = await challenge(1); assert.equal(result.is_all_win, fixture.late === 10 ? 1 : 0);
      const before = saved(fixture), expected = fixture.late === 10 ? Number(data.record('dungeon_flame_path_data', '2', 10).award['0'].num) : 0;
      assert.equal(before.scraps, expected);
      if (fixture.late === 10) { assert.equal(before.save.rounds['9'].firstGot['1'], 1); assert.deepEqual((await challenge(1)).award, []); }
      else { assert.deepEqual(result.award, []); assert.deepEqual(before.save.rounds['29'].stars, {}); }
      await page.close(); await login(fixture); assert.deepEqual(saved(fixture), before);
      report.checks.push(`Native local tier ${fixture.late} shows configured opponents, resolves a real ${fixture.late === 10 ? 'win with one reward' : 'loss without rewards'} and survives cold login`);
    }
    }
    if (cycleFixtures.length) {
      const [highest, pending] = cycleFixtures;
      if (page) await page.close(); await login(highest);
      let s = saved(highest); assert.equal(s.save.difficulty, 29); assert.deepEqual(s.save.rounds['29'].firstGot, {});
      assert.equal(await page.evaluate(() => YsyjCtrl.gInst()._yjDt.star), 0); assert.ok(s.save.nextReset > Date.now() / 1000);
      await page.waitForFunction(() => ViewMgr.gInst().getViewByName(ViewConst.ysyjui).cp12.text.includes('后重置'));
      await page.screenshot({ path: path.join(output, 'cycle-highest-new-round.png') });
      assert.equal(report.packets.filter(p => p.account === highest.account && p.cmd === 11330 && p.data.is_reset).length, 1);
      await page.close(); await login(highest); assert.deepEqual(saved(highest), s);
      assert.equal(report.packets.filter(p => p.account === highest.account && p.cmd === 11330 && p.data.is_reset).length, 1);
      report.checks.push('Seeded overdue completed highest tier restarts empty once, displays real next-reset countdown and stays empty after cold login without free rewards');

      await page.close(); await login(pending); assert.equal(await page.evaluate(() => YsyjCtrl.gInst()._yjDt.star), 12);
      assert.equal(saved(pending).save.nextReset, 1); await claim(10); assert.equal(saved(pending).scraps, 500);
      let start = report.packets.length; await page.evaluate(() => YsyjCtrl.gInst().sd11336(10)); assert.equal((await waitPacket(start, 11336)).res, 0);
      await open(); assert.equal(await page.evaluate(() => YsyjCtrl.gInst()._yjDt.star), 0);
      assert.deepEqual(saved(pending).save.rounds['0'].firstGot, {}); await page.screenshot({ path: path.join(output, 'cycle-pending-claimed-reset.png') });
      assert.equal((await challenge(1)).is_all_win, 1); assert.equal(saved(pending).scraps, 1100);
      assert.deepEqual((await challenge(1)).award, []); s = saved(pending); assert.equal(s.scraps, 1100);
      await page.close(); await login(pending); assert.deepEqual(saved(pending), s);
      report.checks.push('Seeded overdue pending box remains claimable once through native button; after reset a genuine repeat first clear grants once and exact inventory survives cold login');
    }
    assert.ok(report.requests.some(r => r.cmd === 11337)); assert.deepEqual(report.errors, []); assert.deepEqual(report.failedRequests, []); report.passed = true;
  } catch (e) { report.passed = false; report.error = e.stack || e.message; if (page) { report.debug = await page.evaluate(() => ({ panel: YsyjCtrl.gInst()._yjDt, stage: YsyjCtrl.gInst()._curIndex, result: YsyjCtrl.gInst()._rtDat })).catch(() => null); await page.screenshot({ path: path.join(output, 'failure.png') }).catch(() => {}); } }
  finally { try { await fs.writeFile(path.join(output, 'report.json'), JSON.stringify(report, (_, v) => typeof v === 'bigint' ? v.toString() : v, 2)); } finally { await browser.close(); } }
  console.log(JSON.stringify({ output, passed: report.passed, checks: report.checks, error: report.error })); if (!report.passed) process.exitCode = 1;
}
main().catch(e => { console.error(e); process.exitCode = 1; });
