// Isolated fixture, actual native awakening material selection and achievement claim.
const assert = require('node:assert/strict'), fs = require('node:fs/promises'), path = require('node:path');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright-core');
async function main() {
  const { Db } = await import('../src/db/db.ts'), { Repo } = await import('../src/db/repo.ts');
  const { Player } = await import('../src/game/player.ts'), { createHero } = await import('../src/game/modules/hero.ts');
  const { addItem, countItem } = await import('../src/game/services/item.ts');
  const { decode, ByteReader } = await import('../src/net/codec.ts');
  const root = path.resolve(__dirname, '../data/runtime-verification'), stamp = Date.now(), dbFile = path.join(root, 'game.db');
  const output = path.join(root, 'awakening-achievement-browser-' + stamp); await fs.mkdir(output, { recursive: true });
  const json = v => JSON.stringify(v, (_, v) => typeof v === 'bigint' ? String(v) : v, 2);
  const report = { isolatedFixture: true, account: 'awakening_achievement_' + stamp, checks: [], errors: [], failedRequests: [] };
  const withRepo = fn => { const db = new Db(dbFile); try { return fn(new Repo(db)); } finally { db.close(); } };
  const rid = withRepo(repo => {
    const a = repo.findOrCreateAccount({ account: report.account, zoneId: 1 });
    const p = new Player(repo, repo.createRole({ accountId: a.id, zoneId: 1, name: '觉醒' + String(stamp).slice(-6), lev: 110, career: 0, sex: 1, realm: 0, gold: 0 }));
    p.set('hero', { heroes: [createHero(105010, 1, 1, 10), createHero(105010, 2, 1, 6), createHero(105020, 3, 1, 9)], next_id: 4, max_num: 100, buy_count: 0 });
    p.set('formation', { pos: { '3': 1 } }); addItem(p, 1000050, 20000); assert.equal(p.flush(true), true); return p.rid;
  }); report.rid = rid;
  const state = () => withRepo(repo => { const p = new Player(repo, repo.getRole(rid)); return {
    heroes: repo.loadModule(rid, 'hero', {}), progress: repo.loadModule(rid, 'achievementProgress', {}),
    achieve: repo.loadModule(rid, 'achieve', {}), handbook: repo.loadModule(rid, 'heroHandbook', {}),
    pills: countItem(p, 1000050), reward: countItem(p, 5013020),
  }; });
  const schemas = JSON.parse(await fs.readFile(path.join(__dirname, '../data/protocol/recv.json'))), packets = [];
  const browser = await chromium.launch({ channel: 'msedge', headless: true, args: ['--disable-background-timer-throttling', '--disable-renderer-backgrounding'] });
  const page = await browser.newPage({ viewport: { width: 900, height: 1000 } });
  page.on('pageerror', e => report.errors.push(e.stack || e.message));
  page.on('requestfailed', r => report.failedRequests.push({ url: r.url(), error: r.failure()?.errorText }));
  page.on('response', r => { if (r.status() >= 400) report.failedRequests.push({ url: r.url(), status: r.status() }); });
  page.on('websocket', ws => ws.on('framereceived', f => { if (typeof f.payload === 'string') return; const b = Buffer.from(f.payload), cmd = b.readUInt16LE(4);
    if (schemas[cmd]) packets.push({ cmd, data: decode(schemas[cmd], new ByteReader(b.subarray(6))) }); }));
  const wait = async (start, cmd) => { const end = Date.now() + 25000; while (Date.now() < end) { const p = packets.slice(start).find(p => p.cmd === cmd); if (p) return p.data; await page.waitForTimeout(50); } throw Error('Missing packet ' + cmd); };
  const native = async (cmd, fn, arg) => { const start = packets.length; await page.evaluate(fn, arg); return wait(start, cmd); };
  const ask = (cmd, data = {}) => native(cmd, ({ cmd, data }) => NetMgr.gInst().sendMsg(cmd, data), { cmd, data });
  const clean = () => page.evaluate(() => ViewMgr.gInst().closeExceptPointView({ [ViewConst.mainUpUi]: true }));
  const entry = (list, id) => list.achieve_list.find(r => r.id === id);
  const login = async () => {
    await page.goto('http://127.0.0.1:19000/index.html'); await page.waitForFunction(() => globalThis.LoginCtrl?.gLoginCtrl?.m_sltPoy);
    await page.evaluate(a => LoginCtrl.gInst().startLogin(a), report.account); await page.waitForFunction(() => !!LoginCtrl.gInst().m_curSelectServerData);
    await page.evaluate(() => LoginCtrl.gInst().connectServer()); await page.waitForFunction(() => !!RoleCtrl.gInst().getRoleInfo() && HangupCtrl.gInst().m_curStageId > 0);
    await page.waitForTimeout(700); await clean();
  };
  try {
    await login(); assert.equal(entry(await ask(12501), 4901).status, 0);
    await page.evaluate(() => HeroCtrl.gInst().opHMainFun(HeroCtrl.gInst().getHeroDataByHeroId(1)));
    await page.waitForFunction(() => ViewMgr.gInst().getViewByName(ViewConst.heroMainUi)?.m_data?.id === 1);
    await page.waitForTimeout(3000);
    await page.evaluate(() => ViewMgr.gInst().getViewByName(ViewConst.heroMainUi).selectTab('herogodui'));
    await page.waitForFunction(() => Object.values(ViewMgr.gInst().getViewByName(ViewConst.heroMainUi).pageG).find(p => p instanceof HeroGodUi)?.itemList?.length === 2);
    for (const index of [0, 1]) {
      await page.evaluate(index => {
        const p = Object.values(ViewMgr.gInst().getViewByName(ViewConst.heroMainUi).pageG).find(p => p instanceof HeroGodUi);
        p.itemList[index].m_itemView.getChildByName('itemGroup').getChildByName('upGroup').dispatchEventWith(egret.TouchEvent.TOUCH_TAP, true);
      }, index);
      await page.waitForFunction(index => {
        const v = ViewMgr.gInst().getViewByName(ViewConst.heroChoiceUi);
        return v?.visible && v.data?.nodeData?.listIndex === index;
      }, index);
      await page.evaluate(() => ViewMgr.gInst().getViewByName(ViewConst.heroChoiceUi).cp2.dispatchEventWith(egret.TouchEvent.TOUCH_TAP, true));
      await page.waitForFunction(() => HeroCtrl.gInst().cCiceUiCNum === 1);
      await page.evaluate(() => ViewMgr.gInst().getViewByName(ViewConst.heroChoiceUi).cp1.dispatchEventWith(egret.TouchEvent.TOUCH_TAP, true));
      await page.waitForTimeout(400);
      report.materialSelections ??= [];
      report.materialSelections.push(await page.evaluate(() => ({ first: [...HeroCtrl.gInst().saveCLs1], second: [...HeroCtrl.gInst().saveCLs2] })));
    }
    assert.deepEqual(await page.evaluate(() => ({ first: HeroCtrl.gInst().saveCLs1, second: HeroCtrl.gInst().saveCLs2 })), { first: [2], second: [3] });
    await page.screenshot({ path: path.join(output, '01-native-materials.png') });
    const start = packets.length;
    const wakeResult = await native(20015, () => Object.values(ViewMgr.gInst().getViewByName(ViewConst.heroMainUi).pageG).find(p => p instanceof HeroGodUi).btn.dispatchEventWith(egret.TouchEvent.TOUCH_TAP, true));
    assert.equal(wakeResult.res, 1, wakeResult.msg);
    assert.equal(entry(await wait(start, 12501), 4901).status, 1);
    await page.waitForFunction(() => HeroCtrl.gInst().getHeroDataByHeroId(1)?.wakeLev === 1);
    const awakened = state(); assert.equal(awakened.pills, 0); assert.equal(awakened.heroes.heroes.length, 1);
    assert.equal(awakened.heroes.heroes[0].wake_lev, 1); assert.equal(awakened.progress.heroWakes['1'], 1);
    assert.ok(awakened.handbook.wake_list.some(h => h.base_id === 105010 && h.lev === 1));
    report.checks.push('Actual native awakening tab, two material slots, auto-select and confirm consume exactly real 6/9-star heroes and 20000 pills; tier1 achievement pushes only after durable success and handbook lights');
    await page.waitForTimeout(1000); await clean(); await page.evaluate(() => AcvCtrl.gInst().openAcvAct(1));
    await native(12501, () => AcvCtrl.gInst().send12501()); await page.waitForTimeout(1000);
    await page.waitForFunction(() => {
      const p = ViewMgr.gInst().getViewByName(ViewConst.achieveActUi)?.m_pageGroup?.find(p => p instanceof AcvPage);
      if (!p?.itemList || p.itemList.numChildren < 2) return false;
      const index = p.itemCltn.source.findIndex(r => r.achieveId === 4901), stride = p.itemList.getChildAt(1).y - p.itemList.getChildAt(0).y;
      p.scroller.stopAnimation(); p.validateNow(); p.itemList.validateNow(); p.scroller.viewport.scrollV = index * stride;
      const r = Array.from({ length: p.itemList.numChildren }, (_, i) => p.itemList.getChildAt(i)).find(r => r.data?.achieveId === 4901);
      if (!r?.cp3?.visible) return false; const pt = r.cp3.localToGlobal(0, 0), top = p.scroller.localToGlobal(0, 0), end = p.scroller.localToGlobal(0, p.scroller.height);
      return pt.y >= top.y && pt.y + 30 <= end.y;
    });
    await page.screenshot({ path: path.join(output, '02-tier-one-achievement.png') });
    assert.equal((await native(12503, () => {
      const p = ViewMgr.gInst().getViewByName(ViewConst.achieveActUi).m_pageGroup.find(p => p instanceof AcvPage);
      Array.from({ length: p.itemList.numChildren }, (_, i) => p.itemList.getChildAt(i)).find(r => r.data?.achieveId === 4901).cp3.dispatchEventWith(egret.TouchEvent.TOUCH_TAP, true);
    })).res, 1);
    assert.equal(state().reward, 1); assert.equal((await native(12503, () => AcvCtrl.gInst().send12503(4901))).res, 0);
    const durable = state(); await login(); const final = await ask(12501);
    assert.equal(entry(final, 4901).status, 2); for (const id of [4902, 4903, 4904, 4905, 4906]) assert.equal(entry(final, id).status, 0);
    assert.deepEqual(state(), durable); report.checks.push('Real achievement button grants exactly configured 5013020 once; cold login preserves hero, removed materials, handbook, observation and claimed reward; unsupported tiers2..5 stay locked');
    assert.deepEqual(report.errors, []); assert.deepEqual(report.failedRequests, []); report.passed = true;
  } catch (error) { report.passed = false; report.failure = error.stack || String(error); report.tail = packets.slice(-15).map(p => ({ cmd: p.cmd, res: p.data.res, msg: p.data.msg })); process.exitCode = 1; await page.screenshot({ path: path.join(output, 'failure.png') }).catch(() => {});
  } finally { await fs.writeFile(path.join(output, 'report.json'), json(report)); await fs.writeFile(path.join(output, 'packets.json'), json(packets)); await browser.close(); console.log(json({ output, ...report })); }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
