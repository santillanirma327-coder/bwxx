// Actual original-client buttons and isolated same-database restart; no game clock overrides.
const assert = require('node:assert/strict'), fs = require('node:fs/promises'), path = require('node:path');
const { chromium, settings } = require('./browserRuntime.cjs');
async function main() {
  const rt = settings(), cold = process.argv.includes('--cold');
  assert.equal(rt.origin, 'http://127.0.0.1:20140'); assert.equal(process.env.WS_PORT, '20141');
  assert.ok(rt.dbFile.replaceAll('\\', '/').includes('/runtime-verification/travel-state-boundaries/'));
  const { Db } = await import('../src/db/db.ts'), { Repo } = await import('../src/db/repo.ts'), { Player } = await import('../src/game/player.ts');
  const { createHero } = await import('../src/game/modules/hero.ts'), { RES_ATTR } = await import('../src/game/services/attrs.ts');
  const { decode, ByteReader } = await import('../src/net/codec.ts');
  const recv = JSON.parse(await fs.readFile(path.join(__dirname, '../data/protocol/recv.json'))), stamp = Date.now();
  const output = path.join(rt.outputRoot, 'travel-state-boundary-browser-' + stamp); await fs.mkdir(output, { recursive: true });
  const dbCall = fn => { const db = new Db(rt.dbFile); try { return fn(new Repo(db), db); } finally { db.close(); } };
  const fixtureFile = path.join(rt.outputRoot, 'fixture.json');
  const fixture = cold ? JSON.parse(await fs.readFile(fixtureFile, 'utf8')) : dbCall((repo, db) => {
    assert.equal(repo.allRoles(1).length, 0); const roles = [], day = new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 10);
    for (const mode of ['main', 'bad-json', 'bad-null']) {
      const account = 'travel_boundary_' + mode + '_' + stamp, a = repo.findOrCreateAccount({ account, zoneId: 1 });
      const p = new Player(repo, repo.createRole({ accountId: a.id, zoneId: 1, name: mode === 'main' ? '游历边界' : mode, lev: 220, career: 1, sex: 1, realm: 1, gold: 0 }));
      p.set('hero', { heroes: [105010, 205010, 305010, 405010].map((base, i) => createHero(base, i + 1, 100, 6)), next_id: 5, max_num: 100, buy_count: 0 });
      p.set('formation', { pos: { 1: 1 } }); p.set('wallet', { res: { [RES_ATTR.gold]: 1000, [RES_ATTR.travel]: 22000, [RES_ATTR.hero_exp]: 0 } });
      p.set('bag', { next_id: 1001, items: [{ id: 1000, base_id: 1000160, num: 1, bind: 1 }] });
      p.set('travel', { day, freeUsed: 0, lastRefresh: 0, seq: 7, finished: [], events: [1, 2, 3, 4, 5, 6].map(id => ({ id, base_id: 100013, rare_id: 3, cond_ids: [2, 6, 7], hero_ids: [], accept_time: 0, finish_time: 0, done: false })) });
      p.flush(true);
      if (mode === 'bad-json') db.run('UPDATE role_module SET data=?,updated_at=? WHERE rid=? AND module=?', '{broken', 1793540000, p.rid, 'travel');
      if (mode === 'bad-null') repo.saveModule(p.rid, 'travel', null);
      roles.push({ account, rid: p.rid, mode });
    } return { roles };
  });
  let role = fixture.roles[0];
  const state = () => dbCall(repo => Object.fromEntries(['travel', 'hero', 'bag', 'wallet'].map(k => [k, repo.loadModule(role.rid, k, null)])));
  const raw = () => dbCall((repo, db) => db.get('SELECT data,updated_at FROM role_module WHERE rid=? AND module=?', role.rid, 'travel'));
  const resources = s => ({ gold: s.wallet.res[RES_ATTR.gold], travel: s.wallet.res[RES_ATTR.travel], exp: s.wallet.res[RES_ATTR.hero_exp] ?? 0, voucher: s.bag.items.filter(i => i.base_id === 1000160).reduce((n, i) => n + i.num, 0) });
  const report = { cold, checks: [], packets: [], errors: [], nativeErrors: [], failedRequests: [] };
  const browser = await chromium.launch({ headless: true }); let page;
  const wait = async (start, cmd) => { for (let i = 0; i < 300; i++) { const got = report.packets.slice(start).find(p => p.cmd === cmd); if (got) return got.data; await page.waitForTimeout(50); } throw Error('Missing ' + cmd); };
  const ask = async (cmd, data = {}) => { const start = report.packets.length; await page.evaluate(({ cmd, data }) => NetMgr.gInst().sendMsg(cmd, data), { cmd, data }); return wait(start, cmd); };
  const click = async (expr, cmd) => { await page.waitForTimeout(250); const start = report.packets.length;
    const point = await page.evaluate(expr => { const b = (0, eval)(expr), r = b.getTransformedBounds(b.stage), c = document.querySelector('canvas').getBoundingClientRect(); if (!b.visible || !r.width || !r.height) throw Error('Hidden button ' + expr); return { x: c.left + (r.x + r.width / 2) * c.width / b.stage.stageWidth, y: c.top + (r.y + r.height / 2) * c.height / b.stage.stageHeight }; }, expr);
    await page.mouse.click(point.x, point.y); return cmd ? wait(start, cmd) : undefined;
  };
  const shot = async name => { await page.waitForTimeout(500); await page.screenshot({ path: path.join(output, name + '.png') }); };
  const V = name => 'ViewMgr.gInst().getViewByName(ViewConst.' + name + ')', T = V('travelUi');
  async function login() {
    if (page) { report.nativeErrors.push(...await page.evaluate(() => globalThis.__travelErrors || [])); await page.close(); }
    page = await browser.newPage({ viewport: { width: 900, height: 1000 } });
    page.on('pageerror', e => report.errors.push(e.stack || e.message)); page.on('requestfailed', r => report.failedRequests.push({ url: r.url(), error: r.failure()?.errorText }));
    page.on('response', r => { if (r.status() >= 400) report.failedRequests.push({ url: r.url(), status: r.status() }); });
    page.on('websocket', ws => { assert.equal(new URL(ws.url()).port, process.env.WS_PORT); ws.on('framereceived', f => { if (typeof f.payload === 'string') return; const b = Buffer.from(f.payload), cmd = b.readUInt16LE(4); if ([30201, 30202, 30203, 30204, 30205, 17021].includes(cmd)) report.packets.push({ cmd, data: decode(recv[cmd], new ByteReader(b.subarray(6))) }); }); });
    await page.goto(rt.origin + '/index.html'); await page.waitForFunction(() => globalThis.LoginCtrl?.gLoginCtrl?.m_sltPoy);
    await page.evaluate(a => LoginCtrl.gInst().startLogin(a), role.account); await page.waitForFunction(() => !!LoginCtrl.gInst().m_curSelectServerData);
    await page.evaluate(() => LoginCtrl.gInst().connectServer()); await page.waitForFunction(() => !!RoleCtrl.gInst().getRoleInfo() && HangupCtrl.gInst().m_curStageId > 0);
    await page.evaluate(() => { globalThis.__travelErrors = []; const n = NetMgr.gInst(), dispatch = n.dispatchEvent; n.dispatchEvent = function() { try { return dispatch.apply(this, arguments); } catch (e) { __travelErrors.push(e.stack || String(e)); throw e; } }; });
  }
  async function open() { await page.evaluate(() => { ViewMgr.gInst().closeExceptPointView({ [ViewConst.mainUpUi]: true }); TravelCtrl.gInst().openTravelViewWithOut(); }); await page.waitForFunction(() => ViewMgr.gInst().getViewByName(ViewConst.travelUi)?.travelInfo?.event_list?.length === 6); await page.waitForTimeout(700); }
  try {
    await login(); await open();
    if (cold) {
      assert.deepEqual(state(), fixture.state); await page.waitForFunction(() => TravelCtrl.gInst().travelInfo?.left_ref_times === 0); await shot('06-cold-original-travel');
      report.checks.push('Actual IPC stop and same-database restart retain exact travel events, consumed voucher, gold930, rewards, heroes and claimed ID');
    } else {
      const before = state(); await click(T + '.travelList.getVirtualElementAt(0).m_itemSlotGroup[0].excuteGroup');
      await page.waitForFunction(() => ViewMgr.gInst().getViewByName(ViewConst.travelDispatchUi)?.info);
      await click(V('travelDispatchUi') + '.oneKeyBtn');
      const selected = await page.evaluate(() => ViewMgr.gInst().getViewByName(ViewConst.travelDispatchUi).select_item_list.map(h => h.id)); assert.equal(selected.length, 3); assert.equal(new Set(selected).size, 3);
      const dispatch = await click(V('travelDispatchUi') + '.excuteBtn', 30202); assert.equal(dispatch.res, 1);
      fixture.claimed = dispatch.id; const accepted = state(), event = accepted.travel.events.find(e => e.id === dispatch.id);
      assert.equal(resources(accepted).travel, resources(before).travel - 2000); assert.equal(event.finish_time - event.accept_time, 360 * 60); assert.deepEqual([...event.hero_ids].sort(), [...selected].sort()); await shot('01-real-dispatch');
      report.checks.push('Original event, one-key team and dispatch mouse buttons spend2000 travel, save three owned qualified heroes and six-hour duration before success');
      await open();
      for (let i = 0; i < 4; i++) {
        const start = report.packets.length; await click(T + '.refreshGroup'); await page.waitForTimeout(400);
        if (await page.evaluate(() => ViewMgr.gInst().getViewByName(ViewConst.aletNormalUi)?.visible === true)) await click(V('aletNormalUi') + '.okBtn');
        assert.equal((await wait(start, 30204)).res, 1); const s = state(); assert.deepEqual(s.travel.events.find(e => e.id === event.id), event); assert.equal(resources(s).voucher, i < 2 ? 1 : 0); assert.equal(resources(s).gold, i === 3 ? 970 : 1000);
      }
      await page.waitForFunction(() => TravelCtrl.gInst().travelInfo.left_ref_times === 0); await shot('02-real-four-refreshes');
      report.checks.push('Original refresh button uses two free attempts, then one real voucher, then30 gold and preserves the dispatched event');
      const idx = await page.evaluate(id => TravelCtrl.gInst().travelInfo.event_list.findIndex(e => e.id === id), event.id);
      await page.evaluate(index => { const v = ViewMgr.gInst().getViewByName(ViewConst.travelUi), p = v.content.viewport; p.scrollV = Math.min(index * 180, Math.max(0, p.contentHeight - p.height)); v.travelList.validateNow(); }, idx); await page.waitForTimeout(600);
      assert.equal((await click(T + '.travelList.getVirtualElementAt(' + idx + ').m_itemSlotGroup[0].speedBtn', 30203)).res, 1);
      const completed = state(); assert.equal(resources(completed).gold, 930); assert.equal(resources(completed).exp, resources(accepted).exp); assert.ok(completed.travel.events.find(e => e.id === event.id).finish_time < event.finish_time); await shot('03-real-acceleration');
      report.checks.push('Actual acceleration button spends exactly40 gold and completes without granting rewards');
      assert.equal((await click(T + '.getBtn', 30205)).res, 1); const claimed = state(); assert.equal(resources(claimed).exp, resources(completed).exp + 15000); assert.equal(claimed.travel.events.some(e => e.id === event.id), false); assert.ok(claimed.travel.finished.includes(event.id)); assert.equal(claimed.travel.events.length, 6);
      await page.waitForFunction(() => { const v = ViewMgr.gInst().getViewByName(ViewConst.backpackGetAwardTipsUi); return v?.visible && v.itemDataGroup?.length === 3 && v.itemList?.length === 3 && v.index === 3 && v.itemScroll?.visible && v.itemList.every(i => i.visible && i.alpha >= 0.99); });
      await shot('04-real-reward'); await open(); await shot('05-real-after-claim'); fixture.state = state();
      report.checks.push('Original claim-all button grants the existing displayed reward once, archives its ID, refills six events and saves before success');
    }
    const stable = state(); for (const [cmd, args] of [[30202, { id: 999999, hero_id_list: [] }], [30203, { id: fixture.claimed }], [30205, {}]]) { assert.equal((await ask(cmd, args)).res, 0); assert.deepEqual(state(), stable); }
    report.checks.push('Missing dispatch, repeated single claim and empty claim-all reject without changing durable main progress or ownership');
    for (const selected of fixture.roles.slice(1)) {
      role = selected; const originalRaw = raw(); await login(); const before = state(); assert.deepEqual(raw(), originalRaw);
      assert.deepEqual((await ask(30201)).event_list, []);
      for (const [cmd, args] of [[30202, { id: 1, hero_id_list: [{ id: 1 }, { id: 2 }, { id: 3 }] }], [30203, { id: 1 }], [30204, {}], [30205, {}]]) { assert.equal((await ask(cmd, args)).res, 0); assert.deepEqual(raw(), originalRaw); assert.deepEqual(state(), before); }
      report.checks.push(selected.mode + ': native query and all four rejected writes preserve exact raw travel SQL, money, heroes and bag');
    }
    if (!cold) await fs.writeFile(fixtureFile, JSON.stringify(fixture));
    report.nativeErrors.push(...await page.evaluate(() => __travelErrors)); assert.deepEqual(report.errors, []); assert.deepEqual(report.nativeErrors, []); assert.deepEqual(report.failedRequests, []); report.passed = true;
  } catch (e) { report.passed = false; report.error = e.stack || String(e); await page?.screenshot({ path: path.join(output, 'failure.png') }).catch(() => {}); process.exitCode = 1; }
  finally { try { await fs.writeFile(path.join(output, 'report.json'), JSON.stringify(report, null, 2)); } finally { await browser.close(); } }
  console.log(JSON.stringify({ output, passed: report.passed, checks: report.checks, error: report.error }));
}
main().catch(e => { console.error(e); process.exitCode = 1; });
