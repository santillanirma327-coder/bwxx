// Disposable progress fixtures. Uses real S14102 and native playback on isolated 19000/19001.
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
  const { getHangup } = await import('../src/game/modules/hangup.ts');
  const { decode, ByteReader } = await import('../src/net/codec.ts');
  const root = path.resolve(__dirname, '../data/runtime-verification'), stamp = Date.now();
  const output = path.join(root, 'main-enemy-browser-' + stamp), dbFile = path.join(root, 'game.db');
  await fs.mkdir(output, { recursive: true });
  const data = new GameData('data/config');
  const recv = JSON.parse(await fs.readFile(path.join(__dirname, '../data/protocol/recv.json')));
  const report = { origin: 'http://127.0.0.1:19000', isolatedProgressFixture: true, errors: [], failedRequests: [], cases: [] };
  function withRepo(fn) { const db = new Db(dbFile); try { return fn(new Repo(db)); } finally { db.close(); } }
  const browser = await chromium.launch({ channel: 'msedge', headless: true,
    args: ['--disable-background-timer-throttling', '--disable-renderer-backgrounding'] });
  try {
    for (const fixture of [{ stage: 101, base: 105010, lev: 600, star: 5, win: true },
      { stage: 600, base: 101010, lev: 200, star: 1, win: false }]) {
      const account = 'main_enemy_' + stamp + '_' + fixture.stage;
      const rid = withRepo(repo => {
        const a = repo.findOrCreateAccount({ account, zoneId: 1 });
        const row = repo.createRole({ accountId: a.id, zoneId: 1, name: 'Main' + fixture.stage + String(stamp).slice(-4),
          career: 0, sex: 1, realm: 0, lev: 180, gold: 0 });
        const player = new Player(repo, row), hero = createHero(fixture.base, 1, fixture.lev, fixture.star);
        hero.stage = 5;
        player.set('hero', { heroes: [hero], next_id: 2, max_num: 100, buy_count: 0 });
        player.set('formation', { pos: { '3': 1 } });
        const hang = getHangup(player); hang.cur_id = fixture.stage; hang.passCount = fixture.stage - 1;
        player.markDirty('hangup'); assert.equal(player.flush(true), true); return row.rid;
      });
      const state = () => withRepo(repo => ({ hangup: repo.loadModule(rid, 'hangup', {}),
        wallet: repo.loadModule(rid, 'wallet', {}), bag: repo.loadModule(rid, 'bag', {}) }));
      const result = { ...fixture, account, rid, checks: [], progress: [] }; report.cases.push(result);
      const page = await browser.newPage({ viewport: { width: 900, height: 1000 } }), packets = [];
      page.on('pageerror', e => report.errors.push({ stage: fixture.stage, error: e.stack || e.message }));
      page.on('requestfailed', r => report.failedRequests.push(r.url()));
      page.on('response', r => { if (r.status() >= 400) report.failedRequests.push(r.url()); });
      page.on('websocket', ws => ws.on('framereceived', frame => {
        if (typeof frame.payload === 'string') return;
        const b = Buffer.from(frame.payload), cmd = b.readUInt16LE(4);
        if (recv[cmd]) packets.push({ cmd, data: decode(recv[cmd], new ByteReader(b.subarray(6))) });
      }));
      const waitPacket = async (start, cmd) => {
        const end = Date.now() + 30000;
        while (!packets.slice(start).some(p => p.cmd === cmd)) {
          assert.ok(Date.now() < end, 'Missing packet ' + cmd); await page.waitForTimeout(100);
        }
        return packets.slice(start).find(p => p.cmd === cmd).data;
      };
      const ask = async (cmd, payload = {}) => { const start = packets.length;
        await page.evaluate(({ cmd, payload }) => NetMgr.gInst().sendMsg(cmd, payload), { cmd, payload });
        return waitPacket(start, cmd);
      };
      const login = async () => {
        await page.goto(report.origin + '/index.html');
        await page.waitForFunction(() => globalThis.LoginCtrl?.gLoginCtrl?.m_sltPoy);
        await page.evaluate(a => LoginCtrl.gInst().startLogin(a), account);
        await page.waitForFunction(() => !!LoginCtrl.gInst().m_curSelectServerData);
        await page.evaluate(() => LoginCtrl.gInst().connectServer());
        await page.waitForFunction(() => !!RoleCtrl.gInst().getRoleInfo() && HangupCtrl.gInst().m_curStageId > 0);
        await page.waitForTimeout(1000); await page.mouse.click(10, 10);
        await page.evaluate(() => { ViewMgr.gInst().closeExceptPointView({ [ViewConst.mainUpUi]: true });
          const ctrl = GlobalCtrl.gInst(); ctrl.curSpeedIndex = ctrl.maxSpeedIndex; });
      };
      try {
        await login(); assert.equal((await ask(14101)).cur_id, fixture.stage);
        const before = state(); const start = packets.length;
        await page.evaluate(() => {
          globalThis.__mainFinished = null;
          const mgr = EntityMgr.gInst(), finish = mgr.finishRoundFight;
          mgr.finishRoundFight = function(...args) {
            if (this.getIsFighting()) __mainFinished = { round: this.m_curRoundIndex,
              actors: [1, 2].flatMap(group => (group === 1 ? [1] : [90000,90001,90002,90003,90004,90005]).map(id => {
                const actor = this.getHeroById(id, group), hp = actor?.getFightAttri('curHp');
                return { group, id, hp: Number(hp?.dataNum ?? hp ?? 0), dead: !actor || actor.getIsDead() };
              })) };
            return finish.apply(this, args);
          };
          HangupCtrl.gInst().comfirmChanllage();
        });
        const response = await waitPacket(start, 14102), record = await waitPacket(start, 14002);
        result.response = response; result.record = record;
        assert.equal(response.res, 1); assert.equal(record.result, fixture.win ? 1 : 0);
        const wanted = String(data.record('main_guard_data', 'stageData', fixture.stage).city_mon).split(';')
          .map(s => s.split('#').map(Number)).sort((a, b) => a[0] - b[0]);
        assert.equal(wanted.length, 6); assert.deepEqual(record.role_list[1].hero_list.map(h => [h.pos, h.base_id]), wanted);
        assert.deepEqual(record.role_list[0].hero_list.map(h => [h.pos, h.base_id]), [[3, fixture.base]]);
        const settled = state();
        const stored = withRepo(repo => repo.getBattleRecord(1, settled.hangup.last_record_id));
        assert.ok(stored); assert.equal(stored.result, record.result);
        assert.equal(settled.hangup.cur_id, fixture.stage + (fixture.win ? 1 : 0));
        const coinReward = Object.values(data.record('main_guard_data', 'stageData', fixture.stage).reward)
          .filter(d => d.label === 'item' && d.base_id === 4).reduce((n, d) => n + Number(d.num), 0);
        assert.equal(Number(settled.wallet.res?.['-2'] ?? 0) - Number(before.wallet.res?.['-2'] ?? 0), fixture.win ? coinReward : 0);
        const notices = packets.slice(start).filter(p => p.cmd === 17021 && p.data.notice_type === 4);
        assert.equal(notices.length > 0, fixture.win);
        if (!fixture.win) { assert.deepEqual(settled.wallet, before.wallet); assert.deepEqual(settled.bag, before.bag); }
        await page.waitForFunction(() => !!EntityMgr.gInst().m_roundFrameData || !!__mainFinished);
        await page.screenshot({ path: path.join(output, fixture.stage + '-playing.png') });
        const begin = Date.now(), actions = record.round_list.reduce((n, r) => n + r.skill_action_list.length, 0);
        let lastCursor = '', moved = begin, logged = 0;
        while (!await page.evaluate(() => !!__mainFinished && !EntityMgr.gInst().getIsFighting())) {
          const progress = await page.evaluate(() => { const m = EntityMgr.gInst();
            return { round: m.m_curRoundIndex, order: m.m_curFrameParentIndex, sub: m.m_curFrameChildIndex }; });
          const cursor = JSON.stringify(progress);
          if (cursor !== lastCursor) { lastCursor = cursor; moved = Date.now(); }
          assert.ok(Date.now() - moved < 60000, 'Native main playback stopped: ' + cursor);
          assert.ok(Date.now() - begin < Math.max(180000, actions * 6500 + 30000), 'Native main action budget exceeded');
          if (Date.now() - logged > 15000) { logged = Date.now(); result.progress.push(progress);
            console.log(JSON.stringify({ stage: fixture.stage, progress })); }
          await page.waitForTimeout(250);
        }
        result.finished = await page.evaluate(() => __mainFinished);
        for (const group of [1, 2]) for (const [id, hp] of Object.entries(group === 1 ? stored.our_hp_left : stored.foe_hp_left)) {
          const actor = result.finished.actors.find(a => a.group === group && a.id === Number(id));
          assert.ok(actor); assert.equal(actor.hp, Number(hp));
          assert.equal(actor.dead, !!stored.hero_stat.find(h => h.group === group && h.id === Number(id)).is_die);
        }
        await page.screenshot({ path: path.join(output, fixture.stage + '-finished.png') });
        await login(); assert.equal((await ask(14101)).cur_id, settled.hangup.cur_id);
        const reloaded = state(); assert.deepEqual(reloaded.hangup, settled.hangup);
        assert.deepEqual(reloaded.wallet, settled.wallet); assert.deepEqual(reloaded.bag, settled.bag);
        result.checks.push('Real challenge retains all six configured enemies and the single saved ally position',
          'Native final HP and death agree with the durable server record',
          fixture.win ? 'Victory advances and grants the exact coin reward once' : 'Defeat neither advances nor grants rewards',
          'Relogin preserves progression, wallet and bag');
        result.passed = true;
      } catch (e) { result.failure = e.stack || String(e);
        await page.screenshot({ path: path.join(output, fixture.stage + '-failure.png') }).catch(() => {}); throw e;
      } finally { await fs.writeFile(path.join(output, fixture.stage + '-packets.json'),
        JSON.stringify(packets, (_, v) => typeof v === 'bigint' ? String(v) : v, 2)); await page.close(); }
    }
    assert.deepEqual(report.errors, []); assert.deepEqual(report.failedRequests, []); report.passed = true;
  } catch (e) { report.failure = e.stack || String(e); process.exitCode = 1;
  } finally { await fs.writeFile(path.join(output, 'report.json'),
    JSON.stringify(report, (_, v) => typeof v === 'bigint' ? String(v) : v, 2));
    await browser.close(); console.log(JSON.stringify({ output, passed: report.passed, failure: report.failure, errors: report.errors, failedRequests: report.failedRequests })); }
}
main().catch(e => { console.error(e); process.exitCode = 1; });
