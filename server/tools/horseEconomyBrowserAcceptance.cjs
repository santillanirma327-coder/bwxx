// Fixed isolated database and ports; compare real BWXX refund previews with client and durable balances.
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright-core');

async function main() {
  const { Db } = await import('../src/db/db.ts'), { Repo } = await import('../src/db/repo.ts');
  const { Player } = await import('../src/game/player.ts'), { createHero } = await import('../src/game/modules/hero.ts');
  const { grantHorse } = await import('../src/game/modules/horse.ts');
  const { addItem, getBag } = await import('../src/game/services/item.ts');
  const { addByLabel, getByLabel } = await import('../src/game/services/wallet.ts');
  const { decode, ByteReader } = await import('../src/net/codec.ts');
  const stamp = Date.now(), root = path.resolve(__dirname, '../data/runtime-verification');
  const dbFile = path.join(root, 'game.db'), output = path.join(root, 'horse-economy-browser-' + stamp);
  await fs.mkdir(output, { recursive: true });
  const report = { account: 'horse_economy_' + stamp, dbFile, checks: [], errors: [], failedRequests: [] };
  const schemas = JSON.parse(await fs.readFile(path.join(__dirname, '../data/protocol/recv.json')));
  const db = new Db(dbFile); let ids;
  try {
    const repo = new Repo(db), account = repo.findOrCreateAccount({ account: report.account, zoneId: 1 });
    const row = repo.createRole({ accountId: account.id, zoneId: 1, name: '马返' + String(stamp).slice(-6), lev: 160, career: 0, sex: 1, realm: 0, gold: 0 });
    report.rid = row.rid; const p = new Player(repo, row);
    p.set('hero', { heroes: [createHero(105010, 1, 100, 12)], next_id: 2, max_num: 100, buy_count: 0 });
    p.set('formation', { pos: { '1': 1 } }); addByLabel(p, 'gold', 1000);
    ids = {
      fragment: addItem(p, 7001101, 10).id,
      resolve: grantHorse(p, 7000101, 7, 2, 0).id,
      reborn: grantHorse(p, 7000301, 7, 1, 4).id,
      stack: addItem(p, 7000201, 3).id,
      equipped: grantHorse(p, 7000102, 3, 1, 0).id,
    };
    const mount = getBag(p).items.find(i => i.id === ids.equipped);
    p.get('hero', () => null).heroes[0].horse_list = [{ id: mount.id, base_id: mount.base_id, pos: 1, exattr: mount.exattr }];
    p.markDirty('hero'); assert.equal(p.flush(true), true);
  } finally { db.close(); }
  const durable = () => {
    const db = new Db(dbFile); try {
      const repo = new Repo(db), p = new Player(repo, repo.getRole(report.rid));
      return { gold: getByLabel(p, 'gold'), soul: getByLabel(p, 'horse_soul'), grass: getByLabel(p, 'horse_exp'),
        items: getBag(p).items.map(i => ({ id: i.id, base: i.base_id, num: i.num })).sort((a, b) => a.id - b.id) };
    } finally { db.close(); }
  };
  const browser = await chromium.launch({ channel: 'msedge', headless: true }); let page, packets = [];
  const model = () => page.evaluate(() => {
    const r = RoleCtrl.gInst().getRoleInfo();
    return { gold: Number(r.gold), soul: Number(r.attr_hrs), grass: Number(r.attr_hrs_exp),
      items: BackpackCtrl.gInst().itemDic.map(i => ({ id: Number(i.id), base: Number(i.base_id), num: Number(i.quantity) })).sort((a, b) => a.id - b.id) };
  });
  async function login() {
    page = await browser.newPage({ viewport: { width: 900, height: 1000 } }); packets = [];
    page.on('websocket', ws => ws.on('framereceived', frame => {
      if (typeof frame.payload === 'string') return; const b = Buffer.from(frame.payload); if (b.length < 6) return;
      const cmd = b.readUInt16LE(4); if (schemas[cmd]) packets.push({ cmd, data: decode(schemas[cmd], new ByteReader(b.subarray(6))) });
    }));
    page.on('pageerror', e => report.errors.push(e.stack || e.message));
    page.on('requestfailed', r => report.failedRequests.push({ url: r.url(), error: r.failure()?.errorText }));
    page.on('response', r => { if (r.status() >= 400) report.failedRequests.push({ url: r.url(), status: r.status() }); });
    await page.goto('http://127.0.0.1:19000/index.html');
    await page.waitForFunction(() => globalThis.LoginCtrl?.gLoginCtrl?.m_sltPoy);
    await page.evaluate(account => LoginCtrl.gInst().startLogin(account), report.account);
    await page.waitForFunction(() => !!LoginCtrl.gInst().m_curSelectServerData);
    await page.evaluate(() => LoginCtrl.gInst().connectServer());
    await page.waitForFunction(() => !!RoleCtrl.gInst().getRoleInfo() && !!HeroCtrl.gInst().getHeroDataByHeroId(1) && BackpackCtrl.gInst().itemDic?.length > 0);
  }
  async function check(name, cmd, list, res, mutate) {
    const expected = structuredClone(durable()); if (mutate) mutate(expected);
    const start = packets.length;
    await page.evaluate(({ cmd, list }) => HeroCtrl.gInst()['sd' + cmd](list), { cmd, list });
    let response; for (let i = 0; i < 200; i++) {
      response = packets.slice(start).find(p => p.cmd === cmd); if (response) break; await page.waitForTimeout(50);
    }
    assert.ok(response, name + ' response'); assert.equal(response.data.res, res, name);
    for (let i = 0; i < 100; i++) { if (JSON.stringify(await model()) === JSON.stringify(expected)) break; await page.waitForTimeout(50); }
    assert.deepEqual(await model(), expected, name + ' client'); assert.deepEqual(durable(), expected, name + ' SQLite');
    report.checks.push({ name, response: response.data, expected });
  }
  async function preview(id, reborn) {
    return page.evaluate(({ id, reborn }) => HeroCtrl.gInst().gHrsOpAwrds(BackpackCtrl.gInst().GetItemById(id), reborn ? HeroConst.EReborn.op1 : HeroConst.EReborn.op0)
      .map(i => ({ base: Number(i.base_id), num: Number(i.quantity) })), { id, reborn });
  }
  const remove = (s, id) => { s.items = s.items.filter(i => i.id !== id); };
  try {
    await login();
    assert.deepEqual(await model(), durable());
    await check('excess fragments never create souls', 20061, [{ id: ids.fragment, num: 11 }], 0);
    await check('invalid mixed batch never charges or deletes the valid horse', 20062, [{ id: ids.reborn, num: 1 }, { id: 999999, num: 1 }], 0);
    for (const cmd of [20061, 20062]) await check('equipped mount is protected ' + cmd, cmd, [{ id: ids.equipped, num: 1 }], 0);
    await check('three fragments give exactly eighteen souls', 20061, [{ id: ids.fragment, num: 3 }], 1, s => { s.items.find(i => i.id === ids.fragment).num -= 3; s.soul += 18; });
    const resolvePreview = await preview(ids.resolve, false);
    assert.deepEqual(resolvePreview, [{ base: 74, num: 480 }, { base: 75, num: 63000 }]);
    report.checks.push({ name: 'native trained-horse decomposition preview', awards: resolvePreview });
    await check('trained mount decomposition matches native soul and grass preview', 20061, [{ id: ids.resolve, num: 1 }], 1, s => { remove(s, ids.resolve); s.soul += 480; s.grass += 63000; });
    await check('decomposed instance cannot be replayed', 20061, [{ id: ids.resolve, num: 1 }], 0);
    const rebornPreview = await preview(ids.reborn, true);
    const shard = rebornPreview.find(i => i.base === 7001301), grass = rebornPreview.find(i => i.base === 75);
    assert.equal(shard.num, 212); assert.ok(grass.num > 0); report.checks.push({ name: 'native stage-four reborn preview', awards: rebornPreview });
    await check('reborn consumes stage-four mount and exactly matches native refund', 20062, [{ id: ids.reborn, num: 1 }], 1, s => {
      remove(s, ids.reborn); s.gold -= 50; s.grass += grass.num;
      // New shard instance receives the next bag ID; read it only after response below.
      s.items.push({ id: Math.max(...s.items.map(i => i.id), ids.reborn, ids.resolve) + 1, base: 7001301, num: 212 }); s.items.sort((a, b) => a.id - b.id);
    });
    await check('reborn replay cannot return shards again or charge again', 20062, [{ id: ids.reborn, num: 1 }], 0);
    await check('native duplicate stack rows aggregate into two horses', 20061, [{ id: ids.stack, num: 1 }, { id: ids.stack, num: 1 }], 1, s => { s.items.find(i => i.id === ids.stack).num -= 2; s.soul += 1440; });
    const final = durable(); await page.close(); await login(); assert.deepEqual(await model(), final); assert.deepEqual(durable(), final);
    assert.equal((await page.evaluate(id => HeroCtrl.gInst().getHeroDataByHeroId(1).horse_list[0].id, ids.equipped)), ids.equipped);
    report.checks.push({ name: 'relogin retains all exact resources, surviving instances and protected equipment' });
    await page.evaluate(() => HeroCtrl.gInst().opHrsRsv()); await page.waitForTimeout(1500);
    await page.screenshot({ path: path.join(output, 'horse-recycling.png') });
    assert.deepEqual(report.errors, []); assert.deepEqual(report.failedRequests, []); report.passed = true;
  } catch (error) { report.failure = error.stack || String(error); throw error; }
  finally { await fs.writeFile(path.join(output, 'report.json'), JSON.stringify(report, null, 2)); await browser.close(); console.log(JSON.stringify({ output, ...report })); }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
