// Verify collaborator fixes on disposable legacy saves, then on an actual same-database restart.
'use strict';
const fs = require('node:fs/promises');
const path = require('node:path');
const assert = require('node:assert/strict');
const { chromium, settings } = require('./browserRuntime.cjs');

async function main() {
  const rt = settings(), cold = process.argv.includes('--cold');
  assert.equal(rt.origin, 'http://127.0.0.1:19760');
  assert.equal(process.env.WS_PORT, '19761');
  assert.ok(rt.dbFile.replaceAll('\\', '/').includes('/runtime-verification/collaborator-fixes-audit/'));
  const { Db } = await import('../src/db/db.ts');
  const { Repo } = await import('../src/db/repo.ts');
  const { Player } = await import('../src/game/player.ts');
  const { createHero } = await import('../src/game/modules/hero.ts');
  const { addByLabel } = await import('../src/game/services/wallet.ts');
  const { addItem } = await import('../src/game/services/item.ts');
  const { decode, ByteReader } = await import('../src/net/codec.ts');
  const recv = JSON.parse(await fs.readFile(path.join(__dirname, '../data/protocol/recv.json')));
  const itemConfig = JSON.parse(await fs.readFile(path.join(__dirname, '../data/config/config/item_data.json'))).get_data;
  const output = path.join(rt.outputRoot, 'legacy-browser-' + Date.now());
  const fixtureFile = path.join(rt.outputRoot, 'fixture.json');
  await fs.mkdir(output, { recursive: true });
  const inDb = action => { const db = new Db(rt.dbFile); try { return action(new Repo(db)); } finally { db.close(); } };
  let fixture;
  if (cold) fixture = JSON.parse(await fs.readFile(fixtureFile, 'utf8'));
  else fixture = inDb(repo => {
    assert.equal(repo.allRoles(1).length, 0);
    const account = 'legacy_' + Date.now(), a = repo.findOrCreateAccount({ account, zoneId: 1 });
    const p = new Player(repo, repo.createRole({ accountId: a.id, zoneId: 1, name: '旧档验证', lev: 200, career: 1, sex: 1, realm: 1, gold: 1000000 }));
    p.updateRole({ vip_lev: 13 });
    p.set('hero', { heroes: Array.from({ length: 893 }, (_, i) => createHero(105010, i + 1, 1, 5)), next_id: 10000, max_num: 770, buy_count: 27 });
    p.set('formation', { pos: { 1: 1 } });
    p.set('recruit', { warFreeAt: Math.floor(Date.now() / 1000) + 86400, famousFreeAt: Math.floor(Date.now() / 1000) + 86400, pityCount: 0, warFirst: 1 });
    p.set('jadeMine', { mines: { '1': { item_id: 4000841, shovel_id: 4000004, end_time: 1 } }, freeAccelUsed: 1, firstClaimed: 1, total: 54 });
    const market = {};
    for (let type = 1; type <= 6; type++) market[type] = { list: [{ pos: 0, base_id: 7001100, num: 1, price: 1, lable: 'gold', is_buy: 0 }], poolVersion: 4, refresh_used: 0, free_used: 0, last_refresh_ts: 0, seed: 1 };
    p.set('shop', { day: '', market, poolVersion: 4, bought: {} });
    addItem(p, 1000070, 30);
    addByLabel(p, 'gold', 1000000);
    addByLabel(p, 'crushed_stone', 1000000);
    assert.equal(p.flush(true), true);
    return { account, rid: p.rid };
  });
  const saved = () => inDb(repo => ({ hero: repo.loadModule(fixture.rid, 'hero', null), mine: repo.loadModule(fixture.rid, 'jadeMine', null), shop: repo.loadModule(fixture.rid, 'shop', null), bag: repo.loadModule(fixture.rid, 'bag', null), wallet: repo.loadModule(fixture.rid, 'wallet', null) }));
  const quantity = (state, id) => state.bag.items.filter(i => i.base_id === id).reduce((sum, i) => sum + i.num, 0);
  const report = { cold, checks: [], errors: [], resources: [] }, packets = [];
  const browser = await chromium.launch({ headless: true });
  let page;
  try {
    page = await browser.newPage({ viewport: { width: 900, height: 1000 } });
    // Large legacy rosters need a bounded load window under the shared two-core budget.
    page.setDefaultTimeout(120000);
    page.on('pageerror', error => report.errors.push(error.message));
    page.on('requestfailed', r => report.resources.push(new URL(r.url()).pathname));
    page.on('response', r => { if (r.status() >= 400) report.resources.push(new URL(r.url()).pathname); });
    page.on('websocket', ws => {
      assert.equal(new URL(ws.url()).port, '19761');
      ws.on('framereceived', frame => {
        if (typeof frame.payload === 'string') return;
        const b = Buffer.from(frame.payload), cmd = b.readUInt16LE(4);
        if ([20000, 20007, 30402, 20101, 20104, 20105, 12110, 12111].includes(cmd)) packets.push({ cmd, data: decode(recv[cmd], new ByteReader(b.subarray(6))) });
      });
    });
    const wait = async (start, cmd) => {
      const deadline = Date.now() + 120000;
      while (Date.now() < deadline) { const p = packets.slice(start).find(p => p.cmd === cmd); if (p) return p.data; await page.waitForTimeout(50); }
      throw Error('Missing response ' + cmd);
    };
    const ask = async (cmd, data = {}) => { const start = packets.length; await page.evaluate(({ cmd, data }) => NetMgr.gInst().sendMsg(cmd, data), { cmd, data }); return wait(start, cmd); };
    const clean = () => page.evaluate(() => ViewMgr.gInst().closeExceptPointView({ [ViewConst.mainUpUi]: true }));
    await page.goto(rt.origin + '/index.html');
    await page.waitForFunction(() => globalThis.LoginCtrl?.gLoginCtrl?.m_sltPoy);
    await page.evaluate(account => LoginCtrl.gInst().startLogin(account), fixture.account);
    await page.waitForFunction(() => !!LoginCtrl.gInst().m_curSelectServerData);
    await page.evaluate(() => LoginCtrl.gInst().connectServer());
    await page.waitForFunction(() => !!RoleCtrl.gInst().getRoleInfo() && HangupCtrl.gInst().m_curStageId > 0);
    if (!cold) {
      const before = await ask(20000);
      assert.equal(before.list.length, 893); assert.equal(before.max_num, 950);
      for (const times of [1, 10]) assert.equal((await ask(30402, { type: 1, times })).res, 1);
      const expansion = await ask(20007); assert.equal(expansion.res, 1, JSON.stringify(expansion));
      const mine = await ask(20101); assert.equal(mine.list.length, 8); assert.equal(mine.frist_award, 1); assert.equal(mine.is_free, 0);
      assert.equal(mine.list.find(s => s.id === 1).item_id, 4000841);
      assert.equal((await ask(20104, { id: 1 })).res, 1);
      assert.equal((await ask(20104, { id: 1 })).res, 0);
      assert.equal((await ask(20105)).res, 0);
      report.checks.push('Legacy893/770 VIP13 receives single and ten recruits, expands950 to955, and retains first-reward/free-speed flags while collecting old mineral once');
    }
    const hero = await ask(20000);
    assert.equal(hero.list.length, 904); assert.equal(hero.max_num, 955); assert.equal(hero.buy_count, 28);
    const mine = await ask(20101);
    assert.equal(mine.list.find(s => s.id === 1).item_id, 0);
    assert.equal(mine.frist_award, 1); assert.equal(mine.is_free, 0);
    const groups = { 1: [4], 2: [24, 25], 3: [36], 4: [11], 5: [5, 2], 6: [38] };
    for (let type = 1; type <= 6; type++) {
      const shelf = await ask(12110, { type });
      assert.equal(shelf.list.length, 6);
      for (const row of shelf.list) {
        const item = itemConfig[row.base_id];
        assert.ok(groups[type].includes(Number(item.group)));
        if (type === 5 && Number(item.group) === 2) assert.ok(item.name.includes('锦囊'));
      }
      const again = await ask(12110, { type }); assert.deepEqual(again.list, shelf.list);
    }
    if (!cold) {
      // Query migration remains pending until purchase; use the actual displayed shelf.
      const shelf = await ask(12110, { type: 6 });
      const before = saved(), item = shelf.list.find(row => row.pos === 0);
      assert.ok(item);
      assert.equal((await ask(12111, { type: 6, pos: 0 })).res, 1);
      const after = saved(); assert.equal(quantity(after, item.base_id), quantity(before, item.base_id) + item.num);
      assert.equal(after.wallet.res['-92'], before.wallet.res['-92'] - item.price);
      assert.equal((await ask(12111, { type: 6, pos: 0 })).res, 0);
      assert.deepEqual(saved(), after);
      fixture.purchase = { id: item.base_id, quantity: quantity(after, item.base_id) };
      report.checks.push('All six old shelves migrate to correct categories; real soul purchase grants exact items and rejects replay without SQL changes');
    }
    const state = saved();
    assert.equal(state.hero.heroes.length, 904); assert.equal(state.hero.max_num, 775);
    assert.equal(state.mine.total, 54); assert.equal(quantity(state, 4000841), 1);
    assert.equal(state.shop.market['6'].list[0].is_buy, 1);
    assert.equal(quantity(state, fixture.purchase.id), fixture.purchase.quantity);
    await clean();
    await page.evaluate(() => YsEctCtrl.gInst().opYsEct());
    await page.waitForFunction(() => ViewMgr.gInst().getViewByName(ViewConst.ysEctUi)?.baseDt?.oreLs?.length === 8);
    await page.waitForFunction(() => YsEctCtrl.gInst().ectBsDt?.oreLs?.find(s => s.field === 1)?.id === 0);
    await page.waitForTimeout(1000);
    await page.screenshot({ path: path.join(output, 'legacy-mine.png') });
    await clean();
    await page.evaluate(() => ShopCtrl.gInst().openMarketUi(ShopConst.marketTab.hy));
    await page.waitForFunction(() => { const v = ViewMgr.gInst().getViewByName(ViewConst.marketUi); return v?.cur_type === 6 && v.listCollection?.source?.length > 0 && v.shopList?.getVirtualElementAt(0)?.data?.[0]; });
    await page.waitForTimeout(1000);
    await page.screenshot({ path: path.join(output, 'legacy-soul-market.png') });
    report.checks.push(cold ? 'Actual same-database restart retains904 heroes/955 capacity, collected legacy mine, corrected shelves and exact purchased souls' : 'Original mine and soul market panels display migrated state');
    assert.deepEqual(report.errors, []); assert.deepEqual(report.resources, []);
    report.passed = true;
    await fs.writeFile(fixtureFile, JSON.stringify(fixture));
  } catch (error) {
    report.passed = false; report.error = error.stack; process.exitCode = 1;
    if (page) await page.screenshot({ path: path.join(output, 'failure.png') }).catch(() => {});
  } finally {
    await fs.writeFile(path.join(output, 'report.json'), JSON.stringify(report, null, 2));
    await browser.close();
  }
  console.log(JSON.stringify({ output, passed: report.passed, checks: report.checks, error: report.error }));
}
main().catch(error => { console.error(error); process.exitCode = 1; });
