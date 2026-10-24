// Fixed disposable database service on 19000/19001. No reference account is used.
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright-core');
async function main() {
  const { WsClient } = await import('../src/net/wsClient.ts');
  const { encodeFrame, decode, ByteReader } = await import('../src/net/codec.ts');
  const { Db } = await import('../src/db/db.ts'), { Repo } = await import('../src/db/repo.ts');
  const { Player } = await import('../src/game/player.ts'), { getByLabel } = await import('../src/game/services/wallet.ts');
  const { countItem } = await import('../src/game/services/item.ts'), { resourceLabelOfItem } = await import('../src/game/services/attrs.ts');
  const send = JSON.parse(await fs.readFile(path.resolve(__dirname, '../data/protocol/send.json')));
  const recv = JSON.parse(await fs.readFile(path.resolve(__dirname, '../data/protocol/recv.json')));
  const stamp = Date.now(); const origin = 'http://127.0.0.1:19000';
  let testDate = process.env.BOSS_TEST_DATE || new Date(Date.now() + 32 * 3600000).toISOString().slice(0, 10);
  const fixtureDb = new Db(path.resolve(__dirname, '../data/runtime-verification/game.db'));
  try {
    const repo = new Repo(fixtureDb);
    if (process.env.BOSS_TEST_DATE) assert.equal(!!repo.getGlobal('guildBoss:settled:' + testDate), false, 'Explicit fixture date was already settled');
    else for (let n = 0; repo.getGlobal('guildBoss:settled:' + testDate); n++) {
      assert.ok(n < 366, 'No unused fixture date');
      testDate = new Date(Date.parse(testDate + 'T12:00:00Z') + 86400000).toISOString().slice(0, 10);
    }
  } finally { fixtureDb.close(); }
  const output = path.resolve(__dirname, '../data/runtime-verification', `boss-browser-${stamp}`); await fs.mkdir(output, { recursive: true });
  const report = { origin, testDate, accounts: [], errors: [], failedRequests: [], battles: [], checks: [] };
  const stringify = obj => JSON.stringify(obj, (_, v) => typeof v === 'bigint' ? v.toString() : v, 2);
  function balances(ids) {
    const db = new Db(path.resolve(__dirname, '../data/runtime-verification/game.db'));
    try { const repo = new Repo(db), p = new Player(repo, repo.getRole(Number(report.accounts[0].rid)));
      return Object.fromEntries(ids.map(id => { const label = resourceLabelOfItem(id); return [id, label ? getByLabel(p, label) : countItem(p, id)]; }));
    } finally { db.close(); }
  }
  const watch = (buffer, packets) => { const cmd = buffer.readUInt16LE(4); if (recv[cmd]) packets.push({ cmd, data: decode(recv[cmd], new ByteReader(buffer.subarray(6))) }); };
  async function waitPacket(packets, start, cmd) {
    for (let i = 0; i < 200; i++) { const hit = packets.slice(start).find(p => p.cmd === cmd); if (hit) return hit.data; await new Promise(r => setTimeout(r, 50)); }
    throw Error(`Missing response ${cmd}`);
  }
  async function connect(account, create = false) {
    const client = new WsClient({ url: 'ws://127.0.0.1:19001' }); const packets = []; client.on('message', b => watch(b, packets));
    const ask = async (cmd, data = {}) => { const start = packets.length; client.sendBinary(encodeFrame(cmd, send[cmd], data, { fillDefaults: true })); return waitPacket(packets, start, cmd); };
    await client.connect(); await ask(10012); await ask(10000, { account, pf: 'release', zoneid: 1 });
    const rid = create ? (await ask(10004, { realm: 0, career: 0, sex: 1, name: `B${account.slice(-6)}`, reg_pf: 'release', zone_id: 1 })).id : report.accounts.find(a => a.account === account).rid;
    await ask(10006, { rid, time: Date.now(), ticket: '', currentpf: 'release' }); return { client, packets, ask, rid };
  }
  let browser, second, cleanup;
  try {
    for (let i = 0; i < 2; i++) {
      const account = `boss_native_${stamp}_${i}`; const c = await connect(account, true); report.accounts.push({ account, rid: c.rid });
      try {
        for (const cmd of ['设等级 160', '获得非绑元宝 1000', '模拟后台充值 30', '发武将 105060 10 300', '发武将 101010 1 1']) await c.ask(10110, { cmd });
        const roster = (await c.ask(20000)).list; const strong = roster.findLast(h => h.base_id === 105060); const weak = roster.findLast(h => h.base_id === 101010);
        Object.assign(report.accounts[i], { strong: strong.id, weak: weak.id });
        for (const [type, sign, pos] of [[14, 5, 2], [15, 6, 3]]) assert.equal((await c.ask(14010, { type, sign, list: [{ pos, id: i === 0 ? strong.id : weak.id }] })).res, 1);
        assert.equal((await c.ask(18003, { name: `测${String(stamp).slice(-5)}${i}`, join_type: 0, need_lev: 1, flag_id: 1 })).res, 1);
      } finally { c.client.close(); }
    }
    second = await connect(report.accounts[1].account);
    await second.ask(10110, { cmd: `设服务器时间 ${testDate} 10:00:00` });
    browser = await chromium.launch({ channel: 'msedge', headless: true, args: ['--disable-background-timer-throttling', '--disable-renderer-backgrounding'] });
    const page = await browser.newPage({ viewport: { width: 900, height: 1000 } }); const packets = [];
    page.on('websocket', ws => ws.on('framereceived', frame => { if (typeof frame.payload !== 'string') { const b = Buffer.from(frame.payload); if (b.length >= 6) watch(b, packets); } }));
    page.on('pageerror', e => report.errors.push(e.stack || e.message));
    page.on('requestfailed', r => report.failedRequests.push({ url: r.url(), error: r.failure()?.errorText }));
    page.on('response', r => { if (r.status() >= 400) report.failedRequests.push({ url: r.url(), status: r.status() }); });
    const ask = async (cmd, data = {}) => { const start = packets.length; await page.evaluate(({ cmd, data }) => {
      if (cmd === 31206) { const n = Number(data.id); data.id = { lowInt: n % 4294967296, highInt: Math.floor(n / 4294967296) }; }
      if (cmd === 16002) data.ids = data.ids.map(x => { const n = Number(x.id); return { id: { lowInt: n % 4294967296, highInt: Math.floor(n / 4294967296) } }; });
      if (cmd === 16004) { const n = Number(data.id); data.id = { lowInt: n % 4294967296, highInt: Math.floor(n / 4294967296) }; }
      NetMgr.gInst().sendMsg(cmd, data);
    }, { cmd, data }); return waitPacket(packets, start, cmd); };
    const native = async (cmd, fn, value) => { const start = packets.length; await page.evaluate(fn, value); return waitPacket(packets, start, cmd); };
    async function login() {
      if (page.url() !== 'about:blank') await page.waitForLoadState('networkidle', { timeout: 25000 });
      await page.goto(origin + '/index.html'); await page.waitForFunction(() => globalThis.LoginCtrl?.gLoginCtrl?.m_sltPoy);
      await page.evaluate(account => LoginCtrl.gInst().startLogin(account), report.accounts[0].account);
      await page.waitForFunction(() => !!LoginCtrl.gInst().m_curSelectServerData); await page.evaluate(() => LoginCtrl.gInst().connectServer());
      await page.waitForFunction(() => !!RoleCtrl.gInst().getRoleInfo() && HangupCtrl.gInst().m_curStageId > 0);
    }
    async function battle(name, cmd, data, type) {
      await page.evaluate(() => ViewMgr.gInst().closeExceptPointView({ [ViewConst.mainUpUi]: true }));
      await ask(10010);
      await page.evaluate(() => GldBsCtrl.gInst().openGldBsUi());
      await page.waitForFunction(() => !!ViewMgr.gInst().getViewByName(ViewConst.gldBsUi)?.jgBtn);
      await ask(31201);
      const phase = cmd === 31204 ? 1 : 2;
      await page.waitForFunction(phase => {
        const v = ViewMgr.gInst().getViewByName(ViewConst.gldBsUi);
        return v?.status === phase && !(phase === 1 ? v.isJgCd || v.isNoJgNum : v.isQdCd || v.isNoQdNum);
      }, phase);
      if (cmd === 31204) {
        await page.screenshot({ path: path.join(output, name + '-button.png') });
        await page.evaluate(() => ViewMgr.gInst().getViewByName(ViewConst.gldBsUi).jgBtn.dispatchEventWith(egret.TouchEvent.TOUCH_TAP, true));
      } else {
        await page.evaluate(() => ViewMgr.gInst().getViewByName(ViewConst.gldBsUi).qdBtn.dispatchEventWith(egret.TouchEvent.TOUCH_TAP, true));
        await page.waitForFunction(id => {
          const v = ViewMgr.gInst().getViewByName(ViewConst.gldBsScUi), list = v?.itemList;
          if (!list || list.numChildren < 2) return false;
          const index = v.lsCltn.source.findIndex(r => r.id.isEqualNum(id)); if (index < 0) return false;
          const stride = list.getChildAt(1).y - list.getChildAt(0).y;
          v.itemScroll.stopAnimation(); v.validateNow(); list.validateNow(); v.itemScroll.viewport.scrollV = index * stride;
          const r = Array.from({ length: list.numChildren }, (_, i) => list.getChildAt(i)).find(r => r.data?.id.isEqualNum(id));
          if (!r?.qdBtn?.visible) return false;
          const pt = r.qdBtn.localToGlobal(0, 0), top = v.itemScroll.localToGlobal(0, 0), end = v.itemScroll.localToGlobal(0, v.itemScroll.height);
          return pt.y >= top.y && pt.y + 30 <= end.y;
        }, String(data.id));
        await page.screenshot({ path: path.join(output, name + '-target.png') });
        await page.evaluate(id => {
          const v = ViewMgr.gInst().getViewByName(ViewConst.gldBsScUi), list = v.itemList;
          const r = Array.from({ length: list.numChildren }, (_, i) => list.getChildAt(i)).find(r => r.data?.id.isEqualNum(id));
          r.qdBtn.dispatchEventWith(egret.TouchEvent.TOUCH_TAP, true);
        }, String(data.id));
      }
      await page.waitForFunction(() => ViewMgr.gInst().getViewByName(ViewConst.embattleUi)?.m_initOver);
      const expectedSign = cmd === 31204 ? 5 : 6;
      assert.equal(await page.evaluate(() => ViewMgr.gInst().getViewByName(ViewConst.embattleUi).embattleSign), expectedSign);
      await page.screenshot({ path: path.join(output, name + '-formation.png') });
      await page.evaluate(() => {
        const mgr = EntityMgr.gInst(); globalThis.__bossFinished = null; GlobalCtrl.gInst().curSpeedIndex = GlobalCtrl.gInst().maxSpeedIndex;
        if (mgr.__bossFinishInstalled) return; mgr.__bossFinishInstalled = true; const original = mgr.finishRoundFight;
        mgr.finishRoundFight = function(...args) {
          if (this.getIsFighting()) {
            const record = FightCtrl.gInst().m_roundFightData;
            __bossFinished = { round: this.m_curRoundIndex, type: FightCtrl.gInst().m_fightType, actors: record.role_list.flatMap((r, i) => r.hero_list.map(h => {
              const actor = this.getHeroById(h.id, i + 1); const hp = actor?.getFightAttri('curHp');
              return { group: i + 1, id: h.id, hp: Number(hp?.dataNum ?? hp ?? 0), dead: !actor || actor.getIsDead() };
            })) };
          } return original.apply(this, args);
        };
      });
      const start = packets.length;
      await page.evaluate(() => ViewMgr.gInst().getViewByName(ViewConst.embattleUi).cp10.dispatchEventWith(egret.TouchEvent.TOUCH_TAP, true));
      const result = await waitPacket(packets, start, cmd); assert.equal(result.res, 1, result.msg);
      const record = await waitPacket(packets, start, 14002); assert.equal(record.type, type);
      assert.deepEqual(record.role_list[0].hero_list.map(h => h.pos), [cmd === 31204 ? 2 : 3]);
      assert.deepEqual(record.role_list[0].hero_list.map(h => h.id), [name === 'snatch-loss' ? report.accounts[0].weak : report.accounts[0].strong]);
      console.log(stringify({ phase: name, result, rounds: record.round_list.length }));
      await fs.writeFile(path.join(output, name + '-record.json'), stringify(record));
      try { await page.waitForFunction(() => globalThis.__bossFinished && !EntityMgr.gInst().getIsFighting(), null, { timeout: Math.max(180000, record.round_list.length * 45000) }); }
      catch (e) { report.playbackState = await page.evaluate(() => ({ type: FightCtrl.gInst().m_fightType, round: EntityMgr.gInst().m_curRoundIndex, fighting: EntityMgr.gInst().getIsFighting(), finished: globalThis.__bossFinished })); throw e; }
      const finished = await page.evaluate(() => __bossFinished); assert.equal(finished.type, type); assert.ok(finished.round >= record.round_list.length);
      for (const stat of record.hero_stat.filter(s => s.id)) { const actor = finished.actors.find(a => a.group === stat.group && a.id === stat.id); assert.equal(actor?.dead ?? true, !!stat.is_die, `Death mismatch ${stat.group}:${stat.id}`); }
      await page.screenshot({ path: path.join(output, name + '-finished.png') });
      report.battles.push({ name, result, rounds: record.round_list.length, finished }); return { result, record, finished };
    }
    await login();
    report.before = await ask(31201); assert.equal(report.before.boss_times, 0); assert.equal(report.before.snatch_times, 0);
    const boss = await battle('challenge', 31204, {}, 9); assert.equal(boss.record.max_round, 5); assert.equal(boss.record.round_list.length, 5);
    const actor = boss.finished.actors.find(a => a.group === 2); const initial = boss.record.role_list[1].hero_list[0];
    assert.equal(Number(initial.hp) - actor.hp, Number(boss.result.damage));
    assert.equal(Number(boss.result.get_boss_score), Math.floor(Number(boss.result.damage) / 100));
    assert.equal((await ask(31201)).boss_times, 1); assert.equal((await ask(31204)).res, 0);
    assert.equal((await second.ask(14010, { type: 14, sign: 5, list: [{ pos: 2, id: report.accounts[1].strong }] })).res, 1);
    const initialEnemy = await second.ask(31204); assert.equal(initialEnemy.res, 1); assert.ok(Number(initialEnemy.get_boss_score) >= 4);
    await second.ask(10110, { cmd: `设服务器时间 ${testDate} 15:00:00` });
    assert.equal((await ask(31204)).res, 0);
    report.snatchList = await ask(31205); const candidate = report.snatchList.snatch_list.find(r => Number(r.id) === Number(second.rid)); assert.ok(candidate); assert.ok(candidate.hero_list.length);
    const total = Number(candidate.boss_score) + Number(candidate.snatch_score); assert.ok(total >= 4);
    const win = await battle('snatch-win', 31206, { id: String(second.rid) }, 10); assert.equal(win.record.result, 1); assert.equal(Number(win.result.get_snatch_score), Math.floor(total * .25));
    const afterTarget = (await second.ask(31203)); assert.equal(Number(afterTarget.self_boss_score) + Number(afterTarget.self_snatch_score), total - Number(win.result.get_snatch_score));
    await ask(14010, { type: 15, sign: 6, list: [{ pos: 3, id: report.accounts[0].weak }] });
    await second.ask(14010, { type: 15, sign: 6, list: [{ pos: 3, id: report.accounts[1].strong }] });
    await second.ask(10110, { cmd: `设服务器时间 ${testDate} 15:03:00` });
    const loss = await battle('snatch-loss', 31206, { id: String(second.rid) }, 10); assert.equal(loss.record.result, 0); assert.equal(Number(loss.result.get_snatch_score), 0);
    assert.equal((await ask(31201)).snatch_times, 2);
    report.checks.push('Native main challenge/target-list/formation-save buttons use exact sign5/6 and distinct positions; five-round HP/score, cooldown, phase rejection and real win/loss with twenty-five-percent transfer');
    await login(); const reloaded = await ask(31201); assert.equal(reloaded.boss_times, 1); assert.equal(reloaded.snatch_times, 2);
    await second.ask(10110, { cmd: `设服务器时间 ${testDate} 20:01:00` }); await ask(31201);
    const mails = (await ask(16000)).mails.filter(m => m.subject.includes('军团BOSS') && m.subject.includes(testDate)); assert.equal(mails.length, 2); report.mails = mails;
    await ask(31201); assert.equal((await ask(16000)).mails.filter(m => m.subject.includes('军团BOSS') && m.subject.includes(testDate)).length, 2);
    const expected = {};
    for (const m of mails) { assert.deepEqual(m.assets, []); for (const it of m.items) expected[it.base_id] = (expected[it.base_id] || 0) + it.quantity; }
    const rewardIds = Object.keys(expected).map(Number), beforeClaims = balances(rewardIds);
    for (const m of mails) {
      await page.evaluate(() => ViewMgr.gInst().closeExceptPointView({ [ViewConst.mainUpUi]: true }));
      await page.evaluate(() => EmailCtrl.gInst().openElUi());
      await page.waitForFunction(() => ViewMgr.gInst().getViewByName(ViewConst.emailUi)?.cp9?.numChildren > 0); await page.waitForTimeout(500);
      const beforeRead = balances(rewardIds);
      assert.equal((await native(16002, subject => {
        const list = ViewMgr.gInst().getViewByName(ViewConst.emailUi).cp9;
        const row = Array.from({ length: list.numChildren }, (_, i) => list.getChildAt(i)).find(r => r.data?.sub === subject);
        if (!row) throw Error('Native rank mail missing ' + subject); row.cp0.dispatchEventWith(egret.TouchEvent.TOUCH_TAP, true);
      }, m.subject)).code, 1);
      assert.deepEqual(balances(rewardIds), beforeRead);
      await page.waitForFunction(() => ViewMgr.gInst().getViewByName(ViewConst.emailInfoUi)?.cp18?.visible);
      await page.waitForTimeout(500); await page.screenshot({ path: path.join(output, 'mail-' + String(m.id) + '-unclaimed.png') });
      assert.equal((await native(16004, () => ViewMgr.gInst().getViewByName(ViewConst.emailInfoUi).cp18.dispatchEventWith(egret.TouchEvent.TOUCH_TAP, true))).code, 1);
      const after = balances(rewardIds); assert.equal((await ask(16004, { id: m.id })).code, 1); assert.deepEqual(balances(rewardIds), after);
      await page.waitForTimeout(1200);
    }
    const afterClaims = balances(rewardIds);
    for (const id of rewardIds) assert.equal(afterClaims[id] - beforeClaims[id], expected[id]);
    await login(); const claimed = (await ask(16000)).mails.filter(m => m.subject.includes('军团BOSS') && m.subject.includes(testDate)); assert.equal(claimed.length, 2); assert.ok(claimed.every(m => m.attach_status === 1));
    assert.deepEqual(balances(rewardIds), afterClaims); report.mailRewards = expected;
    report.checks.push('Native rank mail read and claim buttons: reading grants nothing; exact configured attachments, duplicate protection, two daily mails and claimed status survive cold login');
    assert.deepEqual(report.errors, []); assert.deepEqual(report.failedRequests, []); report.passed = true;
  } catch (error) { report.failure = error.stack || String(error); throw error; }
  finally {
    try {
      const c = second || (cleanup = await connect(report.accounts[0].account));
      await c.ask(10110, { cmd: '恢复服务器时间' });
      const clock = await c.ask(10010); report.clockRestored = Math.abs(Number(clock.now) - Date.now() / 1000) < 3;
      assert.equal(report.clockRestored, true);
    } catch (e) { report.cleanupError = String(e); report.passed = false; process.exitCode = 1; }
    second?.client.close(); cleanup?.client.close(); if (browser) await browser.close();
    await fs.writeFile(path.join(output, 'report.json'), stringify(report)); console.log(stringify({ output, ...report }));
  }
}
main().catch(e => { console.error(e); process.exitCode = 1; });
