// Fixed disposable database on 19000/19001; never uses a reference-server account.
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { chromium } = require('./browserRuntime.cjs');

async function main() {
  const pvpAttributes = process.argv.includes('--pvp-attributes');
  const { WsClient } = await import('../src/net/wsClient.ts');
  const { encodeFrame, decode, ByteReader } = await import('../src/net/codec.ts');
  const { Db } = await import('../src/db/db.ts');
  const { Repo } = await import('../src/db/repo.ts');
  const { createHero } = await import('../src/game/modules/hero.ts');
  const { GameData } = await import('../src/data/configLoader.ts');
  const config = new GameData(path.resolve(__dirname, '../data/config'));
  const tacticsRow = config.records('tactics_data', 'tactics_data').find(row => Number(row.power) > 0);
  assert.ok(tacticsRow);
  const send = JSON.parse(await fs.readFile(path.resolve(__dirname, '../data/protocol/send.json')));
  const recv = JSON.parse(await fs.readFile(path.resolve(__dirname, '../data/protocol/recv.json')));
  const stamp = Date.now(), origin = 'http://127.0.0.1:19000';
  const output = path.resolve(__dirname, '../data/runtime-verification', `arena-pvp-${stamp}`);
  await fs.mkdir(output, { recursive: true });
  const report = { origin, pvpAttributes, accounts: [], errors: [], failedRequests: [], battles: [], checks: [] };
  const json = value => JSON.stringify(value, (_, v) => typeof v === 'bigint' ? v.toString() : v, 2);
  const watch = (buffer, packets) => { const cmd = buffer.readUInt16LE(4); if (recv[cmd]) packets.push({ cmd, data: decode(recv[cmd], new ByteReader(buffer.subarray(6))) }); };
  async function waitPacket(packets, start, cmd) {
    for (let i = 0; i < 200; i++) { const hit = packets.slice(start).find(p => p.cmd === cmd); if (hit) return hit.data; await new Promise(r => setTimeout(r, 50)); }
    throw Error(`Missing response ${cmd}`);
  }
  // Create roles without entering the world, then prepare only these brand new role IDs.
  for (let i = 0; i < 2; i++) {
    const account = `arena_pvp_${stamp}_${i}`, packets = [];
    const client = new WsClient({ url: 'ws://127.0.0.1:19001' }); client.on('message', b => watch(b, packets));
    const ask = async (cmd, data = {}) => { const start = packets.length; client.sendBinary(encodeFrame(cmd, send[cmd], data, { fillDefaults: true })); return waitPacket(packets, start, cmd); };
    try {
      await client.connect(); await ask(10012); await ask(10000, { account, pf: 'release', zoneid: 1 });
      const result = await ask(10004, { realm: 0, career: 0, sex: 1, name: `擂${String(stamp).slice(-6)}${i}`, reg_pf: 'release', zone_id: 1 });
      assert.equal(result.code, 1); report.accounts.push({ account, rid: Number(result.id) });
    } finally { client.close(); }
  }
  const db = new Db(path.resolve(__dirname, '../data/runtime-verification/game.db'));
  try {
    const repo = new Repo(db);
    for (let i = 0; i < 2; i++) {
      const { account, rid } = report.accounts[i];
      assert.equal(repo.getRole(rid).account_id, repo.findOrCreateAccount({ account, zoneId: 1 }).id);
      repo.updateRoleFields(rid, { lev: pvpAttributes ? 220 : 160 });
      const hero = createHero(i ? 101010 : 105060, 1, i ? 1 : 100, i ? 1 : pvpAttributes ? 10 : 5);
      if (pvpAttributes && !i) hero.stage=5;
      if (pvpAttributes) repo.saveModule(rid,'rune',{runes:[],books:[4,5]});
      repo.saveModule(rid, 'hero', { heroes: [hero], next_id: 2, max_num: 100, buy_count: 0 });
      repo.saveModule(rid, 'formation', { pos: { [i ? '4' : '1']: 1 } });
      if (i) repo.saveModule(rid, 'tactics', { activated: { [tacticsRow.tactics_id]: 1 }, activeByColor: {},
        wear: { '1': { '1': Number(tacticsRow.tactics_id) } }, bookTaken: {} });
      repo.saveModule(rid, 'artifact', { owned: { '13020010': 1 }, equips: { '1': { id: 13020010, help_id: 0, lev: 1, star: 0, change_lev: 0 } } });
      repo.saveModule(rid, 'bag', { next_id: 1001, items: [{ id: 1000, base_id: 1000110, num: 1, bind: 1 }] });
      repo.saveModule(rid, 'arena', { point: 1000, free_count: 3, buy_count: 0, total_count: 0, claimed_targets: [], seed: 1, logs: [], opponent_ids: [report.accounts[1 - i].rid] });
    }
  } finally { db.close(); }
  const browser = await chromium.launch({ channel: 'msedge', headless: true, args: ['--disable-background-timer-throttling', '--disable-renderer-backgrounding'] });
  try {
    const clients = [];
    for (let i = 0; i < 2; i++) {
      const page = await browser.newPage({ viewport: { width: 390, height: 844 } }), packets = [];
      page.on('websocket', ws => ws.on('framereceived', f => { if (typeof f.payload !== 'string') watch(Buffer.from(f.payload), packets); }));
      page.on('pageerror', e => report.errors.push(e.stack || e.message));
      page.on('requestfailed', r => report.failedRequests.push({ url: r.url(), error: r.failure()?.errorText }));
      page.on('response', r => { if (r.status() >= 400) report.failedRequests.push({ url: r.url(), status: r.status() }); });
      const ask = async (cmd, data = {}) => {
        const start = packets.length; await page.evaluate(({ cmd, data }) => {
          for (const key of ['id', 'record_id']) if (data[key] !== undefined) { const n = Number(data[key]); data[key] = { lowInt: n % 4294967296, highInt: Math.floor(n / 4294967296) }; }
          NetMgr.gInst().sendMsg(cmd, data);
        }, { cmd, data }); return waitPacket(packets, start, cmd);
      };
      const login = async () => {
        await page.goto(origin + '/index.html'); await page.waitForFunction(() => globalThis.LoginCtrl?.gLoginCtrl?.m_sltPoy);
        await page.evaluate(account => LoginCtrl.gInst().startLogin(account), report.accounts[i].account);
        await page.waitForFunction(() => !!LoginCtrl.gInst().m_curSelectServerData); await page.evaluate(() => LoginCtrl.gInst().connectServer());
        await page.waitForFunction(() => !!RoleCtrl.gInst().getRoleInfo() && HangupCtrl.gInst().m_curStageId > 0);
      };
      await login();
      if (pvpAttributes) {
        const heroes=await ask(20000),attrs=heroes.list.find(h=>h.id===1).attr_list;
        assert.equal(attrs.find(a=>a.key===86)?.value,500);assert.equal(attrs.find(a=>a.key===87)?.value,500);
      }
      clients.push({ page, ask, packets, login });
    }
    const [source, target] = clients, { page, ask, packets } = source;
    if(pvpAttributes)report.checks.push('Both actual player hero queries carry activated handbook PvP enhancement/immunity 500');
    const checkPosition = async (client, info) => {
      const rank = await client.ask(15001, { type: 7, page: 1, num: 50 });
      assert.ok(info.pos > 0); assert.equal(info.pos, rank.self_rank);
      assert.equal(info.point, Number(rank.self_val1));
    };
    await page.evaluate(() => ArenaCtrl.gInst().opAnUi());
    const before = await ask(14201); assert.equal(before.free_count, 3);
    await checkPosition(source, before);
    const enemy = before.enemy_list.find(o => Number(o.id) === report.accounts[1].rid);
    assert.ok(enemy); assert.equal(enemy.is_robot, 0);
    const detail = await ask(12090, { order: enemy.order });
    assert.equal(detail.hero_list[0].base_id, 101010); assert.equal(detail.pos_list[0].pos, 4);
    assert.equal(detail.fc, enemy.fc);
    assert.equal(detail.fc, detail.hero_list.reduce((sum, hero) => sum + Number(hero.fc), 0));
    const targetRole = target.packets.findLast(packet => packet.cmd === 12011)?.data;
    assert.ok(targetRole);
    assert.equal(detail.fc, Number(targetRole.fc));
    await page.waitForFunction(fc=>{
      const view=ViewMgr.gInst().getViewByName(ViewConst.anInfoUi);
      return view?.visible&&view.fightLabel?.text===String(fc)&&view.m_heroSlotGroup?.[3]?.m_itemData?.base_id===101010&&view.m_bonesNode?.isFinishLoaded;
    },detail.fc);
    await page.waitForTimeout(300);
    await page.screenshot({ path: path.join(output, 'opponent-detail.png') });
    await page.evaluate(() => ArenaCtrl.gInst().closeEnemyDetail());
    report.checks.push('native opponent detail shows the actual back-row hero and FC');
    const ticket = () => page.evaluate(() => PropsCtrl.gInst().findGoodsNum(1000110));
    assert.equal(await ticket(), 1);
    let recordId = 0;
    for (let fight = 0; fight < 4; fight++) {
      await page.evaluate(() => {
        const mgr = EntityMgr.gInst(); globalThis.__arenaFinished = null; GlobalCtrl.gInst().curSpeedIndex = GlobalCtrl.gInst().maxSpeedIndex;
        if (mgr.__arenaInstalled) return; mgr.__arenaInstalled = true; const original = mgr.finishRoundFight;
        mgr.finishRoundFight = function(...args) {
          if (this.getIsFighting()) { const rec = FightCtrl.gInst().m_roundFightData;
            __arenaFinished = { round: this.m_curRoundIndex, actors: rec.role_list.flatMap((r, i) => r.hero_list.map(h => {
              const a = this.getHeroById(h.id, i + 1), hp = a?.getFightAttri('curHp'); return { group: i + 1, id: h.id, hp: Number(hp?.dataNum ?? hp ?? 0), dead: !a || a.getIsDead() };
            })) };
          } return original.apply(this, args);
        };
      });
      const start = packets.length; assert.equal((await ask(14202, { order: enemy.order, id: enemy.id })).res, 1);
      const record = await waitPacket(packets, start, 14002);
      assert.equal(record.result, 1); assert.equal(record.role_list[1].ga_list[0].base_id, 13020010);
      assert.equal(record.role_list[0].ga_list[0].base_id, 13020010);
      await page.waitForFunction(() => !!globalThis.__arenaFinished && !EntityMgr.gInst().getIsFighting(), null, { timeout: Math.max(90000, record.round_list.length * 45000) });
      const finished = await page.evaluate(() => __arenaFinished);
      assert.ok(finished.round >= record.round_list.length);
      for (const stat of record.hero_stat.filter(s => s.id)) assert.equal(finished.actors.find(a => a.group === stat.group && a.id === stat.id)?.dead, !!stat.is_die);
      const info = await ask(14201), theirs = await target.ask(14201);
      assert.equal(info.free_count, Math.max(0, 2 - fight)); assert.equal(info.total_count, fight + 1);
      assert.equal(info.point, 1000 + 12 * (fight + 1)); assert.equal(theirs.point, 1000 - 12 * (fight + 1));
      assert.equal(theirs.total_count, 0); assert.equal(theirs.free_count, 3);
      await checkPosition(source, info); await checkPosition(target, theirs);
      recordId = Number(info.log_list[0].record_id); assert.equal(Number(theirs.log_list[0].record_id), recordId);
      assert.equal(theirs.log_list[0].result, 4);
      await page.waitForFunction(expected => PropsCtrl.gInst().findGoodsNum(1000110) === expected, fight < 3 ? 1 : 0);
      report.battles.push({ fight, rounds: record.round_list.length, info, theirs, finished });
      await fs.writeFile(path.join(output, `battle-${fight}-record.json`), json(record));
      console.log(json({ completed: fight, rounds: record.round_list.length }));
      await page.evaluate(() => { ArenaCtrl.gInst().closeView(ViewConst.anSucUi); ArenaCtrl.gInst().closeView(ViewConst.anFailUi); });
    }
    const beforeReject = await ask(14201);
    assert.equal((await ask(14202, { order: enemy.order, id: enemy.id })).res, 0);
    assert.deepEqual(await ask(14201), beforeReject);
    report.checks.push('three free fights precede one ticket fight; empty allowance rejects without changing settlement');
    const beforeReplay = await target.ask(14201);
    const replayStart = target.packets.length; assert.equal((await target.ask(14009, { record_id: recordId })).res, 1);
    assert.equal((await waitPacket(target.packets, replayStart, 14002)).record_type, 5);
    await target.page.waitForFunction(() => !EntityMgr.gInst().getIsFighting(), null, { timeout: 90000 });
    const statsStart = target.packets.length; assert.equal((await target.ask(14013, { record_id: recordId })).res, 1);
    const stats = await waitPacket(target.packets, statsStart, 14014); assert.ok(stats.ga_stat.some(s => s.group === 2));
    assert.deepEqual(await target.ask(14201), beforeReplay);
    await page.screenshot({ path: path.join(output, 'settled.png') });
    for (const client of clients) {
      const expected = await client.ask(14201); await client.login();
      const loaded = await client.ask(14201);
      assert.equal(loaded.point, expected.point); assert.equal(loaded.total_count, expected.total_count);
      assert.equal(loaded.free_count, expected.free_count); assert.deepEqual(loaded.log_list, expected.log_list);
      await checkPosition(client, loaded);
    }
    assert.equal(await ticket(), 0);
    report.checks.push('defender receives durable logs and can replay/stat without changing points, tickets or participation; both roles survive re-login');
    assert.deepEqual(report.errors, []); assert.deepEqual(report.failedRequests, []); report.passed = true;
  } finally { await fs.writeFile(path.join(output, 'report.json'), json(report)); await browser.close(); }
  console.log(json({ output, passed: report.passed, checks: report.checks }));
}
main().catch(e => { console.error(e); process.exitCode = 1; });
