// Native BWXX cultivation previews, all red-horse stages, stacked-horse isolation and SQLite persistence.
const assert = require('node:assert/strict'), fs = require('node:fs/promises'), path = require('node:path');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright-core');

async function main() {
  const { Db } = await import('../src/db/db.ts'), { Repo } = await import('../src/db/repo.ts');
  const { Player } = await import('../src/game/player.ts'), { createHero } = await import('../src/game/modules/hero.ts');
  const { grantHorse } = await import('../src/game/modules/horse.ts');
  const { addItem, getBag, getExattr } = await import('../src/game/services/item.ts');
  const { addByLabel, getByLabel } = await import('../src/game/services/wallet.ts');
  const { decode, ByteReader } = await import('../src/net/codec.ts');
  const stamp = Date.now(), root = path.resolve(__dirname, '../data/runtime-verification');
  const dbFile = path.join(root, 'game.db'), output = path.join(root, 'horse-cultivation-browser-' + stamp);
  await fs.mkdir(output, { recursive: true });
  const report = { account: 'horse_cultivate_' + stamp, checks: [], errors: [], failedRequests: [], dbFile };
  const schemas = JSON.parse(await fs.readFile(path.join(__dirname, '../data/protocol/recv.json')));
  const db = new Db(dbFile); let red, blue;
  try {
    const repo = new Repo(db), a = repo.findOrCreateAccount({ account: report.account, zoneId: 1 });
    const p = new Player(repo, repo.createRole({ accountId: a.id, zoneId: 1, name: '养马' + String(stamp).slice(-6), lev: 160, career: 0, sex: 1, realm: 0, gold: 0 }));
    report.rid = p.rid;
    const hero = createHero(105010, 1, 100, 12);
    hero.seal_list = [{ id: 800, base_id: 6001010, pos: 1, exattr: [{ type: 11, value: 0, target: 0, desc: '' }] }];
    hero.dragon_seal_list = [{ pos: 1, dragon_seal_lev: 0, dragon_destiny_lev: 0 }];
    p.set('hero', { heroes: [hero], next_id: 2, max_num: 100, buy_count: 0 });
    p.set('formation', { pos: { '1': 1 } }); addByLabel(p, 'gold', 1000); addByLabel(p, 'horse_exp', 25000); addByLabel(p, 'seal_destiny_exp', 80);
    red = grantHorse(p, 7000302).id; blue = addItem(p, 7000101, 3).id; addItem(p, 7001302, 480);
    assert.equal(p.flush(true), true);
  } finally { db.close(); }
  function durable() {
    const d = new Db(dbFile); try {
      const repo = new Repo(d), p = new Player(repo, repo.getRole(report.rid));
      const attrs = i => [9, 10, 14].map(k => getExattr(i.exattr, k));
      const hero = p.get('hero', () => null).heroes[0];
      return { gold: getByLabel(p, 'gold'), grass: getByLabel(p, 'horse_exp'), destiny: getByLabel(p, 'seal_destiny_exp'),
        seal: { lev: getExattr(hero.seal_list[0].exattr, 11), dragon: hero.dragon_seal_list[0].dragon_destiny_lev },
        bag: getBag(p).items.map(i => ({ id: i.id, base: i.base_id, num: i.num, attrs: attrs(i) })).sort((a, b) => a.id - b.id),
        horses: p.get('hero', () => null).heroes[0].horse_list?.map(i => ({ id: i.id, pos: i.pos, attrs: attrs(i) })).sort((a, b) => a.pos - b.pos) || [] };
    } finally { d.close(); }
  }
  const browser = await chromium.launch({ channel: 'msedge', headless: true }); let page, packets = [];
  const model = () => page.evaluate(() => {
    const r = RoleCtrl.gInst().getRoleInfo(), b = BackpackCtrl.gInst();
    const attrs = i => [9, 10, 14].map(k => Number(b.getExattrVByK(i.exattr, k)));
    const hero = HeroCtrl.gInst().getHeroDataByHeroId(1);
    const seal = hero.seal_list?.[0];
    return { gold: Number(r.gold), grass: Number(r.attr_hrs_exp), destiny: Number(r.destiny),
      seal: { lev: seal ? Number(b.getExattrVByK(seal.exattr, 11)) : 0 },
      bag: b.itemDic.map(i => ({ id: Number(i.id), base: Number(i.base_id), num: Number(i.quantity), attrs: attrs(i) })).sort((a, b) => a.id - b.id),
      horses: (HeroCtrl.gInst().getHeroDataByHeroId(1).horse_list || []).map(i => ({ id: Number(i.id), pos: Number(i.pos), attrs: attrs(i) })).sort((a, b) => a.pos - b.pos) };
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
    await page.evaluate(a => LoginCtrl.gInst().startLogin(a), report.account);
    await page.waitForFunction(() => !!LoginCtrl.gInst().m_curSelectServerData);
    await page.evaluate(() => LoginCtrl.gInst().connectServer());
    await page.waitForFunction(() => !!HeroCtrl.gInst().getHeroDataByHeroId(1) && BackpackCtrl.gInst().itemDic?.length > 0);
  }
  async function check(name, cmd, args, expected, res = 1) {
    const start = packets.length;
    await page.evaluate(({ cmd, args }) => {
      const ctrl = HeroCtrl.gInst();
      if (cmd === 20059 || cmd === 20060) {
        const h = ctrl.getHeroDataByHeroId(args[0]).horse_list.find(i => i.pos === args[1]);
        ctrl.hrsDt = { ...h, hero_id: args[0] };
      }
      ctrl['sd' + cmd](...args);
    }, { cmd, args });
    let response; for (let i = 0; i < 200; i++) { response = packets.slice(start).find(p => p.cmd === cmd); if (response) break; await page.waitForTimeout(50); }
    assert.ok(response, name + ' response'); assert.equal(response.data.res, res, name);
    for (let i = 0; i < 100; i++) { if (JSON.stringify(await model()) === JSON.stringify(expected)) break; await page.waitForTimeout(50); }
    const clientExpected = structuredClone(expected); delete clientExpected.seal.dragon;
    assert.deepEqual(await model(), clientExpected, name + ' client'); assert.deepEqual(durable(), expected, name + ' SQLite');
    report.checks.push({ name, response: response.data, expected: structuredClone(expected) });
  }
  let expected = durable();
  try {
    await login();
    const projectClient = value => { const projected = structuredClone(value); delete projected.seal.dragon; return projected; };
    assert.deepEqual(await model(), projectClient(expected));
    const leftover = Math.max(...expected.bag.map(i => i.id)) + 1;
    expected.bag.find(i => i.id === blue).num = 1; expected.bag.push({ id: leftover, base: 7000101, num: 2, attrs: [0, 0, 0] });
    expected.horses.push({ id: blue, pos: 1, attrs: [0, 0, 0] });
    await check('wearing one horse separates it from the other two in its stack', 20055, [1, 1, blue], expected);
    const level = (lev, grass) => { expected.bag.find(i => i.id === blue).attrs[0] = lev; expected.horses.find(i => i.id === blue).attrs[0] = lev; expected.grass = grass; };
    level(1, 19000); await check('single upgrade changes only one horse', 20059, [1, 1], expected);
    level(2, 12000); await check('second native single upgrade', 20059, [1, 1], expected);
    level(3, 4000); await check('third native single upgrade', 20059, [1, 1], expected);
    await check('unaffordable upgrade consumes nothing', 20059, [1, 1], expected, 0);
    expected.horses.push({ id: red, pos: 2, attrs: [0, 0, 0] }); await check('wear red horse in second slot', 20055, [1, 2, red], expected);
    for (let step = 0; step < 30; step++) {
      const preview = await page.evaluate(() => {
        const ctrl = HeroCtrl.gInst(), h = ctrl.getHeroDataByHeroId(1).horse_list.find(i => i.pos === 2);
        let result; const original = ctrl.sendEvent;
        ctrl.sendEvent = function(type, ...args) { if (type === HeroConst.EVT32) result = { star: args[0].nextStar, stage: args[0].nStage, pieces: Number(args[0].costList[0].needNum) }; return original.call(this, type, ...args); };
        try { ctrl.upHrsTrnDt(h, HeroConst.ETrnOp.op1); } finally { ctrl.sendEvent = original; }
        return result;
      });
      assert.equal(preview.star, Math.floor((step + 1) / 10)); assert.equal(preview.stage, (step + 1) % 10);
      const shard = expected.bag.find(i => i.base === 7001302); shard.num -= preview.pieces;
      if (!shard.num) expected.bag = expected.bag.filter(i => i !== shard);
      expected.bag.find(i => i.id === red).attrs = [0, preview.star, preview.stage];
      expected.horses.find(i => i.id === red).attrs = [0, preview.star, preview.stage];
      await check('red horse native preview and ascension step ' + (step + 1), 20060, [1, 2], expected);
    }
    await check('three-star cap cannot charge more shards', 20060, [1, 2], expected, 0);
    assert.equal(expected.bag.some(i => i.base === 7001302), false);
    const destinyPreview = await page.evaluate(() => HeroCtrl.gInst().gBqMgCostLs(1, 0, 1).map(i => ({ base: Number(i.base_id), num: Number(i.needNum) })));
    assert.deepEqual(destinyPreview, [{ base: 76, num: 78 }]); report.checks.push({ name: 'native destiny preview is seventy-eight destiny stones for two levels', awards: destinyPreview });
    expected.destiny = 2; expected.seal = { lev: 2, dragon: 2 };
    await check('20065 native destiny batch changes only the seal and destiny stones', 20065, [1, 1, 10], expected);
    await check('unaffordable destiny batch never consumes horse grass', 20065, [1, 1, 1], expected, 0);
    await page.close(); await login(); assert.deepEqual(await model(), projectClient(expected)); assert.deepEqual(durable(), expected);
    report.checks.push({ name: 'relogin retains all thirty stages, exact grass and isolated blue horse stack' });
    await page.evaluate(() => { const ctrl = HeroCtrl.gInst(); ctrl.opHrsTrn(ctrl.getHeroDataByHeroId(1).horse_list.find(i => i.pos === 2)); });
    await page.waitForFunction(() => !!ViewMgr.gInst().getViewByName(ViewConst.hrsTrn));
    await page.waitForTimeout(1000); await page.screenshot({ path: path.join(output, 'red-horse-three-stars.png') });
    assert.deepEqual(report.errors, []); assert.deepEqual(report.failedRequests, []); report.passed = true;
  } catch (error) { report.failure = error.stack || String(error); throw error; }
  finally { await fs.writeFile(path.join(output, 'report.json'), JSON.stringify(report, null, 2)); await browser.close(); console.log(JSON.stringify({ output, ...report })); }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
