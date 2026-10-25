// Run against an isolated service with the audited RuneModule enabled (including main).
const assert = require('node:assert/strict'), fs = require('node:fs/promises'), path = require('node:path');
const { chromium, settings } = require('./browserRuntime.cjs');
async function main() {
  const equipBoundary = process.argv.includes('--equip-boundary');
  const runtime = settings(); assert.ok(runtime.dbFile.replaceAll('\\', '/').includes('/runtime-verification/'));
  const { Db } = await import('../src/db/db.ts'), { Repo } = await import('../src/db/repo.ts'), { Player } = await import('../src/game/player.ts');
  const { createHero } = await import('../src/game/modules/hero.ts'), { addItem, countItem } = await import('../src/game/services/item.ts');
  const { decode, ByteReader } = await import('../src/net/codec.ts');
  const stamp = Date.now(), account = 'rune_materials_' + stamp, output = path.join(runtime.outputRoot, 'rune-materials-browser-' + stamp);
  await fs.mkdir(output, { recursive: true });
  const db = new Db(runtime.dbFile), repo = new Repo(db), a = repo.findOrCreateAccount({ account, zoneId: 1 });
  const player = new Player(repo, repo.createRole({ accountId: a.id, zoneId: 1, name: '守恒' + String(stamp).slice(-5), lev: equipBoundary ? 174 : 220, career: 0, sex: 1, realm: 0, gold: 0 }));
  const heroes = [105010, 205010].map((id, i) => createHero(id, i + 1, 100, 10));
  heroes.forEach(h => h.stage = 5); heroes[0].rune_id = 9003001; heroes[1].rune_id = 9004001;
  if (equipBoundary) heroes[0].star = 9;
  heroes[0].soul_list = [{ pos: 2, soul_base_id: 8110102 }]; heroes[1].soul_list = [{ pos: 2, soul_base_id: 8110301 }];
  player.set('hero', { heroes, next_id: 3, max_num: 100, buy_count: 0 }); player.set('formation', { pos: { '1': 1 } });
  player.set('rune', { runes: [9003001, 9004001], books: [] }); addItem(player, 8110101, 1); addItem(player, 8110102, 3);
  assert.equal(player.flush(true), true); db.close();
  const recv = JSON.parse(await fs.readFile(path.join(__dirname, '../data/protocol/recv.json')));
  const report = { account, origin: runtime.origin, isolatedFixture: true, equipBoundary, checks: [], packets: [], errors: [], failedRequests: [] };
  const browser = await chromium.launch({ headless: true }); let page;
  const waitPacket = async (start, cmd) => {
    for (let n = 0; n < 400; n++) { const p = report.packets.slice(start).find(p => p.cmd === cmd); if (p) return p.data; await page.waitForTimeout(50); }
    throw Error('Missing packet ' + cmd);
  };
  const saved = () => {
    const d = new Db(runtime.dbFile), r = new Repo(d), p = new Player(r, r.getRole(player.rid));
    try { return { souls: p.get('hero', () => ({})).heroes.map(h => h.soul_list), bag: [8110101, 8110102, 8110103, 8110301].map(id => countItem(p, id)) }; }
    finally { d.close(); }
  };
  const nativeState = async () => {
    const start = report.packets.length; await page.evaluate(() => HeroCtrl.gInst().send20000());
    const packet = await waitPacket(start, 20000);
    await page.waitForFunction(list => list.every(h => JSON.stringify(HeroCtrl.gInst().heroScmdDt[h.id]?.runeHyLs) === JSON.stringify(h.soul_list)), packet.list);
    return { souls: packet.list.sort((a, b) => a.id - b.id).map(h => h.soul_list), bag: await page.evaluate(() => [8110101, 8110102, 8110103, 8110301].map(id => PropsCtrl.gInst().findGoodsNum(id))) };
  };
  const login = async () => {
    page = await browser.newPage({ viewport: { width: 900, height: 1000 } });
    page.on('pageerror', e => report.errors.push(e.stack || e.message));
    page.on('requestfailed', r => report.failedRequests.push({ url: r.url(), error: r.failure()?.errorText }));
    page.on('response', r => { if (r.status() >= 400) report.failedRequests.push({ url: r.url(), status: r.status() }); });
    page.on('websocket', ws => { report.ws = ws.url(); ws.on('framereceived', f => {
      if (typeof f.payload === 'string') return; const b = Buffer.from(f.payload), cmd = b.readUInt16LE(4);
      if ([17061, 20000, 20901, 20903, 20904, 20905, 20907, 20909, 20913].includes(cmd)) report.packets.push({ cmd, data: decode(recv[cmd], new ByteReader(b.subarray(6))) });
    }); });
    await page.goto(runtime.origin + '/index.html'); await page.waitForFunction(() => globalThis.LoginCtrl?.gLoginCtrl?.m_sltPoy);
    await page.evaluate(account => LoginCtrl.gInst().startLogin(account), account); await page.waitForFunction(() => !!LoginCtrl.gInst().m_curSelectServerData);
    await page.evaluate(() => LoginCtrl.gInst().connectServer()); await page.waitForFunction(() => !!RoleCtrl.gInst().getRoleInfo() && HangupCtrl.gInst().m_curStageId > 0);
    await page.evaluate(() => { ViewMgr.gInst().closeExceptPointView({ [ViewConst.mainUpUi]: true }); HeroCtrl.gInst().opHSysUi(0); });
    await page.waitForFunction(() => ViewMgr.gInst().getViewByName(ViewConst.heroSystemUi)?.visible);
    const start = report.packets.length; await page.evaluate(() => HeroCtrl.gInst().sd20901()); await waitPacket(start, 20901);
    return nativeState();
  };
  const command = async (method, args, cmd, res = 1) => {
    const start = report.packets.length; await page.evaluate(({ method, args }) => HeroCtrl.gInst()[method](...args), { method, args });
    assert.equal((await waitPacket(start, cmd)).res, res); await page.waitForTimeout(100); return nativeState();
  };
  try {
    report.before = await login(); assert.equal(new URL(report.ws).port, process.env.WS_PORT || '19011'); assert.deepEqual(report.before, saved());
    if (equipBoundary) {
      const refuse = async () => {
        await page.evaluate(() => { HeroCtrl.gInst().hyComPos = 2; });
        for (const [method, args, cmd] of [
          ['sd20903', [9004001, 1], 20903], ['sd20904', [2, 1], 20904], ['sd20905', [1, 8110101, 2], 20905],
          ['sd20909', [1], 20909], ['sd20913', [2, 2, 1, 2], 20913], ['sd17061', [1, 8110103, 0], 17061],
        ]) assert.deepEqual(await command(method, args, cmd, 0), report.before);
        assert.deepEqual(saved(), report.before);
      };
      const setOfflineTarget = async (star) => {
        await page.close(); await new Promise(resolve => setTimeout(resolve, 250));
        const d = new Db(runtime.dbFile), r = new Repo(d), p = new Player(r, r.getRole(player.rid));
        try {
          p.updateRole({ lev: 175 }); const h = p.get('hero', () => ({})); h.heroes.find(h => h.id === 1).star = star;
          p.markDirty('hero'); assert.equal(p.flush(true), true);
        } finally { d.close(); }
        assert.deepEqual(await login(), report.before);
      };
      await refuse(); report.checks.push('Six native mutation requests at role level 174 refuse without changing equipped souls or inventory');
      await setOfflineTarget(9);
      assert.equal(await page.evaluate(() => HeroCtrl.gInst().gBfLock(HeroCtrl.gInst().getHeroDataByHeroId(1).star)), true);
      await refuse(); report.checks.push('At role level 175 the same six requests still refuse a nine-star legacy target');
      await setOfflineTarget(10);
      assert.equal(await page.evaluate(() => HeroCtrl.gInst().gBfLock(HeroCtrl.gInst().getHeroDataByHeroId(1).star)), false);
    }
    await page.evaluate(() => HeroCtrl.gInst().opHyCombUi(8110102, 1, 2, false));
    await page.waitForFunction(() => ViewMgr.gInst().getViewByName(ViewConst.hHyCombUi)?.info?.tHyDt?.baseid === 8110103);
    await page.evaluate(() => HeroCtrl.gInst().cQk(true));
    await page.waitForFunction(() => ViewMgr.gInst().getViewByName(ViewConst.hHyCombUi)?.info?.isSelect === true);
    report.cost = await page.evaluate(() => ViewMgr.gInst().getViewByName(ViewConst.hHyCombUi).info.costLs);
    await page.waitForTimeout(300); await page.screenshot({ path: path.join(output, '01-quick-compose-cost.png') });
    const start = report.packets.length;
    await page.evaluate(() => ViewMgr.gInst().getViewByName(ViewConst.hHyCombUi).cp10.dispatchEventWith(egret.TouchEvent.TOUCH_TAP, true));
    assert.equal((await waitPacket(start, 17061)).res, 1);
    await page.waitForFunction(() => ViewMgr.gInst().getViewByName(ViewConst.hHyCombUi)?.info?.cHyDt?.baseid === 8110103);
    report.quick = await nativeState(); assert.deepEqual(report.quick.bag, [1, 2, 0, 0]); assert.deepEqual(report.quick, saved());
    assert.deepEqual(report.quick.souls[0], [{ pos: 2, soul_base_id: 8110103 }]);
    report.nextCost = await page.evaluate(() => ViewMgr.gInst().getViewByName(ViewConst.hHyCombUi).info.costLs.map(c =>
      ({ baseId: c.bdt.base_id, shown: c.num, actual: PropsCtrl.gInst().findGoodsNum(c.bdt.base_id), cost: c.costNum })));
    assert.ok(report.nextCost.length > 0); for (const cost of report.nextCost) assert.equal(cost.shown, cost.actual, 'Next cost panel must use committed inventory');
    await page.waitForTimeout(300); await page.screenshot({ path: path.join(output, '02-quick-compose-result.png') });
    report.checks.push('Actual native quick-compose button consumes one equipped and one bag level-2 soul, leaving the spare level-1 soul');
    await page.evaluate(() => HeroCtrl.gInst().cHyCbUi());
    await page.evaluate(() => { HeroCtrl.gInst().hyComPos = 2; });
    report.replace = await command('sd17061', [2, 8110103, 0], 17061);
    assert.deepEqual(report.replace.bag, [1, 0, 0, 1]); assert.deepEqual(report.replace, saved());
    assert.deepEqual(report.replace.souls, Array(2).fill([{ pos: 2, soul_base_id: 8110103 }]));
    report.checks.push('Native ordinary composition consumes two direct materials and durably returns the different old slot soul');
    await page.evaluate(() => HeroCtrl.gInst().cHyCbUi());
    report.snatch = await command('sd20913', [1, 2, 2, 2], 20913); assert.deepEqual(report.snatch.bag, [1, 0, 1, 1]);
    assert.deepEqual(report.snatch.souls, [[], [{ pos: 2, soul_base_id: 8110103 }]]); assert.deepEqual(report.snatch, saved());
    assert.deepEqual(await command('sd20913', [1, 2, 2, 2], 20913, 0), report.snatch);
    assert.deepEqual(await command('sd20913', [2, 2, 2, 2], 20913, 0), report.snatch);
    report.checks.push('Native cross-hero snatch returns the previous target soul once; replay and self-snatch cannot mint items');
    const stable = saved(); await page.close(); report.cold = await login(); assert.deepEqual(report.cold, stable);
    report.checks.push('Both heroes and exact inventory survive a cold page login');
    report.removed = await command('sd20907', [2, 2], 20907); assert.deepEqual(report.removed.bag, [1, 0, 2, 1]);
    assert.deepEqual(report.removed.souls, [[], []]); assert.deepEqual(report.removed, saved());
    assert.deepEqual(await command('sd20907', [2, 2], 20907), report.removed);
    await page.close(); assert.deepEqual(await login(), report.removed);
    report.checks.push('Unload returns the last equipped soul once, with a second cold login retaining all materials');
    assert.deepEqual(report.errors, []); assert.deepEqual(report.failedRequests, []); report.passed = true;
  } catch (e) {
    report.passed = false; report.error = e.stack || e.message;
    if (page) await page.screenshot({ path: path.join(output, 'failure.png') }).catch(() => {});
  } finally {
    try { await fs.writeFile(path.join(output, 'report.json'), JSON.stringify(report, (_, v) => typeof v === 'bigint' ? v.toString() : v, 2)); }
    finally { await browser.close(); }
  }
  console.log(JSON.stringify({ output, passed: report.passed, checks: report.checks, error: report.error })); if (!report.passed) process.exitCode = 1;
}
main().catch(e => { console.error(e); process.exitCode = 1; });
