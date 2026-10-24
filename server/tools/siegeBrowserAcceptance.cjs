// Disposable account on the isolated 19000/19001 server; no reference-server account is used.
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright-core');

async function main() {
  const { WsClient } = await import('../src/net/wsClient.ts');
  const { encodeFrame, decode, ByteReader } = await import('../src/net/codec.ts');
  const { Db } = await import('../src/db/db.ts');
  const { Repo } = await import('../src/db/repo.ts');
  const { createHero } = await import('../src/game/modules/hero.ts');
  const schemas = async name => JSON.parse(await fs.readFile(path.resolve(__dirname, `../data/protocol/${name}.json`)));
  const send = await schemas('send'), recv = await schemas('recv');
  const stamp = Date.now(), account = `siege_native_${stamp}`, origin = 'http://127.0.0.1:19000';
  const output = path.resolve(__dirname, `../data/runtime-verification/siege-browser-${stamp}`);
  await fs.mkdir(output, { recursive: true });
  const report = { account, origin, errors: [], failedRequests: [], checks: [] }, packets = [];
  const json = value => JSON.stringify(value, (_, v) => typeof v === 'bigint' ? String(v) : v, 2);
  const watch = frame => { const cmd = frame.readUInt16LE(4); if (recv[cmd]) packets.push({ cmd, data: decode(recv[cmd], new ByteReader(frame.subarray(6))) }); };
  const waitPacket = async (start, cmd) => {
    for (let i = 0; i < 200; i++) {
      const packet = packets.slice(start).find(p => p.cmd === cmd); if (packet) return packet.data;
      await new Promise(resolve => setTimeout(resolve, 50));
    }
    throw Error(`Missing packet ${cmd}`);
  };
  let rid, cityId = 5, changedClock = false;
  const client = new WsClient({ url: 'ws://127.0.0.1:19001' }); client.on('message', watch);
  const ask = async (cmd, args = {}) => { const start = packets.length; client.sendBinary(encodeFrame(cmd, send[cmd], args, { fillDefaults: true })); return waitPacket(start, cmd); };
  try {
    await client.connect(); await ask(10012); await ask(10000, { account, pf: 'release', zoneid: 1 });
    const result = await ask(10004, { realm: 0, career: 0, sex: 1, name: `城${String(stamp).slice(-6)}`, reg_pf: 'release', zone_id: 1 });
    assert.equal(result.code, 1); rid = Number(result.id);
  } finally { client.close(); }
  const dbFile = path.resolve(__dirname, '../data/runtime-verification/game.db');
  const db = new Db(dbFile);
  try {
    const repo = new Repo(db);
    assert.equal(repo.getRole(rid).account_id, repo.findOrCreateAccount({ account, zoneId: 1 }).id);
    repo.updateRoleFields(rid, { lev: 160, vip_lev: 3 });
    repo.saveModule(rid, 'hero', { heroes: [createHero(105010, 1, 100, 10), createHero(105060, 2, 100, 10)], next_id: 3, max_num: 100, buy_count: 0 });
    repo.saveModule(rid, 'formation', { pos: { '6': 1 } });
    repo.saveModule(rid, 'artifact', { owned: { '13020010': 1 }, equips: { '1': { id: 13020010, help_id: 0, lev: 1, star: 0, change_lev: 0 } } });
    repo.saveModule(rid, 'wallet', { res: { '-89': 4999, '-47': 25000 } });
  } finally { db.close(); }
  const browser = await chromium.launch({ channel: 'msedge', headless: true, args: ['--disable-background-timer-throttling', '--disable-renderer-backgrounding'] });
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  const saved = () => {
    const db = new Db(dbFile); try {
      const repo = new Repo(db), global = JSON.parse(repo.getGlobal('siege'));
      const combat = global.cities[String(cityId)].combats.findLast(c => c.rid === rid);
      return { global, siege: repo.loadModule(rid, 'siege', null), wallet: repo.loadModule(rid, 'wallet', null),
        bag: repo.loadModule(rid, 'bag', null), shop: repo.loadModule(rid, 'shop', null),
        formation: repo.loadModule(rid, 'formation', null), combat, record: combat && repo.getBattleRecord(1, combat.recordId) };
    } finally { db.close(); }
  };
  try {
    page.on('websocket', ws => ws.on('framereceived', frame => { if (typeof frame.payload !== 'string') watch(Buffer.from(frame.payload)); }));
    page.on('pageerror', e => report.errors.push(e.stack || e.message));
    page.on('requestfailed', r => report.failedRequests.push({ url: r.url(), error: r.failure()?.errorText }));
    page.on('response', r => { if (r.status() >= 400) report.failedRequests.push({ url: r.url(), status: r.status() }); });
    const nativeAsk = async (cmd, data = {}) => {
      const start = packets.length; await page.evaluate(({ cmd, data }) => {
        for (const key of ['id', 'record_id']) if (data[key] !== undefined && cmd !== 12101) {
          const n = Number(data[key]); data[key] = { lowInt: n % 4294967296, highInt: Math.floor(n / 4294967296) };
        }
        NetMgr.gInst().sendMsg(cmd, data);
      }, { cmd, data }); return waitPacket(start, cmd);
    };
    const login = async () => {
      await page.goto(origin + '/index.html'); await page.waitForFunction(() => globalThis.LoginCtrl?.gLoginCtrl?.m_sltPoy);
      await page.evaluate(account => LoginCtrl.gInst().startLogin(account), account);
      await page.waitForFunction(() => !!LoginCtrl.gInst().m_curSelectServerData); await page.evaluate(() => LoginCtrl.gInst().connectServer());
      await page.waitForFunction(() => !!RoleCtrl.gInst().getRoleInfo() && HangupCtrl.gInst().m_curStageId > 0);
    };
    await login();
    changedClock = true;
    await nativeAsk(10110, { cmd: '设服务器时间 2026-10-20 10:00:00' });
    const info = await nativeAsk(31901, { type: 0 });
    assert.equal(info.status, 1);
    await page.waitForFunction(() => SiegeCtrl.gInst().opStatus === 1 && !!SiegeCtrl.gInst().infoDt);
    await page.evaluate(() => SiegeCtrl.gInst().opSiegeUi());
    await page.waitForFunction(() => ViewMgr.gInst().viewIsVisible(ViewConst.siegeUi));
    assert.equal((await nativeAsk(31911, { list: [
      { type: 41, city_id: 0, pos_list: [{ pos: 1, id: 1 }] }, { type: 42, city_id: 0, pos_list: [{ pos: 4, id: 2 }] },
    ] })).res, 1);
    assert.equal((await nativeAsk(31914, { city_id: info.my_realm, type: 41 })).res, 1);
    // Existing global state can already belong to this realm: choose a neutral/opposing city for this new role.
    const city = info.city_list.find(c => c.city_id > 4 && c.realm !== info.my_realm)?.city_id;
    assert.ok(city, 'No opposing/neutral city is available');
    cityId = city;
    assert.equal((await nativeAsk(31914, { city_id: city, type: 42 })).res, 1);
    const battleSave = saved(); assert.ok(battleSave.combat); assert.ok(battleSave.combat.dmg > 0);
    const militaryGain = Math.max(10, Math.trunc(battleSave.combat.dmg / 10000) * 10);
    assert.equal(battleSave.wallet.res['-89'], 4999 + militaryGain); assert.equal(battleSave.wallet.res['-47'], 25000);
    await page.waitForFunction(expected => RoleCtrl.gInst().getRoleInfo().military_exploit === expected, 4999 + militaryGain);
    report.checks.push('actual siege damage increases military merit immediately in native RoleInfo and leaves expedition exploit unchanged');
    assert.equal(battleSave.record.role_list[0].ga_list.length, 1);
    assert.equal(battleSave.siege.emb['42'].snapshot.artifacts.length, 1);
    assert.deepEqual(battleSave.record.role_list[0].hero_list.map(h => [h.id, h.pos]), [[2, 4]]);
    assert.deepEqual(battleSave.formation.pos, { '6': 1 });
    await page.evaluate(id => SiegeCtrl.gInst().selectCity(id), city);
    await page.waitForFunction(id => ViewMgr.gInst().viewIsVisible(ViewConst.siegeCtIFUi) && SiegeCtrl.gInst().curCtInfo?.cityId === id, city);
    const list = await nativeAsk(31903, { city_id: city, combat_seq: 1 }); assert.equal(list.total_combat_seq, -1);
    assert.ok(list.combat_list.some(c => Number(c.id) === battleSave.combat.recordId));
    await page.waitForFunction(id => SiegeCtrl.gInst().scmd31903?.city_id === id, city);
    const historyStart = packets.length;
    await page.evaluate(() => SiegeCtrl.gInst().cAttBossTab(1));
    await waitPacket(historyStart, 31903);
    await page.waitForFunction(() => SiegeCtrl.gInst().cBAttPage === 1);
    await page.screenshot({ path: path.join(output, 'city.png') });
    const versus = await nativeAsk(31906, { city_id: city, id: battleSave.combat.recordId });
    assert.equal(versus.role_list.length, 2);
    await page.waitForFunction(() => ViewMgr.gInst().viewIsVisible(ViewConst.sTVsIFUi));
    await page.screenshot({ path: path.join(output, 'versus.png') });
    await page.evaluate(() => SiegeCtrl.gInst().closeView(ViewConst.sTVsIFUi));
    const detail = await nativeAsk(31907, { city_id: city, id: battleSave.combat.recordId, type: 1 });
    assert.equal(detail.role_list[0].hero_list[0].id, 2); assert.equal(Number(detail.role_list[0].dmg), battleSave.combat.dmg);
    await page.waitForFunction(() => ViewMgr.gInst().viewIsVisible(ViewConst.sVdItUi));
    await page.screenshot({ path: path.join(output, 'replay-detail.png') });
    report.checks.push('native siege map, real second-team dispatch, fixed hero/position snapshot and damage report render correctly');
    await page.evaluate(() => {
      const mgr = EntityMgr.gInst(), original = mgr.finishRoundFight;
      globalThis.__siegeFinished = null; GlobalCtrl.gInst().curSpeedIndex = GlobalCtrl.gInst().maxSpeedIndex;
      mgr.finishRoundFight = function(...args) {
        if (this.getIsFighting()) {
          const record = FightCtrl.gInst().m_roundFightData;
          globalThis.__siegeFinished = { round: this.m_curRoundIndex, actors: record.role_list.flatMap((r, i) => r.hero_list.map(h => {
            const actor = this.getHeroById(h.id, i + 1), hp = actor?.getFightAttri('curHp');
            return { group: i + 1, id: h.id, hp: Number(hp?.dataNum ?? hp ?? 0), dead: !actor || actor.getIsDead() };
          })) };
        }
        return original.apply(this, args);
      };
    });
    const start = packets.length;
    await page.evaluate(id => SiegeCtrl.gInst().clickVd({ lowInt: id, highInt: 0 }), battleSave.combat.recordId);
    const record = await waitPacket(start, 14002); assert.equal(record.type, 30);
    await page.waitForFunction(() => globalThis.__siegeFinished, null, { timeout: 300000 });
    const finished = await page.evaluate(() => globalThis.__siegeFinished);
    for (const actor of finished.actors) {
      const hp = Number((actor.group === 1 ? battleSave.record.our_hp_left : battleSave.record.foe_hp_left)[actor.id]);
      assert.equal(actor.hp, hp, `group ${actor.group} hero ${actor.id} HP`); assert.equal(actor.dead, hp <= 0);
    }
    report.battle = { rounds: record.round, finished }; await page.screenshot({ path: path.join(output, 'finished.png') });
    const replaySave = saved(); assert.deepEqual(replaySave, battleSave);
    await login(); await nativeAsk(31901, { type: 0 }); assert.deepEqual(saved(), battleSave);
    await nativeAsk(10110, { cmd: '设服务器时间 2026-10-20 22:00:00' });
    assert.equal((await nativeAsk(31914, { city_id: city, type: 42 })).res, 0);
    assert.deepEqual(saved(), battleSave);
    await nativeAsk(12101, { type: 1601, id: 1601001, num: 1, use_type: 0 });
    const purchased = saved();
    assert.equal(purchased.wallet.res['-89'], 4999 + militaryGain - 5000); assert.equal(purchased.wallet.res['-47'], 25000);
    assert.equal(purchased.bag.items.filter(i => i.base_id === 8001002).reduce((n, i) => n + i.num, 0), 10);
    assert.equal(purchased.shop.buy['1601001'].week, 1);
    await page.waitForFunction(expected => RoleCtrl.gInst().getRoleInfo().military_exploit === expected, purchased.wallet.res['-89']);
    await login(); await nativeAsk(31901, { type: 0 }); assert.deepEqual(saved(), purchased);
    report.checks.push('configured military shop spends exactly 5000 earned-wallet merit for ten upgrade items; purchase and independent currencies survive re-login');
    await nativeAsk(10110, { cmd: '设服务器时间 2026-10-20 10:00:00' });
    await nativeAsk(10110, { cmd: '获得物品 16 1000' });
    await page.evaluate(() => { ViewMgr.gInst().closeExceptPointView({ [ViewConst.mainUpUi]: true }); ShopCtrl.gInst().openMarketUi(1); });
    await page.waitForFunction(() => ViewMgr.gInst().getViewByName(ViewConst.marketUi)?.cur_type === 4);
    let market = await nativeAsk(12110, { type: 4 });
    assert.equal(market.total_refresh, 11); assert.equal(market.free__count_left, 1); assert.equal(market.free_refresh_time, 0);
    assert.equal((await nativeAsk(12112, { type: 4 })).res, 1);
    market = await nativeAsk(12110, { type: 4 });
    assert.equal(market.free__count_left, 0); assert.ok(market.free_refresh_time >= 3595 && market.free_refresh_time <= 3600);
    const recoveryAt = saved().shop.market['4'].next_free_refresh_ts;
    const clockText = seconds => new Date((seconds + 8 * 3600) * 1000).toISOString().slice(0, 19).replace('T', ' ');
    await nativeAsk(10110, { cmd: '设服务器时间 ' + clockText(recoveryAt - 1800) });
    assert.equal((await nativeAsk(12112, { type: 4 })).res, 1);
    market = await nativeAsk(12110, { type: 4 });
    assert.equal(market.refresh_count_left, 10); assert.ok(market.free_refresh_time >= 1798 && market.free_refresh_time <= 1802);
    assert.equal(saved().shop.market['4'].next_free_refresh_ts, recoveryAt);
    assert.equal(saved().wallet.res['-53'], 900);
    await nativeAsk(10110, { cmd: '设服务器时间 ' + clockText(recoveryAt - 3) });
    const timerStart = packets.length;
    market = await nativeAsk(12110, { type: 4 });
    assert.equal(market.free__count_left, 0); assert.ok(market.free_refresh_time >= 1 && market.free_refresh_time <= 4);
    await page.waitForFunction(() => { const v = ViewMgr.gInst().getViewByName(ViewConst.marketUi);
      return v?.countTime >= 1 && v.countTime <= 4 && v.refreshBtn.label !== '免费刷新(1/1)'; });
    for (let i = 0; i < 150 && !packets.slice(timerStart).some(p => p.cmd === 12110 && p.data.type === 4 && p.data.free__count_left === 1); i++)
      await new Promise(resolve => setTimeout(resolve, 100));
    assert.ok(packets.slice(timerStart).some(p => p.cmd === 12110 && p.data.type === 4 && p.data.free__count_left === 1), 'native countdown never queried recovered free credit');
    await page.waitForFunction(() => { const v = ViewMgr.gInst().getViewByName(ViewConst.marketUi);
      return v?.refreshBtn?.label === '免费刷新(1/1)'; }, null, { timeout: 15000 });
    assert.equal(saved().wallet.res['-53'], 900);
    await page.screenshot({ path: path.join(output, 'market-hour-recovered.png') });
    const freeStart = packets.length;
    await page.evaluate(() => { const v = ViewMgr.gInst().getViewByName(ViewConst.marketUi); v.btnClick({ currentTarget: v.refreshGroup }); });
    assert.equal((await waitPacket(freeStart, 12112)).res, 1);
    market = await nativeAsk(12110, { type: 4 });
    assert.equal(market.free__count_left, 0); assert.equal(market.refresh_count_left, 10);
    assert.ok(market.free_refresh_time >= 3595 && market.free_refresh_time <= 3600);
    assert.equal(saved().wallet.res['-53'], 900);
    await page.screenshot({ path: path.join(output, 'market-hour-consumed.png') });
    report.marketRecovery = { vip: 3, paidLimit: market.total_refresh, paidLeft: market.refresh_count_left, remainingSeconds: market.free_refresh_time, balance: 900 };
    report.checks.push('native market timer automatically requests recovery at zero, VIP3 displays eleven paid refreshes, paid refresh never postpones free recovery and restored free credit costs no currency');
    report.checks.push('type-30 native replay completes with both sides HP/death matching the stored simulation; replay/re-login award nothing and night-time dispatch rejects without changing state');
    assert.deepEqual(report.errors, []); assert.deepEqual(report.failedRequests, []); report.passed = true;
  } catch (error) {
    report.passed = false; report.error = error.stack || String(error);
    await page.screenshot({ path: path.join(output, 'failure.png') }).catch(() => {}); throw error;
  } finally {
    if (changedClock) {
      const cleanup = new WsClient({ url: 'ws://127.0.0.1:19001' }); cleanup.on('message', watch);
      const cleanupAsk = async (cmd, args = {}) => { const start = packets.length; cleanup.sendBinary(encodeFrame(cmd, send[cmd], args, { fillDefaults: true })); return waitPacket(start, cmd); };
      try {
        await cleanup.connect(); await cleanupAsk(10012); await cleanupAsk(10000, { account, pf: 'release', zoneid: 1 });
        await cleanupAsk(10006, { rid, time: Date.now(), ticket: '', currentpf: 'release' });
        await cleanupAsk(10110, { cmd: '恢复服务器时间' }); report.clockRestored = true;
      } catch (error) { report.clockRestored = false; report.cleanupFailure = String(error); report.passed = false; process.exitCode = 1; }
      finally { cleanup.close(); }
    }
    await fs.writeFile(path.join(output, 'report.json'), json(report));
    await fs.writeFile(path.join(output, 'packets.json'), json(packets)); await browser.close();
    console.log(json({ output, ...report }));
  }
}
main().catch(error => { console.error(error.stack || error); process.exitCode = 1; });
