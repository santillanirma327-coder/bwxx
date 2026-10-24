const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright-core');

async function main() {
  const { Db } = await import('../src/db/db.ts');
  const { Repo } = await import('../src/db/repo.ts');
  const { Player } = await import('../src/game/player.ts');
  const { createHero } = await import('../src/game/modules/hero.ts');
  const { decode, ByteReader } = await import('../src/net/codec.ts');
  const stamp = Date.now(), root = path.resolve(__dirname, '../data/runtime-verification');
  const output = path.join(root, 'hero-handbook-browser-' + stamp);
  await fs.mkdir(output, { recursive: true });
  const db = new Db(path.join(root, 'game.db')), repo = new Repo(db);
  const account = 'hero_handbook_native_' + stamp;
  const a = repo.findOrCreateAccount({ account, zoneId: 1 });
  const player = new Player(repo, repo.createRole({ accountId: a.id, zoneId: 1, name: '图鉴' + String(stamp).slice(-5), lev: 200, career: 0, sex: 1, realm: 0, gold: 0 }));
  player.set('hero', { heroes: [createHero(105010, 1, 100, 5)], next_id: 2, max_num: 100, buy_count: 0 });
  player.set('formation', { pos: { '6': 1 } });
  player.flush(true);
  const lowAccount = 'hero_handbook_low_' + stamp;
  const lowA = repo.findOrCreateAccount({ account: lowAccount, zoneId: 1 });
  const low = new Player(repo, repo.createRole({ accountId: lowA.id, zoneId: 1, name: '图鉴低' + String(stamp).slice(-4), lev: 109, career: 0, sex: 1, realm: 0, gold: 0 }));
  low.set('hero', { heroes: [], next_id: 1, max_num: 100, buy_count: 0 }); low.flush(true);
  db.close();
  const report = { isolatedFixture: true, account, rid: player.rid, checks: [], errors: [], failedRequests: [], packets: [] };
  const recv = JSON.parse(await fs.readFile(path.join(__dirname, '../data/protocol/recv.json')));
  const browser = await chromium.launch({ channel: 'msedge', headless: true });
  const page = await browser.newPage({ viewport: { width: 900, height: 1000 } });
  page.on('pageerror', e => report.errors.push(e.stack || e.message));
  page.on('requestfailed', r => report.failedRequests.push(r.url()));
  page.on('response', r => { if (r.status() >= 400) report.failedRequests.push(r.url()); });
  page.on('websocket', ws => ws.on('framereceived', f => {
    if (typeof f.payload === 'string') return;
    const b = Buffer.from(f.payload), cmd = b.readUInt16LE(4);
    if ([20013, 12801, 10110].includes(cmd)) report.packets.push({ cmd, data: decode(recv[cmd], new ByteReader(b.subarray(6))) });
  }));
  const waitPacket = async (start, cmd) => {
    const end = Date.now() + 20000;
    while (Date.now() < end) {
      const packet = report.packets.slice(start).find(p => p.cmd === cmd);
      if (packet) return packet.data;
      await page.waitForTimeout(30);
    }
    throw Error('Missing native handbook response ' + cmd);
  };
  const login = async account => {
    await page.goto('http://127.0.0.1:19000/index.html');
    await page.waitForFunction(() => globalThis.LoginCtrl?.gLoginCtrl?.m_sltPoy);
    await page.evaluate(account => LoginCtrl.gInst().startLogin(account), account);
    await page.waitForFunction(() => !!LoginCtrl.gInst().m_curSelectServerData);
    await page.evaluate(() => LoginCtrl.gInst().connectServer());
    await page.waitForFunction(() => !!RoleCtrl.gInst().getRoleInfo() && HangupCtrl.gInst().m_curStageId > 0);
    await page.waitForTimeout(700);
    await page.evaluate(() => { ViewMgr.gInst().closeExceptPointView({ [ViewConst.mainUpUi]: true }); HeroCtrl.gInst().opHSysUi(1); });
    await page.waitForFunction(() => ViewMgr.gInst().getViewByName(ViewConst.heroSystemUi)?.mPageG?.[1]?.lisct?.length > 0, null, { timeout: 20000 });
  };
  try {
    await login(account);
    report.list = await page.evaluate(() => {
      const v = ViewMgr.gInst().getViewByName(ViewConst.heroSystemUi).mPageG[1];
      return { length: v.lisct.length, first: v.lisct.source.slice(0, 3).map(h => ({ base_id: h.base_id, star: h.star, wakeLev: h.wakeLev, isActivate: h.isActivate })), realm: v.selectRadioKey };
    });
    assert.ok(report.list.length > 0);
    await page.waitForFunction(() => {
      const v = ViewMgr.gInst().getViewByName(ViewConst.heroSystemUi).mPageG[1];
      return [...Array(12)].every((_, n) => { const card = v.cp2.getVirtualElementAt(n); return card?.item?.m_itemView?.getChildByName('itemGroup')?.getChildByName('upGroup')?.getChildByName('iconImg')?.texture?.textureWidth > 1; });
    });
    await page.screenshot({ path: path.join(output, '01-handbook-list.png') });
    report.checks.push('Native hero handbook opens with real configured cards');
    report.realms = [];
    for (let realm = 1; realm <= 5; realm++) {
      const before = report.packets.length;
      await page.evaluate(realm => ViewMgr.gInst().getViewByName(ViewConst.heroSystemUi).mPageG[1].btnList[realm].dispatchEventWith(egret.TouchEvent.TOUCH_TAP, true), realm);
      await waitPacket(before, 20013);
      await page.waitForFunction(realm => {
        const v = ViewMgr.gInst().getViewByName(ViewConst.heroSystemUi).mPageG[1];
        return v.selectRadioKey === realm && v.lisct.length > 0 && v.lisct.source.every(h => h.base_data.realm === realm);
      }, realm);
      assert.ok(report.packets.slice(before).some(p => p.cmd === 20013), 'filter must fetch fresh ownership');
      const entries = await page.evaluate(() => ViewMgr.gInst().getViewByName(ViewConst.heroSystemUi).mPageG[1].lisct.source.map(h => ({ base_id: h.base_id, star: h.star, wake: h.wakeLev, active: h.isActivate })));
      assert.ok(entries.some(h => h.wake > 0), 'high level catalogue includes awakened versions');
      report.realms.push({ realm, count: entries.length });
      await page.evaluate(() => {
        const v = ViewMgr.gInst().getViewByName(ViewConst.heroSystemUi).mPageG[1];
        v.cp1.viewport.scrollV = 0; v.cp2.validateNow();
        v.cp2.getVirtualElementAt(0).item.m_itemView.getChildByName('itemGroup').getChildByName('upGroup').dispatchEventWith(egret.TouchEvent.TOUCH_TAP, true);
      });
      await page.waitForFunction(() => {
        const v = ViewMgr.gInst().getViewByName(ViewConst.heroHandBookMainUi), info = v?.pageGp?.[0];
        return v?.visible && v.hBones && v.cp19?.text && Number(v.cp11.text) > 0 && info?.cp6?.numChildren >= 2 && [...Array(info.cp6.numChildren)].every((_, i) => info.cp6.getChildAt(i).itemGroup?.getChildByName('iconImg')?.texture?.textureWidth > 1);
      });
      if (realm === 1 || realm === 5) await page.screenshot({ path: path.join(output, '02-detail-realm-' + realm + '.png') });
      await page.evaluate(() => ViewMgr.gInst().getViewByName(ViewConst.heroHandBookMainUi).cp17.dispatchEventWith(egret.TouchEvent.TOUCH_TAP, true));
    }
    report.checks.push('All five native realm filters and real card taps open loaded models, skills and attributes');
    await page.evaluate(() => ViewMgr.gInst().getViewByName(ViewConst.heroSystemUi).mPageG[1].btnList[1].dispatchEventWith(egret.TouchEvent.TOUCH_TAP, true));
    await page.waitForFunction(() => ViewMgr.gInst().getViewByName(ViewConst.heroSystemUi).mPageG[1].lisct.source[0]?.base_data.realm === 1);
    const beforeGrant = report.packets.length;
    await page.evaluate(() => { ViewMgr.gInst().getViewByName(ViewConst.heroSystemUi).selectTab(0); NetMgr.gInst().sendMsg(10110, { cmd: '发武将 105020 5 1' }); });
    await page.waitForFunction(() => Object.values(HeroCtrl.gInst().heroScmdDt).some(h => h.base_id === 105020));
    await page.evaluate(() => ViewMgr.gInst().getViewByName(ViewConst.heroSystemUi).selectTab(1));
    await page.waitForFunction(() => ViewMgr.gInst().getViewByName(ViewConst.heroSystemUi).mPageG[1].lisct.source.some(h => h.base_id === 105020 && h.star === 5 && h.isActivate));
    assert.ok(report.packets.slice(beforeGrant).some(p => p.cmd === 20013));
    report.checks.push('Returning from owned roster refreshes a newly acquired hero without relogin');
    await login(account);
    assert.equal(await page.evaluate(() => ViewMgr.gInst().getViewByName(ViewConst.heroSystemUi).mPageG[1].lisct.source.some(h => h.base_id === 105020 && h.star === 5 && h.isActivate)), true);
    report.checks.push('Acquired ownership survives a cold browser login');
    await page.evaluate(() => {
      const v = ViewMgr.gInst().getViewByName(ViewConst.heroSystemUi).mPageG[1];
      v.cp1.viewport.scrollV = Math.max(0, v.cp1.viewport.contentHeight - v.cp1.viewport.height); v.cp2.validateNow();
      v.cp2.getVirtualElementAt(v.lisct.length - 1).item.m_itemView.getChildByName('itemGroup').getChildByName('upGroup').dispatchEventWith(egret.TouchEvent.TOUCH_TAP, true);
    });
    await page.waitForFunction(() => {
      const v = ViewMgr.gInst().getViewByName(ViewConst.heroHandBookMainUi);
      const info = v?.pageGp?.[0];
      return v?.visible && v.m_data?.wakeLev === 1 && v.hBones && v.cp19.text && v.cp11.text && info?.cp6?.numChildren >= 2 && [...Array(info.cp6.numChildren)].every((_, i) => info.cp6.getChildAt(i).itemGroup?.getChildByName('iconImg')?.texture?.textureWidth > 1);
    });
    await page.screenshot({ path: path.join(output, '03-awakened-detail.png') });
    report.checks.push('Native scrolled awakened card opens its awakened model and details');
    const awakeId = await page.evaluate(() => ViewMgr.gInst().getViewByName(ViewConst.heroHandBookMainUi).m_data.base_id);
    await page.evaluate(() => ViewMgr.gInst().getViewByName(ViewConst.heroHandBookMainUi).cp5.dispatchEventWith(egret.TouchEvent.TOUCH_TAP, true));
    await page.waitForFunction(id => ViewMgr.gInst().getViewByName(ViewConst.heroHandBookMainUi).m_data.base_id !== id, awakeId);
    await page.evaluate(() => ViewMgr.gInst().getViewByName(ViewConst.heroHandBookMainUi).cp6.dispatchEventWith(egret.TouchEvent.TOUCH_TAP, true));
    await page.waitForFunction(id => ViewMgr.gInst().getViewByName(ViewConst.heroHandBookMainUi).m_data.base_id === id, awakeId);
    await page.evaluate(() => ViewMgr.gInst().getViewByName(ViewConst.heroHandBookMainUi).pageGp[0].cp6.getChildAt(0).itemGroup.dispatchEventWith(egret.TouchEvent.TOUCH_TAP, true));
    await page.waitForFunction(() => ViewMgr.gInst().getViewByName(ViewConst.skillTips)?.visible);
    await page.evaluate(() => ViewMgr.gInst().closeView(ViewConst.skillTips));
    await page.evaluate(() => ViewMgr.gInst().getViewByName(ViewConst.heroHandBookMainUi).pageGp[0].cp8.dispatchEventWith(egret.TouchEvent.TOUCH_TAP, true));
    await page.waitForFunction(() => ViewMgr.gInst().getViewByName(ViewConst.talentTips)?.visible);
    report.checks.push('Previous/next hero arrows, skill explanation and talent explanation respond through native buttons');
    await login(lowAccount);
    assert.equal(await page.evaluate(() => ViewMgr.gInst().getViewByName(ViewConst.heroSystemUi).mPageG[1].lisct.source.some(h => h.wakeLev > 0)), false);
    assert.equal(await page.evaluate(() => ViewMgr.gInst().getViewByName(ViewConst.heroSystemUi).mPageG[1].lisct.source.some(h => h.isActivate)), false);
    report.checks.push('109-level empty account can browse unowned heroes without awakened or false owned entries');
    assert.deepEqual(report.errors, []); assert.deepEqual(report.failedRequests, []);
    report.passed = true;
  } catch (error) {
    report.passed = false;
    report.error = error.stack || error.message;
    report.debug = await page.evaluate(() => {
      const c = globalThis.HeroCtrl?.gInst(), v = globalThis.ViewMgr?.gInst().getViewByName(ViewConst.heroSystemUi);
      return { heroData: !!c?.heroScmdDt, handbook: c?.m20013Dt, realm: c?.hbRealm, tabs: v?.mTion?.source, pages: v?.mPageG?.map(p => p && ({ name: p.constructor.name, visible: p.visible, length: p.lisct?.length })) };
    }).catch(() => null);
    await page.screenshot({ path: path.join(output, 'failure.png') });
  } finally {
    await fs.writeFile(path.join(output, 'report.json'), JSON.stringify(report, null, 2));
    await browser.close();
  }
  console.log(JSON.stringify({ output, ...report }, null, 2));
  if (!report.passed) process.exitCode = 1;
}
main().catch(e => { console.error(e); process.exitCode = 1; });
