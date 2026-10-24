// Disposable SQLite fixture on isolated 19000/19001; exercises the native UI and server settlement.
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright-core');

async function main() {
  const { Db } = await import('../src/db/db.ts');
  const { Repo } = await import('../src/db/repo.ts');
  const { Player } = await import('../src/game/player.ts');
  const { GameData } = await import('../src/data/configLoader.ts');
  const { createHero } = await import('../src/game/modules/hero.ts');
  const { getDungeonSave } = await import('../src/game/modules/dungeon.ts');
  const { ourUnits } = await import('../src/game/services/battle.ts');
  const { WORLD_DEPS } = await import('./testEnv.ts');
  const { decode, ByteReader } = await import('../src/net/codec.ts');
  const root = path.resolve(__dirname, '../data/runtime-verification'), dbFile = path.join(root, 'game.db');
  const stamp = Date.now(), output = path.join(root, 'tower-buff-browser-' + stamp);
  await fs.mkdir(output, { recursive: true });
  const recv = JSON.parse(await fs.readFile(path.join(__dirname, '../data/protocol/recv.json')));
  const report = { origin: 'http://127.0.0.1:19000', account: 'tower_buff_' + stamp,
    isolatedProgressFixture: true, errors: [], failedRequests: [], checks: [] };
  const db = new Db(dbFile);
  try {
    const repo = new Repo(db), data = new GameData('data/config');
    const account = repo.findOrCreateAccount({ account: report.account, zoneId: 1 });
    const row = repo.createRole({ accountId: account.id, zoneId: 1, name: 'Tower' + String(stamp).slice(-6),
      career: 0, sex: 1, realm: 0, lev: 180, gold: 0 });
    report.rid = row.rid;
    const player = new Player(repo, row);
    player.set('hero', { heroes: [createHero(101010, 1, 600, 1), createHero(201010, 2, 600, 1)], next_id: 3, max_num: 100, buy_count: 0 });
    player.set('formation', { pos: { '1': 1, '2': 2 } });
    const save = getDungeonSave(player);
    save.trial = {best:10,start:1,next:11,status:2,passed:Array.from({length:10},(_,i)=>i+1)};
    const units = ourUnits({ world: { deps: WORLD_DEPS(data) } }, player);
    report.hpMax = units[0].hp_max; report.initialHp = Math.round(units[0].hp_max / 2);
    save.endlessRun = { buffId: 10006, buffUntil: 10, hp: { '1': report.initialHp, '2': 0 } };
    player.markDirty('dungeon'); assert.equal(player.flush(true), true);
  } finally { db.close(); }
  const state = () => { const db = new Db(dbFile); try {
    const repo = new Repo(db); return Object.fromEntries(['dungeon', 'wallet', 'bag'].map(k => [k, repo.loadModule(report.rid, k, {})]));
  } finally { db.close(); } };
  const browser = await chromium.launch({ channel: 'msedge', headless: true,
    args: ['--disable-background-timer-throttling', '--disable-renderer-backgrounding'] });
  const page = await browser.newPage({ viewport: { width: 900, height: 1000 } }), packets = [];
  page.on('websocket', ws => ws.on('framereceived', frame => {
    if (typeof frame.payload === 'string') return;
    const buffer = Buffer.from(frame.payload), cmd = buffer.readUInt16LE(4);
    if (recv[cmd]) packets.push({ cmd, data: decode(recv[cmd], new ByteReader(buffer.subarray(6))) });
  }));
  page.on('pageerror', e => report.errors.push(e.stack || e.message));
  page.on('requestfailed', req => report.failedRequests.push(req.url()));
  page.on('response', res => { if (res.status() >= 400) report.failedRequests.push(res.url()); });
  const waitPacket = async (start, cmd) => {
    await page.waitForFunction(() => true);
    const end = Date.now() + 30000;
    while (!packets.slice(start).some(p => p.cmd === cmd)) {
      assert.ok(Date.now() < end, 'Timed out waiting for ' + cmd); await page.waitForTimeout(100);
    }
    return packets.slice(start).find(p => p.cmd === cmd).data;
  };
  const ask = async (cmd, data = {}) => { const start = packets.length;
    await page.evaluate(({ cmd, data }) => NetMgr.gInst().sendMsg(cmd, data), { cmd, data });
    return waitPacket(start, cmd);
  };
  const shot = name => page.screenshot({ path: path.join(output, name + '.png') });
  async function login() {
    await page.goto(report.origin + '/index.html');
    await page.waitForFunction(() => globalThis.LoginCtrl?.gLoginCtrl?.m_sltPoy);
    await page.evaluate(account => LoginCtrl.gInst().startLogin(account), report.account);
    await page.waitForFunction(() => !!LoginCtrl.gInst().m_curSelectServerData);
    await page.evaluate(() => LoginCtrl.gInst().connectServer());
    await page.waitForFunction(() => !!RoleCtrl.gInst().getRoleInfo() && HangupCtrl.gInst().m_curStageId > 0);
    await page.waitForTimeout(1000); await page.mouse.click(10, 10);
    await page.evaluate(() => ViewMgr.gInst().closeExceptPointView({ [ViewConst.mainUpUi]: true }));
  }
  async function openBuff() {
    await page.waitForFunction(() => !EntityMgr.gInst().getIsFighting());
    const start = packets.length;
    await page.evaluate(() => { ETCtrl.gInst().sd11030(1); ETCtrl.gInst().opEBuffUi(null); });
    const reply = await waitPacket(start, 11033);
    await page.waitForFunction(() => {
      const view = ViewMgr.gInst().getViewByName(ViewConst.eTBfUi);
      return view?.cp2?.numChildren === 3 && Array.from({ length: 3 }, (_, i) => view.cp2.getChildAt(i))
        .every(r => r.cp3?.texture?.textureWidth > 1 && r.cp0?.text);
    });
    return reply;
  }
  let clockChanged = false;
  try {
    await login();
    assert.equal((await ask(14010, { type: 7, sign: 0, list: [{ pos: 3, id: 1 }, { pos: 6, id: 2 }] })).res, 1);
    const savedTrial = await ask(14012, { type: 7, sign: 0 });
    assert.deepEqual(savedTrial.pos_list, [{ pos: 3, id: 1 }, { pos: 6, id: 2 }]);
    const savedMain = await ask(14012, { type: 1, sign: 0 });
    assert.deepEqual(savedMain.pos_list, [{ pos: 1, id: 1 }, { pos: 2, id: 2 }]);
    report.checks.push('Native trial formation save and query persist separate positions without editing the main team');
    const entered = await openBuff(); report.entered = entered;
    assert.equal(entered.enter_id, 11); assert.deepEqual(entered.buff_list.map(b => b.id), [10007, 10008, 10009]);
    assert.equal(entered.hero_list[0].hp, report.initialHp); assert.equal(entered.hero_list[1].hp, 0);
    await page.evaluate(() => {
      globalThis.__towerFinishes = [];
      const mgr = EntityMgr.gInst(), finish = mgr.finishRoundFight;
      mgr.finishRoundFight = function(...args) {
        if (this.getIsFighting()) __towerFinishes.push({ stage: ETCtrl.gInst().fightId,
          heroes: [1, 2].map(id => { const actor = this.getHeroById(id, 1), hp = actor?.getFightAttri('curHp');
            return { id, hp: Number(hp?.dataNum ?? hp ?? 0), dead: !actor || actor.getIsDead() }; }) });
        return finish.apply(this, args);
      };
    });
    await shot('01-three-real-bonuses'); const start = packets.length;
    await page.evaluate(() => {
      const list = ViewMgr.gInst().getViewByName(ViewConst.eTBfUi).cp2;
      for (let i = 0; i < list.numChildren; i++) {
        const renderer = list.getChildAt(i);
        if (renderer.data.id === 10007) { renderer.cp2.dispatchEventWith(egret.TouchEvent.TOUCH_TAP, true); return; }
      }
      throw Error('Recovery bonus button absent');
    });
    const reply = await waitPacket(start, 11031); report.challenge = reply;
    assert.equal(reply.res, 1); assert.equal(reply.is_win, 1); assert.equal(reply.buff_id, 10007);
    assert.deepEqual(reply.ids.map(v => v.id), [11, 12, 13, 14, 15]);
    await page.waitForFunction(() => EntityMgr.gInst().getIsFighting() && EntityMgr.gInst().m_curRoundIndex > 0);
    await shot('02-real-battle');
    const playbackStart = Date.now(); let lastCursor = '', lastProgress = playbackStart, lastLogged = 0;
    report.progress = [];
    while (packets.slice(start).filter(p => p.cmd === 14002 && p.data.type === 5).length < 5 ||
      await page.evaluate(() => EntityMgr.gInst().getIsFighting() || __towerFinishes.length < 5)) {
      const progress = await page.evaluate(() => { const mgr = EntityMgr.gInst();
        return { stage: ETCtrl.gInst().fightId, round: mgr.m_curRoundIndex, order: mgr.m_curFrameParentIndex,
          sub: mgr.m_curFrameChildIndex, status: RoundFightAiMgr.gInst().m_status, active: mgr.getIsFighting() }; });
      const cursor = [progress.stage, progress.round, progress.order, progress.sub, progress.active].join(':');
      if (cursor !== lastCursor) { lastCursor = cursor; lastProgress = Date.now(); }
      assert.ok(Date.now() - lastProgress < 60000, 'Native trial cursor stopped for sixty seconds: ' + cursor);
      const actions = packets.slice(start).filter(p => p.cmd === 14002 && p.data.type === 5)
        .reduce((n, p) => n + p.data.round_list.reduce((m, r) => m + r.skill_action_list.length, 0), 0);
      assert.ok(Date.now() - playbackStart < Math.max(240000, actions * 6500 + 30000), 'Native trial exceeded action-based playback budget');
      if (Date.now() - lastLogged > 15000) {
        lastLogged = Date.now(); report.progress.push({ ...progress, elapsedMs: Date.now() - playbackStart });
        await fs.writeFile(path.join(output, 'progress.json'), JSON.stringify(report.progress, null, 2));
        console.log(JSON.stringify({ progress, elapsedMs: Date.now() - playbackStart }));
      }
      await page.waitForTimeout(250);
    }
    report.stageRecords = packets.slice(start).filter(p => p.cmd === 14002 && p.data.type === 5).map(p => p.data);
    assert.equal(report.stageRecords.length, 5);
    for (const record of report.stageRecords) { assert.equal(record.result, 1); assert.equal(Number(record.role_list[0].hero_list[1].hp), 0); }
    const first = report.stageRecords[0].role_list[0].hero_list[0];
    assert.equal(Number(first.hp_max), report.hpMax); assert.equal(Number(first.hp), report.initialHp + Math.round(report.hpMax * .1));
    await shot('03-five-stage-finish'); const settled = state();
    report.nativeFinishes = await page.evaluate(() => __towerFinishes);
    assert.deepEqual(report.nativeFinishes.map(r => r.stage), [11, 12, 13, 14, 15]);
    for (let i = 0; i < 5; i++) for (const hero of report.nativeFinishes[i].heroes) {
      const next = report.stageRecords[i + 1]?.role_list[0].hero_list.find(h => h.id === hero.id);
      const expected = next ? Number(next.hp) : settled.dungeon.endlessRun.hp[String(hero.id)];
      assert.equal(hero.hp, expected, 'Native stage ' + (11 + i) + ' HP must equal the inherited server life');
      assert.equal(hero.dead, expected <= 0);
    }
    assert.ok(settled.dungeon.trial.passed.includes(15));
    assert.deepEqual(settled.dungeon.his, {});
    assert.equal(settled.dungeon.trial.status, 2);
    assert.equal(settled.dungeon.trial.best, 15);
    assert.equal(settled.dungeon.trial.next, 16);
    assert.deepEqual(settled.dungeon.trial.passed, Array.from({length:15}, (_,i)=>i+1));
    const panel = await ask(11030, {sign:1});
    assert.equal(panel.status, 2); assert.equal(panel.start_id, 1); assert.equal(panel.today_max_count, 15);
    assert.deepEqual(panel.today_pass_ids.map(x=>x.id), Array.from({length:15},(_,i)=>i+1));
    assert.equal(panel.max_id, 15);
    await page.waitForFunction(() => ETCtrl.gInst().getMaxId() === 15);
    assert.deepEqual(await page.evaluate(() => ETCtrl.gInst().gAccuRw()), {coin:352500,exp:513000});
    assert.deepEqual((await ask(11004, {type:1})).his_list, []);
    assert.equal(settled.dungeon.endlessRun.buffId, 10007);
    assert.deepEqual(settled.dungeon.endlessRun.positions, { '3': 1, '6': 2 });
    report.checks.push('Three actual bonus cards with textures; native recovery button; five independently requested and played stages; inherited dead hero stays dead and recovery never increases maximum HP');
    await login(); const reentered = await openBuff(); report.reentered = reentered;
    assert.equal(reentered.enter_id, 16); assert.deepEqual(reentered.buff_list.map(b => b.id), [10001, 10002, 10003]);
    assert.equal(reentered.hero_list[0].hp, settled.dungeon.endlessRun.hp['1']); assert.equal(reentered.hero_list[1].hp, 0);
    const reloaded = state();
    assert.deepEqual(reloaded.dungeon, settled.dungeon); assert.deepEqual(reloaded.wallet, settled.wallet); assert.deepEqual(reloaded.bag, settled.bag);
    const formation = await ask(14012, { type: 7, sign: 0 });
    assert.deepEqual(formation.pos_list, [{ pos: 3, id: 1 }, { pos: 6, id: 2 }]);
    assert.equal(formation.hp_list.find(h => h.id === 2).hp, 0);
    await page.waitForFunction(() => EmbattleCtrl.gInst().isDeadH(2));
    assert.equal((await ask(14010, { type: 7, sign: 0, list: [{ pos: 1, id: 1 }] })).res, 0);
    assert.equal((await ask(14010, { type: 1, sign: 0, list: [{ pos: 6, id: 2 }] })).res, 1);
    assert.equal((await ask(20012, { ids: [{ id: 1 }] })).res, 0);
    const replaced = await ask(30303, { id: 1 });
    assert.equal(replaced.res, 0); assert.match(replaced.msg, /试练塔/);
    const unchanged = await openBuff();
    assert.deepEqual(unchanged.hero_list.map(h => h.id), [1, 2]);
    assert.equal(unchanged.hero_list[0].hp, settled.dungeon.endlessRun.hp['1']);
    assert.equal(unchanged.hero_list[1].hp, 0);
    report.checks.push('Native formation query identifies the dead hero; trial replacement is refused and editing the main team leaves the frozen trial team and inherited life unchanged');
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(400); await shot('04-mobile-inherited-life');
    const quitStart = packets.length; await page.evaluate(() => ETCtrl.gInst().sd11035());
    assert.equal((await waitPacket(quitStart, 11035)).res, 1);
    assert.deepEqual(state().dungeon.endlessRun, { buffId: 0, buffUntil: 0, hp: {} });
    assert.equal((await ask(11030, {sign:1})).status, 3);
    await login(); const afterQuit = await openBuff();
    assert.equal(afterQuit.enter_id, 1);
    assert.deepEqual(afterQuit.hero_list.map(h => h.id), [1, 2]);
    for (const hero of afterQuit.hero_list) assert.equal(hero.hp, hero.hp_max);
    assert.equal((await ask(14010, { type: 7, sign: 0, list: [{ pos: 2, id: 2 }] })).res, 1);
    const newTeam = await openBuff(); assert.deepEqual(newTeam.hero_list.map(h => h.id), [2]);
    report.checks.push('Relogin preserves stage 16, exact inherited life and rewards; quit reset is durable across another login');
    clockChanged = true; await ask(10110, {cmd:'设服务器时间 2026-10-24 00:00:00'});
    const nextDay = await ask(11030, {sign:1});
    assert.equal(nextDay.status, 1); assert.equal(nextDay.start_id, 5); assert.equal(nextDay.max_id, 15);
    assert.equal(nextDay.today_max_count, 0); assert.deepEqual(nextDay.today_pass_ids, []);
    const dailyFormation = await ask(14012, {type:7,sign:0});
    assert.deepEqual(dailyFormation.hp_list, []);
    const saveDeadline = Date.now()+30000;
    while(state().dungeon.day !== '2026-10-24') {
      assert.ok(Date.now()<saveDeadline, 'World midnight reset must reach SQLite');
      await page.waitForTimeout(250);
    }
    assert.equal(state().dungeon.endlessRun, undefined);
    assert.equal((await ask(11034, {id:11})).res, 0);
    await page.evaluate(() => {ETCtrl.gInst().clsEBuffUi();ETCtrl.gInst().sd11030(0);});
    await page.waitForFunction(() => ViewMgr.gInst().getViewByName(ViewConst.eTMainUi)?.cp19?.text === '从第5关开始');
    await page.waitForTimeout(400); await shot('05-next-day-start');
    await ask(10110, {cmd:'设服务器时间 2026-10-23 23:59:59'});
    const backward = await ask(11030, {sign:1}); assert.deepEqual(backward, nextDay);
    assert.deepEqual(await page.evaluate(() => ETCtrl.gInst().gAccuRw()), {coin:0,exp:0});
    report.checks.push('Native daily panel starts at historical best minus ten, clears life and accumulated daily awards, rejects old replay and resists backward clock');
    assert.deepEqual(report.errors, []); assert.deepEqual(report.failedRequests, []); report.passed = true;
  } catch (error) {
    report.passed = false; report.failure = error.stack || String(error); process.exitCode = 1;
    report.ui = await page.evaluate(() => { const mgr = globalThis.EntityMgr?.gInst();
      return { stage: globalThis.ETCtrl?.gInst()?.fightId, round: mgr?.m_curRoundIndex, order: mgr?.m_curFrameParentIndex,
        sub: mgr?.m_curFrameChildIndex, active: mgr?.getIsFighting(), status: globalThis.RoundFightAiMgr?.gInst()?.m_status }; }).catch(() => null);
    await shot('failure').catch(() => {});
  } finally {
    if(clockChanged)try {await ask(10110,{cmd:'恢复服务器时间'});report.clockRestored=true;}
    catch(error){report.clockFailure=String(error);report.passed=false;process.exitCode=1;}
    await fs.writeFile(path.join(output, 'report.json'), JSON.stringify(report, (_, value) => typeof value === 'bigint' ? String(value) : value, 2));
    await fs.writeFile(path.join(output, 'packets.json'), JSON.stringify(packets, (_, value) => typeof value === 'bigint' ? String(value) : value, 2));
    await browser.close(); console.log(JSON.stringify({ output, passed: report.passed, failure: report.failure, errors: report.errors, failedRequests: report.failedRequests }));
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
