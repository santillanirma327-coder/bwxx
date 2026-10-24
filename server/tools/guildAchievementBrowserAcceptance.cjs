// Disposable accounts, fixed isolated ports and database; never changes the world clock.
const assert = require('node:assert/strict'), fs = require('node:fs/promises'), path = require('node:path');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright-core');
async function main() {
  const { Db } = await import('../src/db/db.ts'), { Repo } = await import('../src/db/repo.ts');
  const { Player } = await import('../src/game/player.ts'), { getByLabel } = await import('../src/game/services/wallet.ts');
  const { WsClient } = await import('../src/net/wsClient.ts'), { encodeFrame, decode, ByteReader } = await import('../src/net/codec.ts');
  const stamp = Date.now(), root = path.resolve(__dirname, '../data/runtime-verification');
  const output = path.join(root, 'guild-achievement-browser-' + stamp); await fs.mkdir(output, { recursive: true });
  const json = v => JSON.stringify(v, (_, v) => typeof v === 'bigint' ? String(v) : v, 2);
  const schemas = JSON.parse(await fs.readFile(path.join(__dirname, '../data/protocol/recv.json')));
  const send = JSON.parse(await fs.readFile(path.join(__dirname, '../data/protocol/send.json')));
  const chapter = 20;
  const report = { isolatedFixture: true, startChapter: chapter, accounts: [], checks: [], errors: [], failedRequests: [] };
  const read = fn => { const db = new Db(path.join(root, 'game.db')); try { return fn(new Repo(db)); } finally { db.close(); } };
  const state = rid => read(repo => { const p = new Player(repo, repo.getRole(rid)); return {
    actions: repo.loadModule(rid, 'gameplayAchievementProgress', {}), achievement: repo.loadModule(rid, 'achieve', {}),
    coin: getByLabel(p, 'coin'), contribution: getByLabel(p, 'contribution'), gold: getByLabel(p, 'gold'),
  }; });
  const watch = (buffer, packets) => { const b = Buffer.from(buffer); if (b.length < 6) return;
    const cmd = b.readUInt16LE(4); if (schemas[cmd]) packets.push({ cmd, data: decode(schemas[cmd], new ByteReader(b.subarray(6))) }); };
  async function wait(packets, start, cmd) {
    const until = Date.now() + 25000;
    while (Date.now() < until) { const p = packets.slice(start).find(p => p.cmd === cmd); if (p) return p.data; await new Promise(r => setTimeout(r, 50)); }
    throw Error('Missing packet ' + cmd);
  }
  async function connect(account, create = false) {
    const client = new WsClient({ url: 'ws://127.0.0.1:19001' }), packets = [];
    client.on('message', b => watch(b, packets));
    const ask = async (cmd, data = {}) => { const start = packets.length; client.sendBinary(encodeFrame(cmd, send[cmd], data, { fillDefaults: true })); return wait(packets, start, cmd); };
    await client.connect(); await ask(10012); await ask(10000, { account, pf: 'release', zoneid: 1 });
    const rid = create ? (await ask(10004, { realm: 0, career: 0, sex: 1, name: '军验' + account.slice(-6), reg_pf: 'release', zone_id: 1 })).id : report.accounts.find(a => a.account === account).rid;
    await ask(10006, { rid, time: Date.now(), ticket: '', currentpf: 'release' }); return { client, ask, rid };
  }
  let browser, page, observer, phase = 'fixture'; const packets = [];
  try {
    for (let i = 0; i < 2; i++) {
      const account = 'guild_achievement_' + stamp + '_' + i, c = await connect(account, true);
      report.accounts.push({ account, rid: Number(c.rid) });
      try {
        for (const cmd of ['设等级 160', '获得非绑元宝 2000', '发武将 101010 1 1']) await c.ask(10110, { cmd });
        const heroes = await c.ask(20000), weak = heroes.list.findLast(h => h.base_id === 101010);
        assert.equal((await c.ask(14010, { type: 10, sign: 4, list: [{ pos: 1, id: weak.id }] })).res, 1);
        if (!i) {
          await c.ask(10110, { cmd: '模拟后台充值 30' });
          assert.equal((await c.ask(18003, { name: '军验' + String(stamp).slice(-6), join_type: 0, need_lev: 1, flag_id: 1 })).res, 1);
          report.guildId = Number((await c.ask(18000)).guild_id);
          await c.ask(10110, { cmd: '重置军团副本 ' + chapter });
        } else assert.equal((await c.ask(18004, { id: report.guildId })).res, 1);
      } finally { c.client.close(); }
    }
    const rid = report.accounts[0].rid;
    observer = await connect(report.accounts[1].account);
    browser = await chromium.launch({ channel: 'msedge', headless: true, args: ['--disable-background-timer-throttling', '--disable-renderer-backgrounding'] });
    page = await browser.newPage({ viewport: { width: 900, height: 1000 } });
    page.on('pageerror', e => report.errors.push(e.stack || e.message));
    page.on('requestfailed', r => report.failedRequests.push({ url: r.url(), error: r.failure()?.errorText, phase, resourceType: r.resourceType() }));
    page.on('response', r => { if (r.status() >= 400) report.failedRequests.push({ url: r.url(), status: r.status() }); });
    page.on('websocket', ws => ws.on('framereceived', f => { if (typeof f.payload !== 'string') watch(f.payload, packets); }));
    const native = async (cmd, fn, arg) => { const start = packets.length; await page.evaluate(fn, arg); return wait(packets, start, cmd); };
    const ask = (cmd, data = {}) => native(cmd, ({ cmd, data }) => NetMgr.gInst().sendMsg(cmd, data), { cmd, data });
    const clean = () => page.evaluate(() => ViewMgr.gInst().closeExceptPointView({ [ViewConst.mainUpUi]: true }));
    async function login() {
      phase = 'login';
      await page.goto('http://127.0.0.1:19000/index.html'); await page.waitForFunction(() => globalThis.LoginCtrl?.gLoginCtrl?.m_sltPoy);
      await page.evaluate(a => LoginCtrl.gInst().startLogin(a), report.accounts[0].account);
      await page.waitForFunction(() => !!LoginCtrl.gInst().m_curSelectServerData); await page.evaluate(() => LoginCtrl.gInst().connectServer());
      await page.waitForFunction(() => !!RoleCtrl.gInst().getRoleInfo() && HangupCtrl.gInst().m_curStageId > 0);
      await page.waitForTimeout(800); await clean();
      await page.evaluate(() => {
        globalThis.__guildAchievementFinished = [];
        const m = EntityMgr.gInst(), finish = m.finishRoundFight;
        GlobalCtrl.gInst().curSpeedIndex = GlobalCtrl.gInst().maxSpeedIndex;
        m.finishRoundFight = function(...args) {
          if (this.getIsFighting()) __guildAchievementFinished.push({ type: FightCtrl.gInst().getFightType(), round: this.m_curRoundIndex });
          return finish.apply(this, args);
        };
      });
    }
    async function openDungeon() {
      await clean(); await page.evaluate(() => GuildCtrl.gInst().openGuildDungeonUiWithOut());
      await page.waitForFunction(() => { const v = ViewMgr.gInst().getViewByName(ViewConst.gdDgnUi); return v?._gdRoleInfo && v?._selId > 0 && v.cp1.visible; });
      await page.waitForTimeout(500);
    }
    const confirm = async cmd => {
      await page.waitForFunction(() => ViewMgr.gInst().getViewByName(ViewConst.aletNormalUi)?.visible);
      const r = await native(cmd, () => ViewMgr.gInst().getViewByName(ViewConst.aletNormalUi).okBtn.dispatchEventWith(egret.TouchEvent.TOUCH_TAP, true));
      assert.equal(r.res, 1, r.msg); return r;
    };
    async function buy() {
      phase = 'purchase';
      await openDungeon(); await page.evaluate(() => ViewMgr.gInst().getViewByName(ViewConst.gdDgnUi).cp10.dispatchEventWith(egret.TouchEvent.TOUCH_TAP, true));
      await confirm(18057);
    }
    async function challenge() {
      phase = 'challenge';
      await openDungeon();
      const before = await ask(18051, { id: chapter });
      await page.evaluate(() => ViewMgr.gInst().getViewByName(ViewConst.gdDgnUi).cp13.dispatchEventWith(egret.TouchEvent.TOUCH_TAP, true));
      await page.waitForFunction(() => ViewMgr.gInst().getViewByName(ViewConst.embattleUi)?.m_initOver);
      const start = packets.length, count = await page.evaluate(() => __guildAchievementFinished.length);
      const result = await native(18053, () => ViewMgr.gInst().getViewByName(ViewConst.embattleUi).cp10.dispatchEventWith(egret.TouchEvent.TOUCH_TAP, true));
      assert.equal(result.res, 1, result.msg); const record = await wait(packets, start, 14002); assert.equal(record.type, 4);
      await page.waitForFunction(count => __guildAchievementFinished.length > count && !EntityMgr.gInst().getIsFighting(), count, { timeout: Math.max(180000, record.round_list.length * 45000) });
      const finish = await page.evaluate(() => __guildAchievementFinished.at(-1)); assert.equal(finish.type, 4); assert.ok(finish.round >= record.round_list.length);
      const after = await ask(18051, { id: chapter });
      assert.equal(Number(before.hp) - Number(after.hp), Number(result.hurt));
      assert.equal(Number(record.role_list[1].hero_list[0].hp), Number(before.hp));
      assert.equal(Number(record.role_list[1].hero_list[0].hp_max), Number(before.hp_max));
      report.battles ??= []; report.battles.push({ hurt: Number(result.hurt), rounds: record.round_list.length, finish });
      console.log(json({ phase: 'native-challenge-finished', ...report.battles.at(-1) }));
    }
    async function sweep() {
      phase = 'sweep';
      await openDungeon(); await page.evaluate(() => {
        const v = ViewMgr.gInst().getViewByName(ViewConst.gdDgnUi); if (!v.cp14.enabled) throw Error('Native sweep disabled');
        v.cp14.dispatchEventWith(egret.TouchEvent.TOUCH_TAP, true);
      }); await confirm(18054);
    }
    async function claim(id) {
      phase = 'claim-' + id;
      await clean(); await page.evaluate(() => AcvCtrl.gInst().openAcvAct(1));
      await native(12501, () => AcvCtrl.gInst().send12501()); await page.waitForTimeout(1000);
      await page.waitForFunction(id => {
        const p = ViewMgr.gInst().getViewByName(ViewConst.achieveActUi)?.m_pageGroup?.find(p => p instanceof AcvPage);
        if (!p?.itemList || p.itemList.numChildren < 2) return false;
        const index = p.itemCltn.source.findIndex(r => r.achieveId === id), stride = p.itemList.getChildAt(1).y - p.itemList.getChildAt(0).y;
        p.scroller.stopAnimation(); p.validateNow(); p.itemList.validateNow(); p.scroller.viewport.scrollV = index * stride;
        const r = Array.from({ length: p.itemList.numChildren }, (_, i) => p.itemList.getChildAt(i)).find(r => r.data?.achieveId === id);
        if (!r?.cp3?.visible) return false;
        const pt = r.cp3.localToGlobal(0, 0), top = p.scroller.localToGlobal(0, 0), end = p.scroller.localToGlobal(0, p.scroller.height);
        return pt.y >= top.y && pt.y + 30 <= end.y;
      }, id);
      await page.screenshot({ path: path.join(output, 'achievement-' + id + '.png') });
      const result = await native(12503, id => {
        const p = ViewMgr.gInst().getViewByName(ViewConst.achieveActUi).m_pageGroup.find(p => p instanceof AcvPage);
        const r = Array.from({ length: p.itemList.numChildren }, (_, i) => p.itemList.getChildAt(i)).find(r => r.data?.achieveId === id);
        r.cp3.dispatchEventWith(egret.TouchEvent.TOUCH_TAP, true);
      }, id); assert.equal(result.res, 1, result.msg);
    }
    const entry = (list, id) => list.achieve_list.find(r => r.id === id);
    await login(); const initial = await ask(12501);
    assert.equal(entry(initial, 2101).progress, 0); assert.equal(entry(initial, 2201).progress, 0);
    await challenge(); assert.equal(state(rid).actions.guildDungeonChallenges, 1);
    await sweep(); assert.equal(state(rid).actions.guildDungeonChallenges, 2);
    assert.equal((await ask(18053, { id: chapter })).res, 0); assert.equal(state(rid).actions.guildDungeonChallenges, 2);
    await buy(); await challenge(); await buy(); await sweep();
    assert.equal(state(rid).actions.guildDungeonChallenges, 4); assert.equal(state(rid).actions.guildDungeonKills || 0, 0);
    assert.equal(entry(await ask(12501), 2101).status, 0);
    await ask(10110, { cmd: '发武将 105060 10 400' }); const heroes = await ask(20000), strong = heroes.list.findLast(h => h.base_id === 105060);
    assert.equal((await ask(14010, { type: 10, sign: 4, list: [{ pos: 1, id: strong.id }] })).res, 1);
    const remaining = await ask(18051, { id: chapter }); assert.ok(Number(remaining.hp) > 0);
    await buy(); await challenge();
    assert.equal(report.battles.at(-1).hurt, Number(remaining.hp)); assert.equal((await ask(18050)).cur_id, chapter + 1);
    assert.equal(state(rid).actions.guildDungeonChallenges, 5); assert.equal(state(rid).actions.guildDungeonKills, 1);
    const other = await observer.ask(12501); assert.equal(entry(other, 2101).progress, 0); assert.equal(entry(other, 2201).progress, 0);
    report.checks.push('Actual native dungeon challenge/formation buttons and three full battle replays, two sweep confirmations and three purchase confirmations reach five attempts and one real kill; bystander gets neither');
    const before = state(rid); await claim(2101); await claim(2201);
    assert.equal(state(rid).coin - before.coin, 200000); assert.equal(state(rid).contribution - before.contribution, 400);
    for (const id of [2101, 2201]) assert.equal((await ask(12503, { id })).res, 0);
    report.checks.push('Both native achievement submit buttons grant exactly 400 contribution and 200000 coin together; repeated claims refused');
    const durable = state(rid);
    // Let the claim sound finish loading before deliberately navigating for the cold login.
    await page.waitForLoadState('networkidle', { timeout: 25000 });
    await login(); const final = await ask(12501);
    for (const id of [2101, 2201]) assert.equal(entry(final, id).status, 2);
    assert.equal(entry(final, 2102).progress, 5); assert.equal(entry(final, 2102).status, 0);
    assert.equal(entry(final, 2202).progress, 1); assert.equal(entry(final, 2202).status, 0);
    assert.deepEqual(state(rid), durable); report.checks.push('Counters, exact wallet rewards and claim flags survive cold login; next thresholds remain locked');
    assert.deepEqual(report.errors, []); assert.deepEqual(report.failedRequests, []); report.passed = true;
  } catch (error) {
    report.passed = false; report.failure = error.stack || String(error); process.exitCode = 1;
    report.tail = packets.slice(-20).map(p => ({ cmd: p.cmd, res: p.data.res, msg: p.data.msg }));
    if (page) await page.screenshot({ path: path.join(output, 'failure.png') }).catch(() => {});
  } finally {
    observer?.client.close(); if (browser) await browser.close();
    await fs.writeFile(path.join(output, 'report.json'), json(report)); await fs.writeFile(path.join(output, 'packets.json'), json(packets));
    console.log(json({ output, ...report }));
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
