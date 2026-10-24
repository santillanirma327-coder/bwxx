// Fixed isolated server, disposable accounts. Never uses a reference-server account.
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright-core');
async function main() {
  const { WsClient } = await import('../src/net/wsClient.ts');
  const { encodeFrame, decode, ByteReader } = await import('../src/net/codec.ts');
  const send = JSON.parse(await fs.readFile(path.resolve(__dirname, '../data/protocol/send.json')));
  const recv = JSON.parse(await fs.readFile(path.resolve(__dirname, '../data/protocol/recv.json')));
  const stamp = Date.now(); const origin = 'http://127.0.0.1:19000';
  const output = path.resolve(__dirname, '../data/runtime-verification', `guild-browser-${stamp}`);
  await fs.mkdir(output, { recursive: true });
  const report = { origin, accounts: [], errors: [], failedRequests: [], checks: [] };
  const stringify = obj => JSON.stringify(obj, (_, v) => typeof v === 'bigint' ? v.toString() : v, 2);
  function watch(client, packets) {
    client.on('message', buffer => {
      const cmd = buffer.readUInt16LE(4); if (recv[cmd]) packets.push({ cmd, data: decode(recv[cmd], new ByteReader(buffer.subarray(6))) });
    });
  }
  async function waitPacket(packets, start, cmd) {
    for (let i = 0; i < 200; i++) {
      const hit = packets.slice(start).find(p => p.cmd === cmd); if (hit) return hit.data;
      await new Promise(resolve => setTimeout(resolve, 50));
    }
    throw new Error(`Missing response ${cmd}`);
  }
  async function connect(account, create = false) {
    const client = new WsClient({ url: 'ws://127.0.0.1:19001' }); const packets = []; watch(client, packets);
    const ask = async (cmd, data = {}) => {
      const start = packets.length; client.sendBinary(encodeFrame(cmd, send[cmd], data, { fillDefaults: true }));
      return waitPacket(packets, start, cmd);
    };
    await client.connect(); await ask(10012); const roles = await ask(10000, { account, pf: 'release', zoneid: 1 });
    let rid;
    if (create) rid = (await ask(10004, { realm: 0, career: 0, sex: 1, name: `G${account.slice(-6)}`, reg_pf: 'release', zone_id: 1 })).id;
    else rid = report.accounts.find(a => a.account === account).rid;
    await ask(10006, { rid, time: Date.now(), ticket: '', currentpf: 'release' });
    return { client, packets, ask, rid };
  }
  let browser; let second;
  try {
    for (let i = 0; i < 2; i++) {
      const account = `guild_native_${stamp}_${i}`; const c = await connect(account, true);
      report.accounts.push({ account, rid: c.rid });
      try {
        for (const cmd of ['设等级 160', '获得非绑元宝 1000', '发武将 101010 1 1']) await c.ask(10110, { cmd });
        const heroes = await c.ask(20000); const h = heroes.list.findLast(h => h.base_id === 101010); assert.ok(h);
        assert.equal((await c.ask(14010, { type: 10, sign: 4, list: [{ pos: 1, id: h.id }] })).res, 1);
        if (i === 0) {
          const create = { name: `验${String(stamp).slice(-6)}`, join_type: 0, need_lev: 1, flag_id: 1 };
          assert.equal((await c.ask(18003, create)).res, 0, 'Creation must require cumulative charge');
          await c.ask(10110, { cmd: '模拟后台充值 30' });
          assert.equal((await c.ask(18003, create)).res, 1);
          report.guild = await c.ask(18000); report.guildId = Number(report.guild.guild_id); assert.ok(report.guildId > 0);
        } else assert.equal((await c.ask(18004, { id: report.guildId })).res, 1);
      } finally { c.client.close(); }
    }
    report.checks.push('creation keeps the thirty-yuan gate; disposable accounts create and join the same guild');
    second = await connect(report.accounts[1].account);
    browser = await chromium.launch({ channel: 'msedge', headless: true, args: ['--disable-background-timer-throttling', '--disable-renderer-backgrounding'] });
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } }); const packets = [];
    page.on('websocket', ws => ws.on('framereceived', frame => {
      if (typeof frame.payload === 'string') return; const b = Buffer.from(frame.payload); if (b.length < 6) return;
      const cmd = b.readUInt16LE(4); if (recv[cmd]) packets.push({ cmd, data: decode(recv[cmd], new ByteReader(b.subarray(6))) });
    }));
    page.on('pageerror', e => report.errors.push(e.stack || e.message));
    page.on('requestfailed', r => report.failedRequests.push({ url: r.url(), error: r.failure()?.errorText }));
    page.on('response', r => { if (r.status() >= 400) report.failedRequests.push({ url: r.url(), status: r.status() }); });
    const ask = async (cmd, data = {}) => {
      const start = packets.length; await page.evaluate(({ cmd, data }) => {
        if (cmd === 18042) {
          const id = Number(data.id);
          data.id = { lowInt: id % 4294967296, highInt: Math.floor(id / 4294967296) };
        }
        if (cmd === 16004) { const id = Number(data.id); data.id = { lowInt: id % 4294967296, highInt: Math.floor(id / 4294967296) }; }
        NetMgr.gInst().sendMsg(cmd, data);
      }, { cmd, data });
      return waitPacket(packets, start, cmd);
    };
    async function login() {
      await page.goto(origin + '/index.html');
      await page.waitForFunction(() => globalThis.LoginCtrl?.gLoginCtrl?.m_sltPoy);
      await page.evaluate(account => LoginCtrl.gInst().startLogin(account), report.accounts[0].account);
      await page.waitForFunction(() => !!LoginCtrl.gInst().m_curSelectServerData);
      await page.evaluate(() => LoginCtrl.gInst().connectServer());
      await page.waitForFunction(() => !!RoleCtrl.gInst().getRoleInfo() && HangupCtrl.gInst().m_curStageId > 0);
    }
    await login();
    report.before = await ask(18052); assert.equal(report.before.max_count, 2); assert.equal(report.before.fight_count, 0);
    report.bossBefore = await ask(18051, { id: 1 });
    await page.evaluate(() => {
      const mgr = EntityMgr.gInst(); const original = mgr.finishRoundFight; globalThis.__guildFinished = null;
      GlobalCtrl.gInst().curSpeedIndex = GlobalCtrl.gInst().maxSpeedIndex;
      mgr.finishRoundFight = function(...args) {
        if (this.getIsFighting()) {
          globalThis.__guildFinished = { round: this.m_curRoundIndex, actors: [] };
          const roles = FightCtrl.gInst().m_roundFightData?.role_list || [];
          roles.forEach((role, index) => role.hero_list.forEach(h => {
            const group = index + 1; const actor = this.getHeroById(h.id, group); const hp = actor?.getFightAttri('curHp');
            __guildFinished.actors.push({ group, id: h.id, hp: Number(hp?.dataNum ?? hp ?? 0), dead: !actor || actor.getIsDead() });
          }));
        }
        return original.apply(this, args);
      };
    });
    const start = packets.length; report.challenge = await ask(18053, { id: 1 }); assert.equal(report.challenge.res, 1);
    const record = await waitPacket(packets, start, 14002); assert.equal(record.type, 4);
    assert.equal(Number(record.role_list[1].hero_list[0].hp_max), Number(report.bossBefore.hp_max));
    await fs.writeFile(path.join(output, 'record.json'), stringify(record));
    console.log(stringify({ phase: 'battle-started', rounds: record.round_list.length, hurt: report.challenge.hurt }));
    try {
      await page.waitForFunction(() => !!globalThis.__guildFinished && !EntityMgr.gInst().getIsFighting(), null, { timeout: Math.max(180000, record.round_list.length * 45000) });
    } catch (error) {
      report.playbackState = await page.evaluate(() => ({ fighting: EntityMgr.gInst().getIsFighting(), round: EntityMgr.gInst().m_curRoundIndex, type: FightCtrl.gInst().m_fightType, finished: globalThis.__guildFinished }));
      throw error;
    }
    report.finished = await page.evaluate(() => __guildFinished);
    assert.ok(report.finished.round >= record.round_list.length);
    for (const stat of record.hero_stat.filter(s => s.id)) {
      const actor = report.finished.actors.find(a => a.group === stat.group && a.id === stat.id);
      assert.equal(actor?.dead ?? true, !!stat.is_die, `Native death mismatch ${stat.group}:${stat.id}`);
    }
    await page.screenshot({ path: path.join(output, 'battle-finished.png') });
    report.after = await ask(18052); assert.equal(report.after.fight_count, 1); assert.ok(Number(report.after.max_hurt) > 0);
    report.bossAfter = await ask(18051, { id: 1 });
    assert.equal(Number(report.bossBefore.hp) - Number(report.bossAfter.hp), Number(report.challenge.hurt));
    assert.equal((await second.ask(18052)).fight_count, 0);
    report.checks.push('real native sign4 battle plays to completion; deaths, shared HP loss and personal counters agree');
    assert.equal((await ask(18054, { id: 1 })).res, 1); assert.equal((await ask(18052)).fight_count, 2);
    assert.equal((await ask(18053, { id: 0 })).res, 0);
    assert.equal((await second.ask(18052)).fight_count, 0);
    report.progressAfterSweep = await second.ask(18050);
    const chapter = report.progressAfterSweep.cur_id;
    assert.equal((await second.ask(18053, { id: chapter })).res, 1); assert.equal((await second.ask(18052)).fight_count, 1);
    await login(); report.reloaded = await ask(18052); assert.equal(report.reloaded.fight_count, 2);
    assert.equal((await ask(18057, { type: 0 })).res, 1);
    report.purchased = await ask(18052); assert.equal(report.purchased.buy_count, 1); assert.equal(report.purchased.max_count, 3);
    assert.equal((await second.ask(18052)).max_count, 2);
    await login(); assert.equal((await ask(18052)).buy_count, 1);
    second.client.close(); second = await connect(report.accounts[1].account); assert.equal((await second.ask(18052)).fight_count, 1);
    report.checks.push('two members consume independent budgets; sweep consumes one; third free battle is rejected; purchase and relog persist');
    assert.equal((await second.ask(18041, { pos: 1, base_id: 100030 })).res, 1);
    assert.equal((await second.ask(18041, { pos: 1, base_id: 100040 })).res, 0);
    assert.equal((await second.ask(18041, { pos: 2, base_id: 100040 })).res, 1);
    for (let pos = 1; pos <= 2; pos++) for (let n = 0; n < 5; n++)
      { const result = await ask(18042, { id: report.accounts[1].rid, pos }); assert.equal(result.res, 1, result.msg); }
    report.aidAfter = await ask(18040); report.secondAid = await second.ask(18040);
    assert.equal(report.aidAfter.count, 7); assert.equal(report.aidAfter.vip_count, 3);
    assert.equal(report.secondAid.count, 0); assert.equal(report.secondAid.vip_count, 0);
    assert.equal(report.aidAfter.list.length, 0);
    assert.equal((await second.ask(18043, { pos: 1 })).res, 1); assert.equal((await second.ask(18043, { pos: 2 })).res, 1);
    assert.equal((await second.ask(18043, { pos: 1 })).res, 0);
    assert.equal((await second.ask(18044)).res, 1); assert.equal((await second.ask(18044)).res, 0);
    assert.equal((await ask(18040)).is_final_reward, 0);
    const bag = await second.ask(17000, { storage: 2 });
    for (const base_id of [100030,100040]) assert.equal(bag.items.filter(it => it.base_id === base_id).reduce((n, it) => n + it.quantity, 0), 5);
    await fs.writeFile(path.join(output, 'second-bag.json'), stringify(bag));
    await login(); report.aidReloaded = await ask(18040); assert.equal(report.aidReloaded.count, 7); assert.equal(report.aidReloaded.vip_count, 3);
    second.client.close(); second = await connect(report.accounts[1].account);
    assert.equal((await second.ask(18040)).is_final_reward, 1);
    assert.equal((await ask(18041, { pos: 1, base_id: 100050 })).res, 1);
    assert.equal((await second.ask(18042, { id: report.accounts[0].rid, pos: 1 })).res, 1);
    assert.equal((await second.ask(18040)).count, 1); assert.equal((await ask(18040)).count, 7);
    report.checks.push('native personal seven-free/three-paid aid, independent counters, completed request removal, exact-once fragment/chest claims and relog');
    const remaining = await second.ask(18051, { id: chapter });
    assert.ok(Number(remaining.hp) > 0 && Number(remaining.hp) < Number(remaining.hp_max), 'weak teams must leave real shared wounds');
    await second.ask(10110, { cmd: '发武将 105060 5 100' });
    const roster = await second.ask(20000); const strong = roster.list.findLast(h => h.base_id === 105060); assert.ok(strong);
    assert.equal((await second.ask(14010, { type: 10, sign: 4, list: [{ pos: 1, id: strong.id }] })).res, 1);
    const killStart = second.packets.length; const killed = await second.ask(18053, { id: chapter }); assert.equal(killed.res, 1);
    const killRecord = await waitPacket(second.packets, killStart, 14002);
    assert.equal(Number(killRecord.role_list[1].hero_list[0].hp), Number(remaining.hp));
    assert.equal(Number(killed.hurt), Number(remaining.hp)); assert.equal((await second.ask(18051, { id: chapter })).is_fin, 1);
    const queryMails = async (c, id) => {
      const p = c ? await c.ask(16000) : await ask(16000);
      return p.mails.filter(m => m.subject.includes(`军团副本第${id}章排名奖励`));
    };
    const ownMails = await queryMails(null, 1); const secondMails = await queryMails(second, chapter); assert.equal(ownMails.length, 1); assert.equal(secondMails.length, 1);
    report.rankMails = { first: ownMails, second: secondMails };
    assert.equal((await second.ask(16004, { id: secondMails[0].id })).code, 1);
    assert.equal((await second.ask(16004, { id: secondMails[0].id })).code, 1);
    second.client.close(); second = await connect(report.accounts[1].account);
    assert.equal((await queryMails(second, chapter))[0].attach_status, 1);
    report.checks.push('shared residual HP enters the next actual battle; real kill advances chapter and each participant receives exactly one persistent rank mail');
    assert.deepEqual(report.errors, []); assert.deepEqual(report.failedRequests, []); report.passed = true;
  } catch (error) { report.failure = error.stack || String(error); throw error; }
  finally { second?.client.close(); if (browser) await browser.close(); await fs.writeFile(path.join(output, 'report.json'), stringify(report)); console.log(stringify({ output, ...report })); }
}
main().catch(e => { console.error(e); process.exitCode = 1; });
