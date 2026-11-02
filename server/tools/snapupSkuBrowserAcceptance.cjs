// Original gift cards and gold-product route; isolated open time, actual IPC same-DB restart.
const assert = require('node:assert/strict'), fs = require('node:fs/promises'), path = require('node:path');
const { chromium, settings } = require('./browserRuntime.cjs');
async function main() {
  const rt = settings(), cold = process.argv.includes('--cold');
  assert.equal(rt.origin, 'http://127.0.0.1:20150'); assert.equal(process.env.WS_PORT, '20151');
  assert.ok(rt.dbFile.replaceAll('\\', '/').includes('/runtime-verification/snapup-sku-identity/'));
  const { Db } = await import('../src/db/db.ts'), { Repo } = await import('../src/db/repo.ts'), { Player } = await import('../src/game/player.ts');
  const { createHero } = await import('../src/game/modules/hero.ts'), { getSave } = await import('../src/game/services/welfareState.ts');
  const { snapupWeekStart } = await import('../src/game/services/snapup.ts'), { GameData } = await import('../src/data/configLoader.ts');
  const { RES_ATTR } = await import('../src/game/services/attrs.ts'), { decode, ByteReader } = await import('../src/net/codec.ts');
  const data = new GameData(path.join(__dirname, '../data/config')), recv = JSON.parse(await fs.readFile(path.join(__dirname, '../data/protocol/recv.json'))), stamp = Date.now();
  const output = path.join(rt.outputRoot, 'snapup-sku-browser-' + stamp); await fs.mkdir(output, { recursive: true });
  const dbCall = fn => { const db = new Db(rt.dbFile); try { return fn(new Repo(db), db); } finally { db.close(); } };
  const fixtureFile = path.join(rt.outputRoot, 'fixture.json');
  const fixture = cold ? JSON.parse(await fs.readFile(fixtureFile, 'utf8')) : dbCall(repo => {
    assert.equal(repo.allRoles(1).length, 0); const roles = [], week = snapupWeekStart(Math.floor(Date.now() / 1000));
    for (const mode of ['main', 'legacy', 'low-level', 'future-week']) {
      const account = 'snapup_' + mode + '_' + stamp, a = repo.findOrCreateAccount({ account, zoneId: 1 });
      const p = new Player(repo, repo.createRole({ accountId: a.id, zoneId: 1, name: mode === 'main' ? '抢购验收' : mode, lev: mode === 'low-level' ? 94 : 220, career: 1, sex: 1, realm: 1, gold: 0 }));
      p.set('hero', { heroes: [createHero(105010, 1, 100, 6)], next_id: 2, max_num: 100, buy_count: 0 }); p.set('formation', { pos: { 1: 1 } });
      p.set('bag', { next_id: 1000, items: [] }); p.set('wallet', { res: { '-3': 20000 } });
      const save = getSave(p); save.giftBought = { 11: 7, 46: mode === 'low-level' ? 0 : 2, 49: 3 };
      if (mode !== 'legacy') save.snapupWeek = week + (mode === 'future-week' ? 7 * 86400 : -7 * 86400);
      p.markDirty('welfare'); p.flush(true); roles.push({ account, rid: p.rid, mode });
    } return { roles, week };
  });
  let role = fixture.roles[0];
  const state = () => dbCall(repo => Object.fromEntries(['welfare', 'wallet', 'bag', 'recharge'].map(k => [k, repo.loadModule(role.rid, k, null)])));
  const report = { cold, checks: [], packets: [], errors: [], nativeErrors: [], failedRequests: [] };
  const browser = await chromium.launch({ headless: true }); let page;
  const wait = async (start, cmd) => { for (let i = 0; i < 400; i++) { const v = report.packets.slice(start).find(p => p.cmd === cmd); if (v) return v.data; await page.waitForTimeout(50); } throw Error('Missing ' + cmd); };
  const ask = async (cmd, args = {}) => { const start = report.packets.length; await page.evaluate(({ cmd, args }) => NetMgr.gInst().sendMsg(cmd, args), { cmd, args }); return wait(start, cmd); };
  const click = async expr => { await page.waitForTimeout(250); const p = await page.evaluate(expr => { const o = (0, eval)(expr), b = o.getTransformedBounds(o.stage), c = document.querySelector('canvas').getBoundingClientRect(); if (!o.visible || o.enabled === false) throw Error('Disabled/hidden button ' + expr); return { x: c.left + (b.x + b.width / 2) * c.width / o.stage.stageWidth, y: c.top + (b.y + b.height / 2) * c.height / o.stage.stageHeight }; }, expr); await page.mouse.click(p.x, p.y); };
  const shot = async name => { await page.waitForTimeout(500); await page.screenshot({ path: path.join(output, name + '.png') }); };
  async function login() {
    if (page) { report.nativeErrors.push(...await page.evaluate(() => globalThis.__snapErrors || [])); await page.close(); }
    page = await browser.newPage({ viewport: { width: 900, height: 1000 } });
    page.setDefaultTimeout(120000);
    page.on('pageerror', e => report.errors.push(e.stack || e.message)); page.on('requestfailed', r => report.failedRequests.push({ url: r.url(), error: r.failure()?.errorText }));
    page.on('response', r => { if (r.status() >= 400) report.failedRequests.push({ url: r.url(), status: r.status() }); });
    page.on('websocket', ws => { assert.equal(new URL(ws.url()).port, process.env.WS_PORT); ws.on('framereceived', f => { if (typeof f.payload === 'string') return; const b = Buffer.from(f.payload), cmd = b.readUInt16LE(4); if ([12302, 19002, 19026, 19027, 17021].includes(cmd)) report.packets.push({ cmd, data: decode(recv[cmd], new ByteReader(b.subarray(6))) }); }); });
    await page.goto(rt.origin + '/index.html'); await page.waitForFunction(() => globalThis.LoginCtrl?.gLoginCtrl?.m_sltPoy); await page.evaluate(a => LoginCtrl.gInst().startLogin(a), role.account);
    await page.waitForFunction(() => !!LoginCtrl.gInst().m_curSelectServerData); await page.evaluate(() => LoginCtrl.gInst().connectServer());
    await page.waitForFunction(() => !!RoleCtrl.gInst().getRoleInfo() && HangupCtrl.gInst().m_curStageId > 0);
    await ask(19026, { activity_id: 5 }); await page.waitForFunction(() => !!DesenoActivityCtrl.gInst().getCurlModel().getScmdData19026(5));
    await page.evaluate(() => { globalThis.__snapErrors = []; const n = NetMgr.gInst(), d = n.dispatchEvent; n.dispatchEvent = function() { try { return d.apply(this, arguments); } catch (e) { __snapErrors.push(e.stack || String(e)); throw e; } }; });
  }
  async function open() { await page.evaluate(() => { ViewMgr.gInst().closeExceptPointView({ [ViewConst.mainUpUi]: true }); DesenoActivityCtrl.gInst().openDesenoActivityUi(4); }); await page.waitForFunction(() => ViewMgr.gInst().getViewByName(ViewConst.desenoActivityUi)?.m_pageGroup?.[4]?.shopList?.numElements > 0); await page.waitForTimeout(600); }
  async function card(sku) {
    await page.evaluate(sku => { const v = ViewMgr.gInst().getViewByName(ViewConst.desenoActivityUi).m_pageGroup[4], list = v.shopList, idx = v.listCollection.source.findIndex(r => r.gift_id === sku); if (idx < 0) throw Error('Missing native SKU ' + sku); list.validateNow(); const r = list.getVirtualElementAt(idx); r.validateNow(); const p = v.content.viewport; p.scrollV = Math.min(Math.max(0, r.y), Math.max(0, p.contentHeight - p.height)); list.validateNow(); globalThis.__snapCard = list.getVirtualElementAt(idx); }, sku);
    await page.waitForFunction(sku => globalThis.__snapCard?.data?.gift_id === sku && __snapCard.buyBtn?.stage, sku); await page.waitForTimeout(400);
  }
  async function buy(sku, rowId, name) {
    await open(); await card(sku); assert.equal(await page.evaluate(() => __snapCard.buyBtn.enabled), true);
    const before=state(),product=data.record('charge_data','product',sku);
    const start = report.packets.length; await click('__snapCard.buyBtn'); assert.equal((await wait(start, 12302)).res, 1);
    const expectedGold=Object.values(data.record('activity_gift_snap_up_data','2',rowId).award).filter(d=>d.label==='item'&&d.base_id===2).reduce((n,d)=>n+d.num,0);
    assert.equal(state().wallet.res[RES_ATTR.gold]-before.wallet.res[RES_ATTR.gold],-product.price*10+expectedGold);
    const credit=s=>({money:s.wallet.res[RES_ATTR.money]??0,daily:s.wallet.res[RES_ATTR.every_day_charge]??0,total:s.recharge.total_yuan,days:s.welfare.chargeDays});
    assert.deepEqual(credit(state()),credit(before));
    const expected = Object.values(data.record('activity_gift_snap_up_data', '2', rowId).award).map(d => ({ base_id: d.base_id, num: d.num })).sort((a, b) => a.base_id - b.base_id);
    const popup = await wait(start, 17021); assert.deepEqual([...popup.list].sort((a, b) => a.base_id - b.base_id), expected);
    const pushed = await wait(start, 19027); assert.equal(pushed.shop_id, sku); assert.equal(state().welfare.giftBought[String(sku)], pushed.num);
    await page.waitForFunction(n => { const v = ViewMgr.gInst().getViewByName(ViewConst.backpackGetAwardTipsUi); return v?.visible && v.itemList?.length === n && v.index === n && v.itemScroll?.visible && v.itemList.every(r => r.visible && r.alpha >= .99); }, expected.length);
    await shot(name);
  }
  try {
    await login(); const opening = await page.evaluate(() => ({ day: NetMgr.gInst().getTheServerDay(), opened: NetMgr.gInst().open_time })); assert.equal(opening.day, 150);
    const list = (await ask(19002)).activity_list.filter(r => r.activity_id === 5); assert.equal(list.length, 1); const panel = await ask(19026, { activity_id: 5 }); assert.equal(panel.start_time, fixture.week); assert.equal(panel.end_time, list[0].end_time);
    if (cold) { assert.deepEqual(state(), fixture.state); await open(); await card(46); assert.equal(await page.evaluate(() => __snapCard.buyBtn.enabled), false); assert.equal(await page.evaluate(() => __snapCard.buyBtn.label), '已售完'); await shot('06-cold-original-sold-out'); report.checks.push('Actual IPC restart restores exact SKU46=2/211=1/201=1, weekly epoch, gold debit, unchanged cash and real rewards; original card46 is sold out'); }
    else {
      assert.equal(state().welfare.snapupWeek, fixture.week); assert.equal(state().welfare.giftBought['46'], undefined); assert.equal(state().welfare.giftBought['49'], undefined); assert.equal(state().welfare.giftBought['11'], 7);
      report.checks.push('Real login resets only previous-week snap-up counts and retains unrelated gift11=7; original activity row and query share Monday UTC+8 week');
      await buy(46, 100006, '01-real-sku46'); await buy(211, 100020, '02-real-same-price-sku211'); await buy(201, 100011, '03-real-day150-sku201'); await buy(46, 100006, '04-real-second-sku46');
      const saved = state(); assert.equal(saved.recharge.total_yuan, 0); assert.equal(saved.welfare.giftBought['46'], 2); assert.equal(saved.welfare.giftBought['211'], 1); assert.equal(saved.welfare.giftBought['201'], 1); assert.equal(saved.welfare.giftBought['44'], undefined);
      report.checks.push('Four actual original-card mouse purchases pay exact gold costs without cash credit, deliver distinct same-price SKUs and day150 jade variant with original reward popups and SKU-specific quota pushes');
      await open(); await card(46); await page.waitForFunction(() => __snapCard.buyBtn.enabled === false && __snapCard.buyBtn.label === '已售完'); await shot('05-real-weekly-limit'); fixture.state = state();
    }
    const stable = state(); assert.equal((await ask(12302, { type: 0, reward_id: 46 })).res, 0); assert.deepEqual(state(), stable); report.checks.push('Server rejects a direct third SKU46 purchase with exact cash, rewards, week and ownership unchanged');
    for (const selected of fixture.roles.slice(1)) {
      role = selected; await login(); const before = state(), p = await ask(19026, { activity_id: 5 });
      if (role.mode === 'legacy') { assert.equal(p.buy_list.find(r => r.shop_id === 46).num, 2); assert.equal(before.welfare.snapupWeek, fixture.week); await open(); await card(46); assert.equal(await page.evaluate(() => __snapCard.buyBtn.enabled), false); await shot(cold ? '08-cold-legacy-quota' : '07-real-legacy-quota'); }
      if (role.mode === 'low-level') assert.equal(p.buy_list.some(r => r.shop_id === 46), false);
      if (role.mode === 'future-week') assert.deepEqual(p.buy_list, []);
      assert.equal((await ask(12302, { type: 0, reward_id: 46 })).res, 0); assert.deepEqual(state(), before); report.checks.push(role.mode + ': actual native query/charge preserve the legacy limit, level gate or future week without new payments');
    }
    if (!cold) await fs.writeFile(fixtureFile, JSON.stringify(fixture)); report.nativeErrors.push(...await page.evaluate(() => __snapErrors)); assert.deepEqual(report.errors, []); assert.deepEqual(report.nativeErrors, []); assert.deepEqual(report.failedRequests, []); report.passed = true;
  } catch (e) { report.passed = false; report.error = e.stack || String(e); await page?.screenshot({ path: path.join(output, 'failure.png') }).catch(() => {}); process.exitCode = 1; }
  finally { try { await fs.writeFile(path.join(output, 'report.json'), JSON.stringify(report, null, 2)); } finally { await browser.close(); } }
  console.log(JSON.stringify({ output, passed: report.passed, checks: report.checks, error: report.error }));
}
main().catch(e => { console.error(e); process.exitCode = 1; });
