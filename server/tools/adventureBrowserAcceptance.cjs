// Disposable role and isolated database only; exercises the unmodified native adventure controllers.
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
  const eventsOnly = process.env.ADVENTURE_EVENTS === '1';
  const send = JSON.parse(await fs.readFile(path.resolve(__dirname, '../data/protocol/send.json')));
  const recv = JSON.parse(await fs.readFile(path.resolve(__dirname, '../data/protocol/recv.json')));
  const stamp = Date.now(), account = `adventure_native_${stamp}`, origin = 'http://127.0.0.1:19000';
  const output = path.resolve(__dirname, '../data/runtime-verification', `adventure-browser-${stamp}`);
  await fs.mkdir(output, { recursive: true });
  const json = value => JSON.stringify(value, (_, v) => typeof v === 'bigint' ? String(v) : v, 2);
  const report = { account, origin, errors: [], failedRequests: [], checks: [], battles: [] };
  const packets = [];
  const watch = frame => { const cmd = frame.readUInt16LE(4); if (recv[cmd]) packets.push({ cmd, data: decode(recv[cmd], new ByteReader(frame.subarray(6))) }); };
  const waitPacket = async (start, cmd) => {
    for (let i = 0; i < 200; i++) {
      const found = packets.slice(start).find(p => p.cmd === cmd); if (found) return found.data;
      await new Promise(resolve => setTimeout(resolve, 50));
    }
    throw Error(`Missing response ${cmd}`);
  };
  const client = new WsClient({ url: 'ws://127.0.0.1:19001' }); client.on('message', watch);
  const ask = async (cmd, data = {}) => { const start = packets.length; client.sendBinary(encodeFrame(cmd, send[cmd], data, { fillDefaults: true })); return waitPacket(start, cmd); };
  let rid;
  try {
    await client.connect(); await ask(10012); await ask(10000, { account, pf: 'release', zoneid: 1 });
    const created = await ask(10004, { realm: 0, career: 0, sex: 1, name: `陵${String(stamp).slice(-6)}`, reg_pf: 'release', zone_id: 1 });
    assert.equal(created.code, 1); rid = Number(created.id);
  } finally { client.close(); }
  const db = new Db(path.resolve(__dirname, '../data/runtime-verification/game.db'));
  try {
    const repo = new Repo(db);
    assert.equal(repo.getRole(rid).account_id, repo.findOrCreateAccount({ account, zoneId: 1 }).id);
    repo.updateRoleFields(rid, { lev: 100 });
    repo.saveModule(rid, 'hero', { heroes: [createHero(105010, 1, 100, 10), createHero(105060, 2, 100, 10)], next_id: 3, max_num: 100, buy_count: 0 });
    repo.saveModule(rid, 'formation', { pos: { '1': 1, '2': 2 } });
    if (eventsOnly) {
      const grid = Object.fromEntries(Array.from({ length: 25 }, (_, i) => [String(i + 1),
        { id: i + 1, isOpen: 1, eid: i + 1, isFin: 1, etype: 100000, icon: 0, autoOpen: 0, unitId: 0 }]));
      for (const [id, type] of [[1, 9], [2, 25], [3, 14], [4, 24], [5, 23], [6, 18], [8, 22]]) Object.assign(grid[String(id)], { isFin: 0, etype: type, icon: [18].includes(type) ? 0 : type });
      for (const [i, id] of [17, 19, 9, 7].entries()) Object.assign(grid[String(id)], { isFin: 0, etype: i + 1, unitId: 100259 });
      Object.assign(grid['13'], { isOpen: 0, isFin: 0, etype: 100, unitId: 100259 });
      repo.saveModule(rid, 'adv', { layer: 1, bestLayer: 1, layoutVersion: 3, claimedKills: {}, offers: {}, nextOfferId: 1,
        grid, heroes: [], selectHeroId: 0, killNum: 5, buffs: {}, lifePotion: 1, soulPotion: 1, callShop: 1,
        dayKey: `p${Math.floor((Date.now() / 1000 + 8 * 3600) / 172800)}`, isSkip: 0 });
      repo.saveModule(rid, 'wallet', { res: { '-3': 1000, '-2': 1000000 } });
    }
  } finally { db.close(); }
  const browser = await chromium.launch({ channel: 'msedge', headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
    page.on('websocket', ws => ws.on('framereceived', frame => { if (typeof frame.payload !== 'string') watch(Buffer.from(frame.payload)); }));
    page.on('pageerror', e => report.errors.push(e.stack || e.message));
    page.on('requestfailed', r => report.failedRequests.push({ url: r.url(), error: r.failure()?.errorText }));
    page.on('response', r => { if (r.status() >= 400) report.failedRequests.push({ url: r.url(), status: r.status() }); });
    const nativeAsk = async (cmd, data = {}) => { const start = packets.length; await page.evaluate(({ cmd, data }) => NetMgr.gInst().sendMsg(cmd, data), { cmd, data }); return waitPacket(start, cmd); };
    const login = async () => {
      packets.length = 0; await page.goto(origin + '/index.html');
      await page.waitForFunction(() => globalThis.LoginCtrl?.gLoginCtrl?.m_sltPoy);
      await page.evaluate(account => LoginCtrl.gInst().startLogin(account), account);
      await page.waitForFunction(() => !!LoginCtrl.gInst().m_curSelectServerData);
      await page.evaluate(() => LoginCtrl.gInst().connectServer());
      await page.waitForFunction(() => !!RoleCtrl.gInst().getRoleInfo() && HangupCtrl.gInst().m_curStageId > 0);
      await nativeAsk(20000);
    };
    const snapshot = () => nativeAsk(11060, { sign: 2 });
    const saved = async () => {
      const db = new Db(path.resolve(__dirname, '../data/runtime-verification/game.db'));
      try { return new Repo(db).loadModule(rid, 'adv', null); } finally { db.close(); }
    };
    await login();
    assert.equal((await snapshot()).hero_list.length, 0);
    await page.evaluate(() => AdvCtrl.gInst().clkAdv());
    await page.waitForFunction(() => ViewMgr.gInst().viewIsVisible(ViewConst.adventureHeroMainUi));
    await page.screenshot({ path: path.join(output, 'select-team.png') });
    await page.evaluate(() => {
      const c = AdvCtrl.gInst(); c.selFightLs = [HeroCtrl.gInst().getHeroDataByHeroId(1), HeroCtrl.gInst().getHeroDataByHeroId(2), null, null, null]; c.send11065();
    });
    await page.waitForFunction(() => ViewMgr.gInst().viewIsVisible(ViewConst.adventureMainUi) && AdvCtrl.gInst().mainUiDt?.heroLs.length === 2);
    let state = await snapshot();
    assert.equal(state.grid_list.length, 25);
    assert.equal(state.grid_list.find(g => g.id === 13).is_open, 0);
    assert.deepEqual(state.grid_list.filter(g => g.unit_id && g.id !== 13).map(g => g.id).sort((a, b) => a - b), [7, 9, 17, 19]);
    assert.equal((await nativeAsk(11065, { list: [{ id: 2 }] })).res, 0);
    assert.equal((await nativeAsk(11089, { is_skip: 0 })).res, 1);
    report.checks.push('native team selection works, locks the team, displays 25 cells and four configured guards with a locked central boss');
    await page.screenshot({ path: path.join(output, 'map.png') });
    if (eventsOnly) {
      await page.evaluate(() => AdvCtrl.gInst().openEnterUi(1));
      await page.waitForFunction(() => ViewMgr.gInst().viewIsVisible(ViewConst.adventureEnterUi));
      await page.evaluate(() => AdvCtrl.gInst().openAnsrUi());
      await page.waitForFunction(() => ViewMgr.gInst().viewIsVisible(ViewConst.adventureAnswerUi));
      for (let i = 1; i <= 3; i++) {
        const q = await nativeAsk(11069, { grid_id: 1 }); assert.equal(q.index, i);
        const answer = await nativeAsk(11070, { grid_id: 1, answer: i === 2 ? 2 : 1 }); assert.equal(answer.res, 1); assert.equal(answer.real_answer, 1);
        if (i < 3) await page.waitForFunction(index => AdvCtrl.gInst().canAnsr && ViewMgr.gInst().viewIsVisible(ViewConst.adventureAnswerUi), i);
      }
      await page.waitForFunction(() => !ViewMgr.gInst().viewIsVisible(ViewConst.adventureAnswerUi));
      assert.equal((await snapshot()).grid_list.find(g => g.id === 1).is_fin, 1);
      await page.evaluate(() => AdvCtrl.gInst().eventHandler(AdvCtrl.gInst().getGridDtById(2)));
      await page.waitForFunction(() => ViewMgr.gInst().viewIsVisible(ViewConst.adventureLotteryUi));
      assert.equal((await nativeAsk(11091, { grid_id: 2 })).lottery_list.length, 12);
      await page.screenshot({ path: path.join(output, 'lottery.png') });
      assert.equal((await nativeAsk(11092, { grid_id: 2 })).res, 1);
      await page.waitForFunction(() => !ViewMgr.gInst().viewIsVisible(ViewConst.adventureLotteryUi), null, { timeout: 30000 });
      await page.evaluate(() => AdvCtrl.gInst().eventHandler(AdvCtrl.gInst().getGridDtById(3)));
      await page.waitForFunction(() => ViewMgr.gInst().viewIsVisible(ViewConst.adventureTalkUi));
      assert.equal((await nativeAsk(11073, { grid_id: 3, index: 1 })).res, 1);
      await page.evaluate(() => { AdvCtrl.gInst().closeTalkUi(); AdvCtrl.gInst().eventHandler(AdvCtrl.gInst().getGridDtById(4)); });
      await page.waitForFunction(() => ViewMgr.gInst().viewIsVisible(ViewConst.adventureMyShopUi));
      const merchant = await nativeAsk(11067, { grid_id: 4 }); assert.equal(merchant.list.length, 6);
      await page.screenshot({ path: path.join(output, 'merchant.png') });
      const offer = merchant.list[0]; assert.equal(offer.loss_num, 14);
      assert.equal((await nativeAsk(11068, { grid_id: 4, id: offer.aid })).res, 1);
      assert.equal((await nativeAsk(11068, { grid_id: 4, id: offer.aid })).res, 0);
      await page.evaluate(() => { AdvCtrl.gInst().closeView(ViewConst.adventureMyShopUi); AdvCtrl.gInst().send11061(); });
      await page.waitForFunction(() => ViewMgr.gInst().viewIsVisible(ViewConst.adventureShopUi));
      assert.equal((await nativeAsk(11061)).list.find(o => o.aid === offer.aid).is_sell, 1);
      await page.screenshot({ path: path.join(output, 'treasury.png') });
      await page.evaluate(() => AdvCtrl.gInst().closeView(ViewConst.adventureShopUi));
      assert.equal((await nativeAsk(11063, { grid_id: 5 })).res, 1);
      assert.equal((await nativeAsk(11063, { grid_id: 6 })).res, 1);
      state = await snapshot(); assert.equal(state.buff_list.length, 1);
      await page.waitForFunction(() => AdvCtrl.gInst().mainUiDt?.buffLs.length === 1);
      await page.evaluate(() => AdvCtrl.gInst().openBuffUi());
      await page.waitForFunction(() => ViewMgr.gInst().viewIsVisible(ViewConst.adventureBuffUi));
      await page.screenshot({ path: path.join(output, 'buff.png') });
      await page.evaluate(() => { AdvCtrl.gInst().closeBuffUi(); AdvCtrl.gInst().openAwardUi(); });
      await page.waitForFunction(() => ViewMgr.gInst().viewIsVisible(ViewConst.adventureTarAwardUi));
      assert.equal((await nativeAsk(11084, { num: 5 })).res, 1);
      assert.equal((await nativeAsk(11084, { num: 5 })).res, 0);
      await page.screenshot({ path: path.join(output, 'claimed.png') });
      await page.evaluate(() => { AdvCtrl.gInst().closeAwardUi(); AdvCtrl.gInst().eventHandler(AdvCtrl.gInst().getGridDtById(8)); });
      await page.waitForFunction(() => ViewMgr.gInst().viewIsVisible(ViewConst.adventureMorraUi));
      const rps = await nativeAsk(11074, { grid_id: 8, bet: 1, guess: 1 }); assert.equal(rps.res, 1);
      await page.waitForFunction(() => !ViewMgr.gInst().viewIsVisible(ViewConst.adventureMorraUi));
      assert.equal((await nativeAsk(11080, { num: 1 })).res, 1);
      assert.equal((await nativeAsk(11079, { grid_id: 17 })).res, 1);
      const beforeLogin = await saved(); await login();
      const loaded = await snapshot(); assert.equal(loaded.kill_num, 6); assert.equal(loaded.buff_list.length, 1);
      assert.equal(loaded.kill_process_list.find(r => r.num === 5).status, 2);
      assert.deepEqual(await saved(), beforeLogin);
      report.checks.push('native three-question UI, lottery animation, talk, merchant and treasury, half-percent buff UI, milestone claim, RPS, powder purchase and guard kill all work and persist');
      assert.deepEqual(report.errors, []); assert.deepEqual(report.failedRequests, []); report.passed = true;
      return;
    }
    await page.evaluate(() => {
      const mgr = EntityMgr.gInst(); globalThis.__advFinished = null; GlobalCtrl.gInst().curSpeedIndex = GlobalCtrl.gInst().maxSpeedIndex;
      const original = mgr.finishRoundFight;
      mgr.finishRoundFight = function(...args) {
        if (this.getIsFighting()) {
          const record = FightCtrl.gInst().m_roundFightData;
          __advFinished = { round: this.m_curRoundIndex, actors: record.role_list.flatMap((r, i) => r.hero_list.map(h => {
            const a = this.getHeroById(h.id, i + 1), hp = a?.getFightAttri('curHp');
            return { group: i + 1, id: h.id, hp: Number(hp?.dataNum ?? hp ?? 0), dead: !a || a.getIsDead() };
          })) };
        }
        return original.apply(this, args);
      };
    });
    const fight = async gridId => {
      await page.waitForFunction(() => AdvCtrl.gInst().mainUiDt?.gridLs.every(g => !g.atOpen));
      const prior = await saved(), start = packets.length;
      await page.evaluate(id => AdvCtrl.gInst().eventHandler(AdvCtrl.gInst().getGridDtById(id)), gridId);
      const info = await waitPacket(start, 11077);
      await page.waitForFunction(() => ViewMgr.gInst().viewIsVisible(ViewConst.adventureFightUi));
      assert.equal(info.hero_list.length, 1); assert.deepEqual(await saved(), prior);
      await page.screenshot({ path: path.join(output, `enemy-${gridId}.png`) });
      await page.evaluate(() => { globalThis.__advFinished = null; });
      const battleStart = packets.length;
      await page.evaluate(id => AdvCtrl.gInst().send11066(id, 0), gridId);
      assert.equal((await waitPacket(battleStart, 11066)).res, 1);
      const record = await waitPacket(battleStart, 14002); assert.equal(record.type, 12);
      assert.equal(record.role_list[0].hero_list.length, 1); assert.equal(record.role_list[1].hero_list.length, 1);
      assert.equal(record.role_list[0].ga_list.length, 0);
      const settled = await saved();
      await page.waitForFunction(() => !!globalThis.__advFinished && !EntityMgr.gInst().getIsFighting(), null, { timeout: Math.max(90000, record.round_list.length * 45000) });
      const finished = await page.evaluate(() => __advFinished);
      assert.ok(finished.round >= record.round_list.length);
      const ourId = record.role_list[0].hero_list[0].id;
      assert.equal(finished.actors.find(a => a.group === 1).hp, settled.heroes.find(h => h.id === ourId).hp);
      assert.equal(finished.actors.find(a => a.group === 2).hp, settled.grid[String(gridId)].foe.hp);
      for (const stat of record.hero_stat.filter(s => s.id)) assert.equal(finished.actors.find(a => a.group === stat.group && a.id === stat.id)?.dead, !!stat.is_die);
      report.battles.push({ gridId, rounds: record.round_list.length, finished, result: record.result });
      await fs.writeFile(path.join(output, `battle-${gridId}.json`), json(record));
      console.log(json(report.battles.at(-1)));
      await page.evaluate(() => AdvCtrl.gInst().closeFailUi());
      assert.equal((await nativeAsk(11066, { grid_id: gridId, hero_id: ourId, is_skip: 0 })).res, 0);
    };
    for (const id of [17, 19, 9, 7]) await fight(id);
    state = await snapshot(); assert.equal(state.grid_list.find(g => g.id === 13).is_open, 1); assert.equal(state.kill_num, 4);
    await fight(13);
    state = await snapshot(); assert.equal(state.cur_layer, 1); assert.equal(state.grid_list.find(g => g.id === 13).etype, 99999); assert.equal(state.kill_num, 5);
    assert.equal((await nativeAsk(11063, { grid_id: 13 })).res, 1);
    state = await snapshot(); assert.equal(state.cur_layer, 2); assert.equal(state.kill_num, 5);
    const before = { heroes: state.hero_list, kill: state.kill_num, layer: state.cur_layer };
    await login(); state = await snapshot(); assert.deepEqual({ heroes: state.hero_list, kill: state.kill_num, layer: state.cur_layer }, before);
    await page.evaluate(() => AdvCtrl.gInst().clkAdv());
    await page.waitForFunction(() => ViewMgr.gInst().viewIsVisible(ViewConst.adventureMainUi));
    await page.screenshot({ path: path.join(output, 'next-layer-relogin.png') });
    report.checks.push('native enemy inspection is read-only; five real solo battles finish with both HP and death states matching saved outcomes; repeated fights reject');
    report.checks.push('four guards reveal the central boss, its death creates a next-layer gate, transition preserves kills and team HP across re-login');
    assert.deepEqual(report.errors, []); assert.deepEqual(report.failedRequests, []); report.passed = true;
  } catch (error) {
    report.failure = error.stack || String(error); report.packetTail = packets.slice(-30);
    await browser.contexts()[0]?.pages()[0]?.screenshot({ path: path.join(output, 'failure.png') }).catch(() => {});
    throw error;
  }
  finally { await fs.writeFile(path.join(output, 'report.json'), json(report)); await browser.close(); }
  console.log(json({ output, passed: report.passed, checks: report.checks }));
}
main().catch(e => { console.error(e); process.exitCode = 1; });
