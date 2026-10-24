// Native playback against fixed isolated ports/database, with newly-created fixtures only.
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright-core');
// Rebuild HP from public wire effects; internal settlement maps are not sent by R14002.
function replayHp(record) {
  const units = new Map(record.role_list.flatMap((role, i) => role.hero_list.map(h =>
    [`${i + 1}:${h.id}`, { hp: Number(h.hp), max: Number(h.hp_max), shield: Number(h.hp_def) }])));
  const apply = (group, id, effects) => {
    for (const effect of effects || []) {
      const u = units.get(`${group}:${id}`), key = effect.key, value = Number(effect.val);
      if (![2, 3, 5, 7, 13, 26, 27, 31, 39, 41, 44, 45, 46].includes(key)) continue;
      assert.ok(u, `missing HP target ${group}:${id}`);
      assert.ok(Number.isFinite(value), 'non-numeric HP effect');
      if (key === 7) { u.max = value; continue; }
      if (key === 13 || key === 39) { u.hp = value; continue; }
      if (key === 44) { u.shield = Math.max(0, Math.min(u.max, u.shield + value)); continue; }
      let delta = value;
      if (delta < 0 && key !== 31 && key !== 41) { const absorbed = Math.min(u.shield, -delta); u.shield -= absorbed; delta += absorbed; }
      u.hp = Math.max(0, Math.min(u.max, u.hp + delta));
    }
  };
  for (const round of record.round_list) for (const action of [...round.skill_action_list, ...round.buff_action_list].sort((a, b) => a.order - b.order)) {
    for (const play of action.skill_play_list || []) {
      apply(play.self_group, play.self_id, play.self_change_effs);
      apply(play.target_group, play.target_id, play.target_change_effs);
    }
    for (const play of action.buff_play_list || []) apply(play.target_group, play.target_id, play.target_change_effs);
  }
  return units;
}
async function main() {
  const { WsClient } = await import('../src/net/wsClient.ts');
  const { encodeFrame, decode, ByteReader } = await import('../src/net/codec.ts');
  const { Db } = await import('../src/db/db.ts');
  const { Repo } = await import('../src/db/repo.ts');
  const { createHero } = await import('../src/game/modules/hero.ts');
  const send = JSON.parse(await fs.readFile(path.resolve(__dirname, '../data/protocol/send.json')));
  const recv = JSON.parse(await fs.readFile(path.resolve(__dirname, '../data/protocol/recv.json')));
  const stamp = Date.now(), account = `actbs_native_${stamp}`, origin = 'http://127.0.0.1:19000';
  const output = path.resolve(__dirname, '../data/runtime-verification', `actbs-browser-${stamp}`);
  await fs.mkdir(output, { recursive: true });
  const report = { account, origin, errors: [], failedRequests: [], battles: [], checks: [] };
  const stringify = v => JSON.stringify(v, (_, x) => typeof x === 'bigint' ? x.toString() : x, 2);
  const watch = (b, packets) => { const cmd = b.readUInt16LE(4); if (recv[cmd]) packets.push({ cmd, data: decode(recv[cmd], new ByteReader(b.subarray(6))) }); };
  const waitPacket = async (packets, start, cmd) => {
    for (let n = 0; n < 200; n++) { const hit = packets.slice(start).find(p => p.cmd === cmd); if (hit) return hit.data; await new Promise(r => setTimeout(r, 50)); }
    throw Error(`Missing response ${cmd}`);
  };
    let browser, client;
  try {
    client = new WsClient({ url: 'ws://127.0.0.1:19001' }); const setupPackets = []; client.on('message', b => watch(b, setupPackets));
    const setupAsk = async (cmd, data = {}) => { const start = setupPackets.length; client.sendBinary(encodeFrame(cmd, send[cmd], data, { fillDefaults: true })); return waitPacket(setupPackets, start, cmd); };
    await client.connect(); await setupAsk(10012); await setupAsk(10000, { account, pf: 'release', zoneid: 1 });
    const created = await setupAsk(10004, { realm: 0, career: 0, sex: 1, name: `骑${String(stamp).slice(-7)}`, reg_pf: 'release', zone_id: 1 });
    assert.equal(created.code, 1); report.rid = String(created.id); client.close(); client = null;
    // This role has never entered a world session. No online player cache can overwrite the fixture.
    const db = new Db(path.resolve(__dirname, '../data/runtime-verification/game.db'));
    try {
      const repo = new Repo(db), rid = Number(created.id); const row = repo.getRole(rid);
      assert.equal(repo.findOrCreateAccount({ account, zoneId: 1 }).id, row.account_id);
      const heroes = [105060, 105050, 105020, 105010, 105030, 105130].map((id, i) => createHero(id, i + 1, 600, 10));
      heroes.push(createHero(101010, 7, 1, 1));
      repo.updateRoleFields(rid, { lev: 160 });
      repo.saveModule(rid, 'hero', { heroes, next_id: 8, max_num: 100, buy_count: 0 });
      repo.saveModule(rid, 'formation', { pos: { '1': 7 }, bySign: { '13': Object.fromEntries(heroes.slice(0, 6).map(h => [h.id, h.id])), '24': { '4': 7 } } });
      repo.saveModule(rid, 'actBs', { uniqueId: 0, score: 100, difficultyLev: 44, boxType: 0, remainEnter: 1, remainBuy: 5, buffs: {}, dayKey: '', scoreTime: 0 });
      const wallet = repo.loadModule(rid, 'wallet', { res: {} }); wallet.res['-3'] = 1000; repo.saveModule(rid, 'wallet', wallet);
      report.fixture = { heroLevels: 600, unlockedDifficulty: 44, initialScore: 100, mainFormation: 'level-one hero seven', actBsFormation: 'six Wei heroes one to six, three career-one outputs' };
    } finally { db.close(); }
    browser = await chromium.launch({ channel: 'msedge', headless: true, args: ['--disable-background-timer-throttling', '--disable-renderer-backgrounding'] });
    const page = await browser.newPage({ viewport: { width: 900, height: 1000 } }), packets = [];
    page.on('websocket', ws => ws.on('framereceived', f => { if (typeof f.payload !== 'string') watch(Buffer.from(f.payload), packets); }));
    page.on('pageerror', e => report.errors.push(e.stack || e.message));
    page.on('requestfailed', r => report.failedRequests.push({ url: r.url(), error: r.failure()?.errorText }));
    page.on('response', r => { if (r.status() >= 400) report.failedRequests.push({ url: r.url(), status: r.status() }); });
    const ask = async (cmd, data = {}) => { const start = packets.length; await page.evaluate(({ cmd, data }) => NetMgr.gInst().sendMsg(cmd, data), { cmd, data }); return waitPacket(packets, start, cmd); };
    const login = async () => {
      if (page.url() !== 'about:blank') await page.waitForLoadState('networkidle', { timeout: 25000 });
      await page.goto(origin + '/index.html'); await page.waitForFunction(() => globalThis.LoginCtrl?.gLoginCtrl?.m_sltPoy);
      await page.evaluate(a => LoginCtrl.gInst().startLogin(a), account);
      await page.waitForFunction(() => !!LoginCtrl.gInst().m_curSelectServerData); await page.evaluate(() => LoginCtrl.gInst().connectServer());
      await page.waitForFunction(() => !!RoleCtrl.gInst().getRoleInfo() && HangupCtrl.gInst().m_curStageId > 0);
      await page.evaluate(() => ActBsCtrl.gInst().opActBsUi());
      await page.waitForFunction(() => ViewMgr.gInst().viewIsVisible(ViewConst.actBsUi));
    };
    await login(); report.before = await ask(19201);
    assert.equal(report.before.activity_status, 1); assert.equal(report.before.difficulty_lev, 44);
    for (const id of [10011, 10024, 10034, 10041, 10051, 10061, 10074, 10081, 10094, 10104, 10114])
      assert.equal((await ask(19202, { opera_type: 1, buff_id: id })).res, 1);
    // Three career-one heroes violate maximum two; six are still required for the camp rule.
    assert.equal((await ask(19203, { buff_list: [] })).res, 0);
    assert.equal((await ask(19202, { opera_type: 1, buff_id: 10022 })).res, 1);
    report.selected = await ask(19201);
    await page.waitForFunction(expected => JSON.stringify(ActBsCtrl.gInst().bsDt?.bfDts.map(b => b.id)) === JSON.stringify(expected), report.selected.buff_list.map(b => b.id));
    report.nativeSelection = await page.evaluate(() => ActBsCtrl.gInst().bsDt.bfDts.map(b => b.id));
    report.checks.push('all eleven selections have real replies and refresh native model; output/camp restrictions use dedicated team');
    await page.screenshot({ path: path.join(output, 'difficulty-selected.png') });
    await page.evaluate(() => {
      const mgr = EntityMgr.gInst(); globalThis.__actBsFinished = null; GlobalCtrl.gInst().curSpeedIndex = GlobalCtrl.gInst().maxSpeedIndex;
      const original = mgr.finishRoundFight; mgr.finishRoundFight = function(...args) {
        if (this.getIsFighting()) {
          const record = FightCtrl.gInst().m_roundFightData;
          __actBsFinished = { round: this.m_curRoundIndex, type: FightCtrl.gInst().m_fightType, actors: record.role_list.flatMap((r, i) => r.hero_list.map(h => {
            const actor = this.getHeroById(h.id, i + 1), hp = actor?.getFightAttri('curHp');
            return { id: h.id, group: i + 1, hp: Number(hp?.dataNum ?? hp ?? 0), dead: !actor || actor.getIsDead() };
          })) };
        } return original.apply(this, args);
      };
    });
    for (const mode of ['all-groups', 'no-difficulty']) {
    if (mode === 'no-difficulty') {
      for (const buff of report.selected.buff_list.filter(b => b.id)) assert.equal((await ask(19202, { opera_type: 0, buff_id: buff.id })).res, 1);
      await page.waitForFunction(() => ActBsCtrl.gInst().bsDt.bfDts.every(b => b.id === 0));
    }
    const beforeBattle = await ask(19201);
    await page.evaluate(() => { globalThis.__actBsFinished = null; });
    await page.evaluate(() => ViewMgr.gInst().closeExceptPointView({ [ViewConst.mainUpUi]: true }));
    await page.evaluate(() => ActBsCtrl.gInst().opActBsUi());
    await page.waitForFunction(() => ViewMgr.gInst().getViewByName(ViewConst.actBsUi)?.cp7);
    await page.evaluate(() => ViewMgr.gInst().getViewByName(ViewConst.actBsUi).cp7.dispatchEventWith(egret.TouchEvent.TOUCH_TAP, true));
    await page.waitForFunction(() => ViewMgr.gInst().getViewByName(ViewConst.embattleUi)?.m_initOver);
    assert.equal(await page.evaluate(() => ViewMgr.gInst().getViewByName(ViewConst.embattleUi).embattleSign), 13);
    await page.screenshot({ path: path.join(output, mode + '-formation.png') });
    const start = packets.length;
    await page.evaluate(() => ViewMgr.gInst().getViewByName(ViewConst.embattleUi).cp10.dispatchEventWith(egret.TouchEvent.TOUCH_TAP, true));
    const formationReply = await waitPacket(packets, start, 14010); assert.equal(formationReply.res, 1); assert.equal(formationReply.sign, 13);
    assert.equal((await waitPacket(packets, start, 19203)).res, 1);
    const record = await waitPacket(packets, start, 14002), settlement = await waitPacket(packets, start, 19204);
    assert.equal(record.type, 21); assert.equal(record.max_round, 10);
    assert.deepEqual(record.role_list[0].hero_list.map(h => h.id), [1, 2, 3, 4, 5, 6]);
    assert.deepEqual(record.role_list[0].hero_list.map(h => h.pos), [1, 2, 3, 4, 5, 6]);
    await fs.writeFile(path.join(output, `${mode}-record.json`), stringify(record));
    console.log(stringify({ phase: 'challenge', rounds: record.round_list.length, result: record.result, settlement }));
    await page.waitForTimeout(15000);
    const diagnostic = await page.evaluate(() => {
      const mgr = EntityMgr.gInst(), ai = RoundFightAiMgr.gInst();
      const primitive = object => Object.fromEntries(Object.entries(object).filter(([k, v]) => v === null || ['number', 'boolean', 'string'].includes(typeof v)));
      return { entity: primitive(mgr), ai: primitive(ai), finished: globalThis.__actBsFinished,
        views: Object.entries(ViewMgr.gInst().m_viewCacheGroup).map(([name, view]) => ({ name, visible: view.visible })) };
    });
    console.log(stringify({ diagnostic })); await fs.writeFile(path.join(output, 'diagnostic.json'), stringify(diagnostic));
    await page.screenshot({ path: path.join(output, 'playback-diagnostic.png') });
    try { await page.waitForFunction(() => globalThis.__actBsFinished && !EntityMgr.gInst().getIsFighting(), null, { timeout: Math.max(240000, record.round_list.length * 45000) }); }
    catch (error) {
      report.playbackState = await page.evaluate(() => ({ finished: globalThis.__actBsFinished, round: EntityMgr.gInst().m_curRoundIndex, fighting: EntityMgr.gInst().getIsFighting(), type: FightCtrl.gInst().m_fightType, ai: EntityMgr.gInst().m_roundFightAiMgr?.m_curOrder }));
      await page.screenshot({ path: path.join(output, 'playback-failure.png') }); throw error;
    }
    const finished = await page.evaluate(() => __actBsFinished);
    assert.equal(finished.type, 21); assert.ok(finished.round >= record.round_list.length);
    const expectedHp = replayHp(record);
    for (const stat of record.hero_stat.filter(s => s.id)) {
      const actor = finished.actors.find(a => a.id === stat.id && a.group === stat.group);
      assert.equal(actor?.dead ?? true, !!stat.is_die);
      if (actor && !actor.dead) assert.equal(actor.hp, expectedHp.get(`${stat.group}:${stat.id}`).hp, `${mode}: HP ${stat.group}:${stat.id}`);
    }
    if (mode === 'no-difficulty') assert.equal(record.result, 1, 'unmodified native battle must win without difficulty');
    report.battles.push({ mode, rounds: record.round_list.length, result: record.result, settlement, finished });
    await page.screenshot({ path: path.join(output, `${mode}-finished.png`) });
    const after = await ask(19201);
    assert.equal(after.remain_enter_num, beforeBattle.remain_enter_num - Number(record.result === 1));
    assert.equal(after.score, beforeBattle.score + settlement.add_score);
    }
    const after = await ask(19201);
    assert.equal((await ask(19205)).res, 1); assert.equal((await ask(19201)).box_type, 1);
    if (after.score < 250) assert.equal((await ask(19205)).res, 0);
    if (after.remain_enter_num < 2) assert.equal((await ask(19208)).res, 1);
    const saved = await ask(19201); await login(); const reloaded = await ask(19201);
    for (const key of ['score', 'difficulty_lev', 'box_type', 'remain_enter_num', 'remain_buy_num']) assert.equal(reloaded[key], saved[key]);
    assert.deepEqual(reloaded.buff_list, saved.buff_list);
    const verifyDb = new Db(path.resolve(__dirname, '../data/runtime-verification/game.db'));
    try { const formation = new Repo(verifyDb).loadModule(Number(report.rid), 'formation', {});
      assert.deepEqual(formation.pos, { '1': 7 }); assert.deepEqual(formation.bySign['24'], { '4': 7 });
      assert.deepEqual(formation.bySign['13'], Object.fromEntries([1, 2, 3, 4, 5, 6].map(id => [String(id), id])));
    } finally { verifyDb.close(); }
    report.checks.push('Native challenge and formation-save buttons use sign13, exact six heroes/positions; type21 playback HP/death, result/attempts/score, chest, purchase and cold login agree; main/decoy24 unchanged');
    assert.deepEqual(report.errors, []); assert.deepEqual(report.failedRequests, []); report.passed = true;
  } catch (error) { report.failure = error.stack || String(error); throw error; }
  finally { client?.close(); if (browser) await browser.close(); await fs.writeFile(path.join(output, 'report.json'), stringify(report)); console.log(stringify({ output, ...report })); }
}
main().catch(e => { console.error(e); process.exitCode = 1; });
