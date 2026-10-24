// Disposable fixtures only: isolated 19000/19001 and runtime-verification/game.db.
const assert = require('node:assert/strict'), fs = require('node:fs/promises'), path = require('node:path');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright-core');

async function main() {
  const { Db } = await import('../src/db/db.ts'), { Repo } = await import('../src/db/repo.ts');
  const { Player } = await import('../src/game/player.ts'), { createHero } = await import('../src/game/modules/hero.ts');
  const { GameData } = await import('../src/data/configLoader.ts');
  const { getDungeonSave } = await import('../src/game/services/dungeonState.ts');
  const { decode, ByteReader } = await import('../src/net/codec.ts');
  const stamp = Date.now(), root = path.resolve(__dirname, '../data/runtime-verification');
  const dbFile = path.join(root, 'game.db'), output = path.join(root, 'achieve-siege-browser-' + stamp);
  await fs.mkdir(output, { recursive: true });
  const report = { account: 'achieve_siege_' + stamp, dbFile, isolatedFixture: true, checks: [], tiers: [], errors: [], failedRequests: [] };
  const data = new GameData(path.resolve(__dirname, '../data/config'));
  const schemas = JSON.parse(await fs.readFile(path.join(__dirname, '../data/protocol/recv.json')));
  const json = value => JSON.stringify(value, (_, v) => typeof v === 'bigint' ? String(v) : v, 2);
  const withRepo = action => { const db = new Db(dbFile); try { return action(new Repo(db)); } finally { db.close(); } };
  const rid = withRepo(repo => {
    const account = repo.findOrCreateAccount({ account: report.account, zoneId: 1 });
    const p = new Player(repo, repo.createRole({ accountId: account.id, zoneId: 1, name: '成就' + String(stamp).slice(-6),
      lev: 94, career: 0, sex: 1, realm: 0, gold: 0 }));
    const hero = createHero(101010, 1, 100, 1), second = createHero(105010, 2, 30, 10);
    for (const h of [hero, second]) assert.ok(h.star <= Number(data.record('hero_data', 'heroBase', h.base_id).max_star));
    p.set('hero', { heroes: [hero, second], next_id: 3, max_num: 100, buy_count: 0 });
    p.set('formation', { pos: { '3': 1 } });
    p.set('arena', { point: 1500, seed: 1, free_count: 3, buy_count: 0, logs: [], total_count: 0 });
    p.set('adv', { layer: 9, bestLayer: 19, grid: {}, heroes: [], buffs: {}, killNum: 0, dayKey: '' });
    p.set('bag', { next_id: 1001, items: [{ id: 1000, base_id: 8000900, num: 1000, bind: 1 }] });
    const dungeon = getDungeonSave(p);
    dungeon.his['1010100'] = { dungeon_id: 1010100, count: 1, first_time: 1, is_pass_award: 0 };
    p.markDirty('dungeon'); assert.equal(p.flush(true), true); return p.rid;
  });
  report.rid = rid;
  const durable = () => withRepo(repo => ({ achieve: repo.loadModule(rid, 'achieve', {}),
    wallet: repo.loadModule(rid, 'wallet', {}), siege: repo.loadModule(rid, 'siege', {}),
    tactics: repo.loadModule(rid, 'tactics', {}), bag: repo.loadModule(rid, 'bag', {}) }));
  const browser = await chromium.launch({ channel: 'msedge', headless: true,
    args: ['--disable-background-timer-throttling', '--disable-renderer-backgrounding'] });
  const page = await browser.newPage({ viewport: { width: 900, height: 1000 } });
  const packets = []; let clockChanged = false;
  page.on('pageerror', e => report.errors.push(e.stack || e.message));
  page.on('requestfailed', r => report.failedRequests.push({ url: r.url(), error: r.failure()?.errorText }));
  page.on('response', r => { if (r.status() >= 400) report.failedRequests.push({ url: r.url(), status: r.status() }); });
  page.on('websocket', ws => ws.on('framereceived', frame => {
    if (typeof frame.payload === 'string') return;
    const b = Buffer.from(frame.payload), cmd = b.readUInt16LE(4);
    if (schemas[cmd]) packets.push({ cmd, data: decode(schemas[cmd], new ByteReader(b.subarray(6))) });
  }));
  const waitPacket = async (start, cmd) => {
    const end = Date.now() + 20000;
    while (Date.now() < end) { const got = packets.slice(start).find(p => p.cmd === cmd); if (got) return got.data; await page.waitForTimeout(50); }
    throw Error('Missing response ' + cmd);
  };
  const ask = async (cmd, payload = {}) => { const start = packets.length;
    await page.evaluate(({ cmd, payload }) => NetMgr.gInst().sendMsg(cmd, payload), { cmd, payload }); return waitPacket(start, cmd); };
  const login = async () => {
    await page.goto('http://127.0.0.1:19000/index.html');
    await page.waitForFunction(() => globalThis.LoginCtrl?.gLoginCtrl?.m_sltPoy);
    await page.evaluate(a => LoginCtrl.gInst().startLogin(a), report.account);
    await page.waitForFunction(() => !!LoginCtrl.gInst().m_curSelectServerData);
    await page.evaluate(() => LoginCtrl.gInst().connectServer());
    await page.waitForFunction(() => !!RoleCtrl.gInst().getRoleInfo() && HangupCtrl.gInst().m_curStageId > 0);
  };
  const claim = async (id, res) => { const start = packets.length;
    await page.evaluate(id => AcvCtrl.gInst().send12503(id), id); const got = await waitPacket(start, 12503); assert.equal(got.res, res); return got; };
  try {
    await login();
    const list = (await ask(12501)).achieve_list;
    const entry = id => list.find(a => a.id === id);
    assert.equal(entry(401).progress, 2); assert.equal(entry(401).status, 1);
    assert.equal(entry(402).progress, 2); assert.equal(entry(402).status, 0);
    assert.equal(entry(404).progress, 1); assert.equal(entry(3301).progress, 100); assert.equal(entry(1501).status, 1);
    assert.equal(entry(2801).status, 0); assert.equal(entry(1201).status, 0);
    assert.equal(entry(5780).status, 0); assert.equal(entry(5100).status, 0);
    assert.equal(entry(3601).progress, 19); assert.equal(entry(3601).status, 1); assert.equal(entry(3602).status, 0);
    assert.equal(entry(501).status, 0);
    await page.evaluate(() => { ViewMgr.gInst().closeExceptPointView({ [ViewConst.mainUpUi]: true }); AcvCtrl.gInst().openAcvAct(1); });
    await page.waitForFunction(() => ViewMgr.gInst().viewIsVisible(ViewConst.achieveActUi));
    await page.waitForTimeout(1500);
    await page.screenshot({ path: path.join(output, 'achievements-before.png') });
    const before = durable();
    await claim(401, 1); await claim(3301, 1); await claim(1501, 1);
    const settled = durable();
    const change = key => Number(settled.wallet.res?.[key] ?? 0) - Number(before.wallet.res?.[key] ?? 0);
    assert.equal(change('-3'), 300); assert.equal(change('-2'), 200000);
    for (const id of [401, 3301, 1501]) assert.equal(settled.achieve.entries[id].status, 2);
    const protectedState = json(settled); await claim(401, 0); await claim(402, 0); assert.equal(json(durable()), protectedState);
    await page.waitForFunction(expected => Number(RoleCtrl.gInst().getRoleInfo().coin) === expected.coin &&
      Number(RoleCtrl.gInst().getRoleInfo().gold) === expected.gold, { coin: settled.wallet.res['-2'], gold: settled.wallet.res['-3'] });
    report.checks.push('Native achievement controller claims exact 300 gold and 200000 coin; unearned and duplicate claims change nothing');
    await login(); const reloaded = (await ask(12501)).achieve_list;
    for (const id of [401, 3301, 1501]) assert.equal(reloaded.find(a => a.id === id).status, 2);
    assert.equal(json(durable()), protectedState);
    report.checks.push('Claimed states and exact resources survive native relogin');
    await claim(5780, 0); await claim(5100, 0);
    await ask(10110, { cmd: '设等级 95' });
    const at95 = (await ask(12501)).achieve_list;
    assert.equal(at95.find(a => a.id === 5780).status, 1); assert.equal(at95.find(a => a.id === 5100).status, 0);
    await claim(5780, 1); await claim(5780, 0);
    const stones = () => durable().bag.items.filter(i => i.base_id === 8000900).reduce((n, i) => n + i.num, 0);
    const firstTier = (await ask(12701)).progress_list.find(p => p.color === 4);
    assert.deepEqual(firstTier.loss, []);
    const stoneCost = 0, stoneBefore = stones();
    const activationStart = packets.length;
    const activated = await ask(12702, { color: 4 }); assert.equal(activated.res, 1);
    const pushed = await waitPacket(activationStart, 12501);
    assert.equal(pushed.achieve_list.find(a => a.id === 5401).progress, 1);
    assert.equal(pushed.achieve_list.find(a => a.id === 5501).status, 0);
    assert.equal(stones(), stoneBefore - stoneCost);
    await claim(5401, 1); assert.equal(stones(), stoneBefore - stoneCost + 2);
    await claim(3601, 1); assert.equal(durable().achieve.entries[3601].status, 2);
    await ask(10110, { cmd: '设等级 139' });
    assert.equal((await ask(12501)).achieve_list.find(a => a.id === 5100).status, 0); await claim(5100, 0);
    await ask(10110, { cmd: '设等级 140' });
    assert.equal((await ask(12501)).achieve_list.find(a => a.id === 5100).status, 1); await claim(5100, 1);
    const extraState = json(durable()); await login(); await ask(12501); assert.equal(json(durable()), extraState);
    report.checks.push('Native level 94/95/139/140 unlock boundaries, actual orange activation push, exact stones, mausoleum claim and relogin');
    await ask(10110, { cmd: '设等级 160' }); await ask(12501);
    clockChanged = true; await ask(10110, { cmd: '设服务器时间 2026-10-22 10:00:00' });
    const info = await ask(31901, { type: 0 }); assert.equal(info.status, 1);
    assert.equal((await ask(31911, { list: [{ type: 41, city_id: 0, pos_list: [{ pos: 3, id: 1 }] }] })).res, 1);
    const cities = [4, 3, 2, 1].map(type => Number(Object.entries(data.sheet('kf_city_data', 'info')).find(([id, row]) =>
      Number(row.city_type) === type && info.city_list.find(c => c.city_id === Number(id))?.realm !== info.my_realm)[0]));
    let firstRecord;
    for (const [i, cityId] of cities.entries()) {
      assert.equal((await ask(31914, { city_id: cityId, type: 41 })).res, 1);
      const saved = withRepo(repo => { const g = JSON.parse(repo.getGlobal('siege'));
        const combat = g.cities[cityId].combats.findLast(c => c.rid === rid); return { combat, record: repo.getBattleRecord(1, combat.recordId) }; });
      const heroes = saved.record.role_list[1].hero_list;
      assert.ok(heroes.length > 0); assert.ok(heroes.every(h => h.lev === [100,160,240,320][i] && h.star === [5,6,8,10][i]));
      assert.ok(saved.combat.dmg > 0);
      report.tiers.push({ cityId, level: i + 1, enemies: heroes.map(h => ({ id: h.id, base_id: h.base_id, lev: h.lev, star: h.star, hp: h.hp_max, atk: h.atk })), damage: saved.combat.dmg });
      if (i === 0) firstRecord = { ...saved, cityId };
    }
    report.checks.push('Real native dispatch saves four independently increasing city tiers with positive actual damage');
    await page.evaluate(() => {
      ViewMgr.gInst().closeExceptPointView({ [ViewConst.mainUpUi]: true });
      GlobalCtrl.gInst().curSpeedIndex = GlobalCtrl.gInst().maxSpeedIndex;
      globalThis.__siegeBalanceFinished = null; const mgr = EntityMgr.gInst(), finish = mgr.finishRoundFight;
      mgr.finishRoundFight = function(...args) {
        if (this.getIsFighting()) { const record = FightCtrl.gInst().m_roundFightData;
          __siegeBalanceFinished = record.role_list.flatMap((r, i) => r.hero_list.map(h => {
            const a = this.getHeroById(h.id, i + 1), hp = a?.getFightAttri('curHp');
            return { group: i + 1, id: h.id, hp: Number(hp?.dataNum ?? hp ?? 0), dead: !a || a.getIsDead() };
          })); }
        return finish.apply(this, args);
      };
    });
    const start = packets.length;
    await page.evaluate(id => SiegeCtrl.gInst().clickVd({ lowInt: id, highInt: 0 }), firstRecord.combat.recordId);
    const record = await waitPacket(start, 14002); assert.equal(record.type, 30);
    let cursor = '', moved = Date.now(); const begin = Date.now();
    while (!await page.evaluate(() => !!__siegeBalanceFinished)) {
      const current = await page.evaluate(() => { const m = EntityMgr.gInst(); return [m.m_curRoundIndex,m.m_curFrameParentIndex,m.m_curFrameChildIndex]; });
      if (json(current) !== cursor) { cursor = json(current); moved = Date.now(); }
      assert.ok(Date.now() - moved < 60000, 'Siege playback stalled ' + cursor);
      assert.ok(Date.now() - begin < 360000, 'Siege playback timeout'); await page.waitForTimeout(250);
    }
    report.finished = await page.evaluate(() => __siegeBalanceFinished);
    for (const actor of report.finished) { const hp = Number((actor.group === 1 ? firstRecord.record.our_hp_left : firstRecord.record.foe_hp_left)[actor.id]);
      assert.equal(actor.hp, hp); assert.equal(actor.dead, hp <= 0); }
    await page.screenshot({ path: path.join(output, 'siege-finished.png') });
    report.checks.push('Native siege replay completes with exact final HP and death matching durable battle');
    const final = durable(); await login(); await ask(31912); assert.equal(json(durable()), json(final));
    assert.deepEqual(report.errors, []); assert.deepEqual(report.failedRequests, []); report.passed = true;
  } catch (error) { report.failure = error.stack || String(error); process.exitCode = 1;
    report.clientState = await page.evaluate(() => { const m = globalThis.EntityMgr?.gInst();
      if (!m) return null; const state = {}; for (const key of Object.keys(m)) {
        const value = m[key]; if (value === null || ['number','boolean','string'].includes(typeof value)) state[key] = value;
        else if (Array.isArray(value)) state[key] = { length: value.length };
      } return state; }).catch(() => null);
    await page.screenshot({ path: path.join(output, 'failure.png') }).catch(() => {});
  } finally {
    if (clockChanged) { try { await ask(10110, { cmd: '恢复服务器时间' }); report.clockRestored = true; }
      catch (error) { report.clockFailure = String(error); report.passed = false; process.exitCode = 1; } }
    await fs.writeFile(path.join(output, 'report.json'), json(report));
    await fs.writeFile(path.join(output, 'packets.json'), json(packets));
    await browser.close(); console.log(json({ output, ...report }));
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
