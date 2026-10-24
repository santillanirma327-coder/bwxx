// Six actual main-team weapons, native strengthen and achievement submission, isolated DB only.
const assert = require('node:assert/strict'), fs = require('node:fs/promises'), path = require('node:path');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright-core');
async function main() {
  const { Db } = await import('../src/db/db.ts'), { Repo } = await import('../src/db/repo.ts');
  const { Player } = await import('../src/game/player.ts'), { createHero } = await import('../src/game/modules/hero.ts');
  const { addEquipItem, countItem } = await import('../src/game/services/item.ts');
  const { addByLabel, getByLabel } = await import('../src/game/services/wallet.ts');
  const { decode, ByteReader } = await import('../src/net/codec.ts');
  const stamp = Date.now(), root = path.resolve(__dirname, '../data/runtime-verification'), dbFile = path.join(root, 'game.db');
  const output = path.join(root, 'weapon-team-achievement-browser-' + stamp); await fs.mkdir(output, { recursive: true });
  const report = { account: 'weapon_team_native_' + stamp, checks: [], errors: [], failedRequests: [] };
  const db = new Db(dbFile);
  try {
    const repo = new Repo(db), a = repo.findOrCreateAccount({ account: report.account, zoneId: 1 });
    const p = new Player(repo, repo.createRole({ accountId: a.id, zoneId: 1, name: '六神兵' + String(stamp).slice(-4), lev: 160, career: 0, sex: 1, realm: 0, gold: 0 }));
    report.rid = p.rid;
    const heroes = [105010, 105020, 105030, 105050, 105060, 105130].map((base, i) => createHero(base, i + 1, 100, 6));
    p.set('hero', { heroes, next_id: 7, max_num: 100, buy_count: 0 });
    const config = JSON.parse(await fs.readFile(path.join(__dirname, '../data/config/config/hero_weapon_data.json')));
    for (const h of heroes) {
      const lev = h.id === 6 ? 4 : 5, item = addEquipItem(p, config.base_info[h.base_id].weapon_id, [{ type: 2, target: 0, value: lev, desc: '' }], lev);
      h.weapon_list = [{ id: item.id, base_id: item.base_id, pos: 1, lev, exattr: structuredClone(item.exattr) }];
    }
    p.set('formation', { pos: Object.fromEntries(heroes.map(h => [String(h.id), h.id])) });
    addByLabel(p, 'coin', 12000); assert.equal(p.flush(true), true);
  } finally { db.close(); }
  const state = () => { const d = new Db(dbFile); try { const repo = new Repo(d), p = new Player(repo, repo.getRole(report.rid)); return {
    coin: getByLabel(p, 'coin'), universal: countItem(p, 1000150), hero: repo.loadModule(report.rid, 'hero', {}), formation: repo.loadModule(report.rid, 'formation', {}), achieve: repo.loadModule(report.rid, 'achieve', {}),
  }; } finally { d.close(); } };
  const schemas = JSON.parse(await fs.readFile(path.join(__dirname, '../data/protocol/recv.json'))), packets = [];
  const browser = await chromium.launch({ channel: 'msedge', headless: true }), page = await browser.newPage({ viewport: { width: 900, height: 1000 } });
  page.on('pageerror', e => report.errors.push(e.stack || e.message));
  page.on('requestfailed', r => report.failedRequests.push({ url: r.url(), error: r.failure()?.errorText }));
  page.on('response', r => { if (r.status() >= 400) report.failedRequests.push({ url: r.url(), status: r.status() }); });
  page.on('websocket', ws => ws.on('framereceived', f => { if (typeof f.payload === 'string') return; const b = Buffer.from(f.payload), cmd = b.readUInt16LE(4); if (schemas[cmd]) packets.push({ cmd, data: decode(schemas[cmd], new ByteReader(b.subarray(6))) }); }));
  const wait = async (start, cmd, predicate = () => true) => { for (let n = 0; n < 400; n++) { const p = packets.slice(start).find(p => p.cmd === cmd && predicate(p.data)); if (p) return p.data; await page.waitForTimeout(50); } throw Error('Missing native response ' + cmd); };
  const native = async (cmd, fn, arg) => { const start = packets.length; await page.evaluate(fn, arg); return wait(start, cmd); };
  const ask = (cmd, data = {}) => native(cmd, ({ cmd, data }) => NetMgr.gInst().sendMsg(cmd, data), { cmd, data });
  const entry = (list, id) => list.achieve_list.find(r => r.id === id);
  const login = async () => {
    if (page.url() !== 'about:blank') await page.waitForLoadState('networkidle', { timeout: 25000 });
    await page.goto('http://127.0.0.1:19000/index.html'); await page.waitForFunction(() => globalThis.LoginCtrl?.gLoginCtrl?.m_sltPoy);
    await page.evaluate(a => LoginCtrl.gInst().startLogin(a), report.account); await page.waitForFunction(() => !!LoginCtrl.gInst().m_curSelectServerData);
    await page.evaluate(() => LoginCtrl.gInst().connectServer()); await page.waitForFunction(() => !!HeroCtrl.gInst().getHeroDataByHeroId(6) && HangupCtrl.gInst().m_curStageId > 0);
    await page.evaluate(() => ViewMgr.gInst().closeExceptPointView({ [ViewConst.mainUpUi]: true }));
  };
  try {
    await login(); assert.equal(entry(await ask(12501), 2901).status, 0);
    await page.evaluate(() => EmbattleCtrl.gInst().openEmbattle(EmbattleConst.embattleType.base));
    await page.waitForFunction(() => ViewMgr.gInst().getViewByName(ViewConst.embattleUi)?.m_initOver);
    assert.equal((await native(14010, () => ViewMgr.gInst().getViewByName(ViewConst.embattleUi).cp10.dispatchEventWith(egret.TouchEvent.TOUCH_TAP, true))).res, 1);
    assert.equal(entry(await ask(12501), 2901).status, 0);
    await page.evaluate(() => { ViewMgr.gInst().closeExceptPointView({ [ViewConst.mainUpUi]: true }); HeroCtrl.gInst().opHMainFun(HeroCtrl.gInst().getHeroDataByHeroId(6)); });
    await page.waitForFunction(() => HeroCtrl.gInst().curHDt?.id === 6);
    await page.evaluate(() => { const h = HeroCtrl.gInst().curHDt, item = BackpackCtrl.gInst().gItemData(h.weapon_list[0]); HeroCtrl.gInst().openShenBingStrengthenUi({ base_id: item.base_id, hero_id: h.id, itemShowData: { ...item, pos: 1 } }); });
    await page.waitForFunction(() => ViewMgr.gInst().getViewByName(ViewConst.shenBingStrengthenUi)?.listC?.length > 0);
    const start = packets.length;
    assert.equal((await native(20022, () => ViewMgr.gInst().getViewByName(ViewConst.shenBingStrengthenUi).cp8.dispatchEventWith(egret.TouchEvent.TOUCH_TAP, true))).res, 1);
    const pushed = await wait(start, 12501, r => entry(r, 2901)?.status === 1);
    assert.equal(entry(pushed, 2902).status, 0); assert.equal(state().coin, 0);
    report.checks.push('Six real main heroes, five level5 plus one level4: native sign-zero save stays incomplete; actual sixth upgrade costs12000 coin and automatically pushes 2901, next tier stays locked');
    await page.evaluate(() => { ViewMgr.gInst().closeExceptPointView({ [ViewConst.mainUpUi]: true }); AcvCtrl.gInst().openAcvAct(1); });
    await native(12501, () => AcvCtrl.gInst().send12501());
    await page.waitForFunction(() => {
      const p = ViewMgr.gInst().getViewByName(ViewConst.achieveActUi)?.m_pageGroup?.find(p => p instanceof AcvPage);
      if (!p?.itemList || p.itemList.numChildren < 2) return false;
      const index = p.itemCltn.source.findIndex(r => r.achieveId === 2901), stride = p.itemList.getChildAt(1).y - p.itemList.getChildAt(0).y;
      p.scroller.stopAnimation(); p.validateNow(); p.itemList.validateNow(); p.scroller.viewport.scrollV = index * stride;
      const r = Array.from({ length: p.itemList.numChildren }, (_, i) => p.itemList.getChildAt(i)).find(r => r.data?.achieveId === 2901);
      if (!r?.cp3?.visible) return false; const pt = r.cp3.localToGlobal(0, 0), top = p.scroller.localToGlobal(0, 0), end = p.scroller.localToGlobal(0, p.scroller.height);
      return pt.y >= top.y && pt.y + 30 <= end.y;
    });
    await page.evaluate(() => { const a = ViewMgr.gInst().getViewByName(ViewConst.aletNormalUi); if (a?.visible && /挂机收益/.test(a.contentLab?.text || a.descLab?.text || '')) a.onHide(); });
    await page.waitForTimeout(900); await page.screenshot({ path: path.join(output, '01-six-weapons-achievement.png') });
    assert.equal((await native(12503, () => { const p = ViewMgr.gInst().getViewByName(ViewConst.achieveActUi).m_pageGroup.find(p => p instanceof AcvPage); Array.from({ length: p.itemList.numChildren }, (_, i) => p.itemList.getChildAt(i)).find(r => r.data?.achieveId === 2901).cp3.dispatchEventWith(egret.TouchEvent.TOUCH_TAP, true); })).res, 1);
    assert.equal(state().coin, 100000); assert.equal(state().universal, 1);
    assert.equal((await ask(12503, { id: 2901 })).res, 0); assert.equal((await ask(12503, { id: 2902 })).res, 0);
    const durable = state(); await login(); assert.equal(entry(await ask(12501), 2901).status, 2); assert.deepEqual(state(), durable);
    report.checks.push('Actual2901 submission grants exactly100000coin and one universal weapon; duplicate/unmet tier refused, six weapons and exact reward survive cold login');
    assert.deepEqual(report.errors, []); assert.deepEqual(report.failedRequests, []); report.passed = true;
  } catch (error) { report.failure = error.stack || String(error); await page.screenshot({ path: path.join(output, 'failure.png') }); throw error; }
  finally { await browser.close(); await fs.writeFile(path.join(output, 'report.json'), JSON.stringify(report, null, 2)); console.log(JSON.stringify({ output, ...report }, null, 2)); }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
