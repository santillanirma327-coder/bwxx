// Isolated RuneModule acceptance: native composition, selector queries and whole-rune transfer.
const assert = require('node:assert/strict'), fs = require('node:fs/promises'), path = require('node:path');
const { chromium, settings } = require('./browserRuntime.cjs');
async function main() {
  const runtime = settings(); assert.ok(runtime.dbFile.replaceAll('\\', '/').includes('/runtime-verification/'));
  const { Db } = await import('../src/db/db.ts'), { Repo } = await import('../src/db/repo.ts'), { Player } = await import('../src/game/player.ts');
  const { createHero } = await import('../src/game/modules/hero.ts'), { addItem, countItem } = await import('../src/game/services/item.ts');
  const { decode, ByteReader } = await import('../src/net/codec.ts');
  const stamp = Date.now(), account = 'rune_lifecycle_' + stamp, output = path.join(runtime.outputRoot, 'rune-lifecycle-browser-' + stamp);
  await fs.mkdir(output, { recursive: true });
  const db = new Db(runtime.dbFile), repo = new Repo(db), a = repo.findOrCreateAccount({ account, zoneId: 1 });
  const player = new Player(repo, repo.createRole({ accountId: a.id, zoneId: 1, name: '符流' + String(stamp).slice(-5), lev: 175, career: 0, sex: 1, realm: 0, gold: 0 }));
  const heroes = [105010, 205010, 305010].map((id, i) => createHero(id, i + 1, 100, 10)); heroes.forEach(h => h.stage = 5);
  heroes[0].rune_id = 9004001; heroes[0].soul_list = [{ pos: 2, soul_base_id: 8110102 }];
  player.set('hero', { heroes, next_id: 4, max_num: 100, buy_count: 0 }); player.set('formation', { pos: { '1': 1, '2': 2 } });
  player.set('rune', { runes: [9004001], books: [] }); addItem(player, 9103001, 21); addItem(player, 8110301, 2); addItem(player, 8120301, 1);
  assert.equal(player.flush(true), true); db.close();
  const recv = JSON.parse(await fs.readFile(path.join(__dirname, '../data/protocol/recv.json')));
  const report = { account, rid: player.rid, origin: runtime.origin, isolatedFixture: true, checks: [], packets: [], errors: [], failedRequests: [] };
  const browser = await chromium.launch({ headless: true }); let page;
  const waitPacket = async (start, cmd, accept = () => true) => {
    for (let n = 0; n < 400; n++) { const p = report.packets.slice(start).find(p => p.cmd === cmd && accept(p.data)); if (p) return p.data; await page.waitForTimeout(50); }
    throw Error('Missing packet ' + cmd);
  };
  const saved = () => {
    const d = new Db(runtime.dbFile), r = new Repo(d), p = new Player(r, r.getRole(player.rid));
    try { return { heroes: p.get('hero', () => ({})).heroes.map(h => ({ id: h.id, rune: h.rune_id, souls: h.soul_list })),
      bag: [9103001, 8110102, 8110301, 8120301].map(id => countItem(p, id)), runes: [...p.get('rune', () => ({})).runes].sort((a, b) => a - b) }; }
    finally { d.close(); }
  };
  const nativeState = () => page.evaluate(() => ({ heroes: [1, 2, 3].map(id => { const h = HeroCtrl.gInst().getHeroDataByHeroId(id); return { id, rune: h.runeId, souls: h.runeHyLs }; }),
    bag: [9103001, 8110102, 8110301, 8120301].map(id => PropsCtrl.gInst().findGoodsNum(id)),
    runes: Object.keys(HeroCtrl.gInst()._nRuneAct).map(Number).sort((a, b) => a - b) }));
  const settle = async () => {
    const target = saved(); target.runes.sort((a, b) => a - b);
    await page.waitForFunction(target => {
      const c = HeroCtrl.gInst(); return target.heroes.every(h => { const v = c.getHeroDataByHeroId(h.id); return v?.runeId === h.rune && JSON.stringify(v.runeHyLs) === JSON.stringify(h.souls); }) &&
        target.bag.every((n, i) => PropsCtrl.gInst().findGoodsNum([9103001, 8110102, 8110301, 8120301][i]) === n) &&
        target.runes.every(id => c.gRuneJhStatus(id));
    }, target);
    assert.deepEqual(await nativeState(), target); return target;
  };
  const login = async () => {
    page = await browser.newPage({ viewport: { width: 900, height: 1000 } });
    page.on('pageerror', e => report.errors.push(e.stack || e.message));
    page.on('requestfailed', r => report.failedRequests.push({ url: r.url(), error: r.failure()?.errorText }));
    page.on('response', r => { if (r.status() >= 400) report.failedRequests.push({ url: r.url(), status: r.status() }); });
    page.on('websocket', ws => { report.ws = ws.url(); ws.on('framereceived', f => {
      if (typeof f.payload === 'string') return; const b = Buffer.from(f.payload), cmd = b.readUInt16LE(4);
      if ([17000, 17060, 20000, 20901, 20902, 20903, 20904, 20905, 20906, 20911, 20912, 20913].includes(cmd)) report.packets.push({ cmd, data: decode(recv[cmd], new ByteReader(b.subarray(6))) });
    }); });
    await page.goto(runtime.origin + '/index.html'); await page.waitForFunction(() => globalThis.LoginCtrl?.gLoginCtrl?.m_sltPoy);
    await page.evaluate(account => LoginCtrl.gInst().startLogin(account), account); await page.waitForFunction(() => !!LoginCtrl.gInst().m_curSelectServerData);
    await page.evaluate(() => LoginCtrl.gInst().connectServer()); await page.waitForFunction(() => !!RoleCtrl.gInst().getRoleInfo() && HangupCtrl.gInst().m_curStageId > 0);
    await page.evaluate(() => { ViewMgr.gInst().closeExceptPointView({ [ViewConst.mainUpUi]: true }); HeroCtrl.gInst().opHSysUi(0); });
    await page.waitForFunction(() => ViewMgr.gInst().getViewByName(ViewConst.heroSystemUi)?.visible);
    const start = report.packets.length; await page.evaluate(() => { HeroCtrl.gInst().sd20901(); HeroCtrl.gInst().sd20902(); });
    await waitPacket(start, 20901); assert.deepEqual((await waitPacket(start, 20902)).book_list, []); return settle();
  };
  const command = async (method, args, cmd, res = 1) => {
    const start = report.packets.length; await page.evaluate(({ method, args }) => HeroCtrl.gInst()[method](...args), { method, args });
    assert.equal((await waitPacket(start, cmd)).res, res); return settle();
  };
  const openHero = async id => {
    await page.evaluate(id => { HeroCtrl.gInst().closeHeroChoiceSilkUi(); HeroCtrl.gInst().opHMainFun(HeroCtrl.gInst().getHeroDataByHeroId(id)); }, id);
    await page.waitForFunction(id => ViewMgr.gInst().getViewByName(ViewConst.heroMainUi)?.pageG && HeroCtrl.gInst().curHDt?.id === id, id);
    await page.evaluate(() => ViewMgr.gInst().getViewByName(ViewConst.heroMainUi).selectTab('runeui'));
    await page.waitForFunction(id => ViewMgr.gInst().getViewByName(ViewConst.heroMainUi)?.pageG?.runeui?.hdt?.id === id, id);
  };
  const selector = async (kind, slot, tab) => {
    const start = report.packets.length;
    await page.evaluate(({ kind, slot }) => HeroCtrl.gInst().openHeroChoiceSilkUi(HeroCtrl.gInst().curHDt, slot, HeroConst.ICType[kind]), { kind, slot });
    await page.waitForFunction(() => ViewMgr.gInst().getViewByName(ViewConst.heroChoiceSilkUi)?.lsction);
    if (tab) await page.evaluate(tab => ViewMgr.gInst().getViewByName(ViewConst.heroChoiceSilkUi).tabList[tab].backFun(tab), tab);
    const payload = await waitPacket(start, kind === 'rune' ? 20911 : 20912, p => kind !== 'rune' || p.page === tab);
    await page.waitForFunction(tab => ViewMgr.gInst().getViewByName(ViewConst.heroChoiceSilkUi)?.cur_index === tab, tab);
    await page.waitForTimeout(100); return payload;
  };
  const choose = async (baseId, owner, cmd) => {
    await page.waitForFunction(({ baseId, owner }) => {
      const v = ViewMgr.gInst().getViewByName(ViewConst.heroChoiceSilkUi), i = v.lsction.source.findIndex(r => r.silk_base_id === baseId && r.hero_id === owner);
      return i >= 0 && v.cp5.getVirtualElementAt(i)?.data?.silk_base_id === baseId;
    }, { baseId, owner });
    const start = report.packets.length;
    await page.evaluate(({ baseId, owner }) => { const v = ViewMgr.gInst().getViewByName(ViewConst.heroChoiceSilkUi), i = v.lsction.source.findIndex(r => r.silk_base_id === baseId && r.hero_id === owner);
      v.cp5.getVirtualElementAt(i).btn.dispatchEventWith(egret.TouchEvent.TOUCH_TAP, true); }, { baseId, owner });
    assert.equal((await waitPacket(start, cmd)).res, 1); return settle();
  };
  try {
    report.before = await login(); assert.equal(new URL(report.ws).port, process.env.WS_PORT || '19011');
    await page.evaluate(() => HeroCtrl.gInst().sRuneCom());
    await page.waitForFunction(() => ViewMgr.gInst().getViewByName(ViewConst.hRuneCom)?._comCltn?.source?.some(r => r.id === 9003001 && r.chips === 21 && !r.isAct));
    await page.waitForFunction(() => ViewMgr.gInst().getViewByName(ViewConst.hRuneCom)?.cp2?.getVirtualElementAt(0)?.data?.id === 9003001);
    await page.screenshot({ path: path.join(output, '01-compose-ready.png') }); let start = report.packets.length;
    await page.evaluate(() => ViewMgr.gInst().getViewByName(ViewConst.hRuneCom).cp2.getVirtualElementAt(0).cp4.dispatchEventWith(egret.TouchEvent.TOUCH_TAP, true));
    assert.equal((await waitPacket(start, 17060)).res, 1); report.composed = await settle(); assert.equal(report.composed.bag[0], 1);
    await page.waitForFunction(() => { const v = ViewMgr.gInst().getViewByName(ViewConst.hRuneSuc);
      return v?.visible && v.isLtEnd && v.cp4?.text === '庶兽符' && !!v.cp2?.texture; });
    report.successView = await page.evaluate(() => { const v = ViewMgr.gInst().getViewByName(ViewConst.hRuneSuc); return { name: v.cp4.text, loaded: !!v.cp2.texture, animationFinished: v.isLtEnd }; });
    await page.waitForTimeout(150); await page.screenshot({ path: path.join(output, '02-composed.png') });
    await page.evaluate(() => HeroCtrl.gInst().closeView(ViewConst.hRuneSuc));
    report.compositionRow = await page.evaluate(() => ViewMgr.gInst().getViewByName(ViewConst.hRuneCom)._comCltn.source.find(r => r.id === 9003001));
    assert.equal(report.compositionRow.chips, 1, 'Native composition list must display remaining chips');
    assert.deepEqual(await command('sd17060', [9003001], 17060, 0), report.composed);
    report.checks.push('Actual native rune compose button spends exactly 20 chips, updates remaining count and rejects replay');
    await page.evaluate(() => HeroCtrl.gInst().closeView(ViewConst.hRuneCom)); await openHero(2);
    report.unworn = await selector('rune', 0, 0); assert.ok(report.unworn.rune_list.some(r => r.base_id === 9003001 && r.hero_id === 0));
    await choose(9003001, 0, 20903); await command('sd20905', [2, 8110301, 2], 20905);
    await openHero(2); report.worn = await selector('rune', 0, 1); assert.ok(report.worn.rune_list.some(r => r.hero_id === 1 && r.soul_list[0]?.soul_base_id === 8110102));
    await page.screenshot({ path: path.join(output, '03-transfer-choice.png') }); report.moved = await choose(9004001, 1, 20904);
    assert.deepEqual(report.moved.heroes.slice(0, 2), [{ id: 1, rune: 0, souls: [] }, { id: 2, rune: 9004001, souls: [{ pos: 2, soul_base_id: 8110102 }] }]);
    assert.equal(report.moved.bag[2], 2); assert.deepEqual(await command('sd20904', [1, 2], 20904, 0), report.moved);
    report.checks.push('Actual worn-rune selector transfers the source rune and souls, refunds the target soul once and rejects replay');
    await command('sd20903', [9003001, 3], 20903); await command('sd20905', [3, 8110301, 2], 20905); await openHero(2);
    report.soulCandidates = await selector('hy', 1, 1);
    assert.ok(report.soulCandidates.soul_list.some(s => s.hero_id === 3 && s.base_id === 8110301));
    assert.ok(report.soulCandidates.soul_list.every(s => s.hero_id > 0 && s.hero_id !== 2 && s.pos > 0), 'Worn soul tab must not turn bag souls into invalid hero-zero snatch actions');
    await page.screenshot({ path: path.join(output, '04-soul-choice.png') }); report.snatched = await choose(8110301, 3, 20913);
    assert.equal(report.snatched.heroes[2].souls.length, 0); assert.equal(report.snatched.heroes[1].souls.length, 2);
    report.checks.push('Native worn-soul candidates point only to other equipped heroes and the actual selector button snatches successfully');
    const stable = saved(); await page.close(); report.cold = await login(); assert.deepEqual(report.cold, stable);
    await openHero(2); await page.waitForTimeout(300); await page.screenshot({ path: path.join(output, '05-cold-equipped.png') });
    assert.deepEqual((await command('sd20906', [2], 20906)).heroes[1], { id: 2, rune: 0, souls: [] });
    const removed = saved(); assert.deepEqual(await command('sd20906', [2], 20906), removed);
    await page.close(); assert.deepEqual(await login(), removed);
    report.checks.push('Cold login preserves all rune owners and souls; manual take-off and replay return each soul once and persist');
    assert.deepEqual(report.errors, []); assert.deepEqual(report.failedRequests, []); report.passed = true;
  } catch (e) {
    report.passed = false; report.error = e.stack || e.message;
    if (page) { report.debug = await page.evaluate(() => { const v = ViewMgr.gInst().getViewByName(ViewConst.heroChoiceSilkUi); return { currentHero: HeroCtrl.gInst().curHDt?.id, tab: v?.cur_index, candidates: v?.lsction?.source }; }).catch(() => null); await page.screenshot({ path: path.join(output, 'failure.png') }).catch(() => {}); }
  } finally {
    try { await fs.writeFile(path.join(output, 'report.json'), JSON.stringify(report, (_, v) => typeof v === 'bigint' ? v.toString() : v, 2)); }
    finally { await browser.close(); }
  }
  console.log(JSON.stringify({ output, passed: report.passed, checks: report.checks, error: report.error })); if (!report.passed) process.exitCode = 1;
}
main().catch(e => { console.error(e); process.exitCode = 1; });
