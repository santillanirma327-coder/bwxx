'use strict';
const fs = require('node:fs/promises'), path = require('node:path'), assert = require('node:assert/strict');
const { chromium, settings } = require('./browserRuntime.cjs');
async function main() {
  const rt = settings(), cold = process.argv.includes('--cold'), legacy = process.env.ARENA_LEGACY_AUDIT === '1';
  const http = legacy ? 19900 : 19830, wsPort = String(http + 1);
  assert.equal(rt.origin, 'http://127.0.0.1:' + http); assert.equal(process.env.WS_PORT, wsPort);
  assert.ok(rt.dbFile.replaceAll('\\', '/').includes('/runtime-verification/' + (legacy ? 'arena-legacy-season' : 'arena-season-settlement') + '/'));
  const { Db } = await import('../src/db/db.ts'), { Repo } = await import('../src/db/repo.ts'), { Player } = await import('../src/game/player.ts');
  const { createHero } = await import('../src/game/modules/hero.ts'), { arenaDay } = await import('../src/game/services/arenaPeriod.ts');
  const { arenaSeasonStorageKey, arenaSeasonWindow } = await import('../src/game/services/arenaSeason.ts');
  const { getByLabel } = await import('../src/game/services/wallet.ts'), { decode, ByteReader } = await import('../src/net/codec.ts');
  const recv = JSON.parse(await fs.readFile(path.join(__dirname, '../data/protocol/recv.json')));
  const output = path.join(rt.outputRoot, 'arena-season-browser-' + Date.now()), fixtureFile = path.join(rt.outputRoot, 'fixture.json');
  await fs.mkdir(output, { recursive: true });
  const inDb = action => { const db = new Db(rt.dbFile); try { return action(new Repo(db)); } finally { db.close(); } };
  let fixture;
  if (cold) fixture = JSON.parse(await fs.readFile(fixtureFile, 'utf8'));
  else fixture = inDb(repo => {
    assert.equal(repo.allRoles(1).length, 0);
    const now = Math.floor(Date.now() / 1000), window = arenaSeasonWindow(now);
    assert.ok(now < window.awardAt - 600, 'Choose a fixture before this season cutoff');
    const roles = ['主动参赛甲', '主动参赛乙', '未参赛高分'].map((name, i) => {
      const account = `arena_season_${Date.now()}_${i}`, a = repo.findOrCreateAccount({ account, zoneId: 1 });
      const p = new Player(repo, repo.createRole({ accountId: a.id, zoneId: 1, name, lev: 200, career: 1, sex: 1, realm: 1, gold: 0 }));
      p.set('hero', { heroes: [createHero(105010, 1, 100, 5)], next_id: 2, max_num: 100, buy_count: 0 });
      p.set('formation', { pos: { 1: 1 } }); p.set('wallet', { res: { '-3': 1000, '-46': 0 } });
      p.set('arena', { point: [2000, 1800, 10000][i], free_count: 3, buy_count: 0, seed: 1, logs: [], day: arenaDay(now),
        total_count: 500, weekKey: window.key, weekCount: 500, targetTaken: [] });
      assert.equal(p.flush(true), true); return { account, rid: p.rid, name };
    });
    let old;
    if (legacy) {
      const midnight = Math.floor((now + 28800) / 86400) * 86400 - 28800;
      const start = Math.floor(Math.floor(midnight / 86400) / 7) * 7 * 86400 + 57600;
      old = { start, raw: JSON.stringify({ start, end: start + 7 * 86400, settled: false }) };
      repo.setGlobal(arenaSeasonStorageKey(1), old.raw);
    }
    return { roles, window, old };
  });
  const { roles, window } = fixture, title = '擂台赛季排名奖励 ' + window.key;
  const season = () => inDb(repo => JSON.parse(repo.getGlobal(arenaSeasonStorageKey(1))));
  const state = role => inDb(repo => { const p = new Player(repo, repo.getRole(role.rid)); return {
    arena: p.read('arena'), gold: getByLabel(p, 'gold'), prestige: getByLabel(p, 'prestige'), mails: repo.listMails(role.rid).filter(m => m.title === title).map(m => ({ ...m })),
  }; });
  const report = { cold, checks: [], errors: [], resources: [] }, browser = await chromium.launch({ headless: true }); let page, ask, clockChanged = false;
  try {
    const login = async role => {
      if (page) await page.close();
      page = await browser.newPage({ viewport: { width: 900, height: 1000 } }); const packets = [];
      page.on('pageerror', e => report.errors.push(e.message));
      page.on('requestfailed', r => report.resources.push(new URL(r.url()).pathname));
      page.on('response', r => { if (r.status() >= 400) report.resources.push(new URL(r.url()).pathname); });
      page.on('websocket', ws => {
        assert.equal(new URL(ws.url()).port, wsPort);
        ws.on('framereceived', frame => { if (typeof frame.payload === 'string') return; const b = Buffer.from(frame.payload), cmd = b.readUInt16LE(4);
          if ([10110, 14002, 14201, 14202, 16000, 16002, 16004].includes(cmd)) packets.push({ cmd, data: decode(recv[cmd], new ByteReader(b.subarray(6))) });
        });
      });
      const wait = async (start, cmd) => {
        const deadline = Date.now() + 15000;
        while (Date.now() < deadline) { const p = packets.slice(start).find(p => p.cmd === cmd); if (p) return p.data; await page.waitForTimeout(50); }
        throw Error('Missing response ' + cmd);
      };
      const native = async (cmd, fn, data) => { const start = packets.length; await page.evaluate(fn, data); return wait(start, cmd); };
      ask = (cmd, data = {}) => native(cmd, ({ cmd, data }) => NetMgr.gInst().sendMsg(cmd, data), { cmd, data });
      await page.goto(rt.origin + '/index.html');
      await page.waitForFunction(() => globalThis.LoginCtrl?.gLoginCtrl?.m_sltPoy);
      await page.evaluate(a => LoginCtrl.gInst().startLogin(a), role.account);
      await page.waitForFunction(() => !!LoginCtrl.gInst().m_curSelectServerData);
      await page.evaluate(() => LoginCtrl.gInst().connectServer());
      await page.waitForFunction(() => !!RoleCtrl.gInst().getRoleInfo() && HangupCtrl.gInst().m_curStageId > 0);
      await page.waitForTimeout(500);
      return { native, wait, packets };
    };
    const clock = async time => { clockChanged = true; assert.match((await ask(10110, { cmd: '设服务器时间 ' + time })).msg, /已设/); };
    const openArena = async () => {
      await page.evaluate(() => { ViewMgr.gInst().closeExceptPointView({ [ViewConst.mainUpUi]: true }); ArenaCtrl.gInst().opAnUi(); });
      await page.waitForFunction(() => ArenaCtrl.gInst().m_enemyList?.length > 0 && ViewMgr.gInst().viewIsVisible(ViewConst.anUi));
      return ask(14201);
    };
    const waitSaved = async predicate => { const deadline = Date.now() + 20000; while (!predicate()) { assert.ok(Date.now() < deadline, 'Heartbeat settlement missing'); await page.waitForTimeout(500); } };
    const mail = async (role, c, claim) => {
      const before = state(role), saved = before.mails[0]; assert.ok(saved);
      await page.evaluate(() => { ViewMgr.gInst().closeExceptPointView({ [ViewConst.mainUpUi]: true }); EmailCtrl.gInst().openElUi(); });
      await page.waitForFunction(title => EmailCtrl.gInst().mailDat?.list?.some(m => m.sub === title) && ViewMgr.gInst().getViewByName(ViewConst.emailUi)?.cp9?.numChildren > 0, title);
      const openRow = title => {
        const list = ViewMgr.gInst().getViewByName(ViewConst.emailUi).cp9;
        for (let i = 0; i < list.numChildren; i++) { const row = list.getChildAt(i); if (row.data.sub === title) { row.cp0.dispatchEventWith(egret.TouchEvent.TOUCH_TAP, true); return; } }
        throw Error('Season reward row missing');
      };
      // The native client sends 16002 only for unread mail; already-read mail opens locally.
      if (saved.status === 0) assert.equal((await c.native(16002, openRow, title)).code, 1);
      else await page.evaluate(openRow, title);
      await page.waitForFunction(() => ViewMgr.gInst().viewIsVisible(ViewConst.emailInfoUi));
      await page.waitForTimeout(700);
      await page.screenshot({ path: path.join(output, role.rid + '-season-mail.png') });
      if (claim) {
        await page.waitForFunction(() => ViewMgr.gInst().getViewByName(ViewConst.emailInfoUi)?.cp18?.visible);
        assert.equal((await c.native(16004, () => ViewMgr.gInst().getViewByName(ViewConst.emailInfoUi).cp18.dispatchEventWith(egret.TouchEvent.TOUCH_TAP, true))).code, 1);
        const after = state(role), assets = JSON.parse(saved.items).assets;
        assert.equal(after.gold - before.gold, assets.find(a => a.type === -3).val);
        assert.equal(after.prestige - before.prestige, assets.find(a => a.type === -46).val);
        assert.equal(after.mails[0].status & 2, 2); assert.equal(after.mails.length, 1);
      }
      // Legacy single-claim reply is code=1 even on replay; prove no repeated currency credit.
      const expected = state(role);
      if (expected.mails[0].status & 2) {
        await page.evaluate(id => { const m = EmailCtrl.gInst().mailDat.list.find(m => Number(m.id.dataNum) === id); NetMgr.gInst().sendMsg(16004, { id: m.id }); }, saved.id);
        await page.waitForTimeout(300); const after = state(role);
        assert.equal(after.gold, expected.gold); assert.equal(after.prestige, expected.prestige); assert.equal(after.mails.length, 1);
      }
    };
    if (!cold) {
      for (const role of roles.slice(0, 2)) {
        const c = await login(role); await clock(window.awardAt - 600); await openArena();
        const start = c.packets.length;
        const response = await c.native(14202, () => { const foe = ArenaCtrl.gInst().m_enemyList[0]; ArenaCtrl.gInst().reqChnlgeEmy(foe.order, foe.id); });
        assert.equal(response.res, 1, response.msg); assert.equal((await c.wait(start, 14002)).type, 7);
        assert.equal(state(role).arena.seasonParticipation.key, window.key);
        await page.waitForFunction(() => !EntityMgr.gInst().getIsFighting(), null, { timeout: 90000 });
        report.checks.push('Real native-controller battle qualifies ' + role.name);
      }
      const c = await login(roles[0]); await clock(window.awardAt);
      await waitSaved(() => season().award === 'paid');
      const ranked = season().entries.slice().sort((a, b) => b.point - a.point || a.rid - b.rid);
      assert.deepEqual(ranked.map(e => e.rid).sort((a, b) => a - b), roles.slice(0, 2).map(r => r.rid));
      ranked.forEach((entry, i) => { const m = state(roles.find(r => r.rid === entry.rid)).mails[0]; assert.match(m.content, new RegExp('排名第' + (i + 1) + '名，截止积分' + entry.point)); assert.equal(JSON.parse(m.items).assets[0].val, [600, 400][i]); });
      assert.equal(state(roles[2]).mails.length, 0); await mail(roles[0], c, true);
      const points = roles.map(role => state(role).arena.point);
      await clock(window.decayAt); await waitSaved(() => season().decayed);
      roles.forEach((role, i) => assert.equal(state(role).arena.point, Math.max(1000, Math.floor(points[i] * .7))));
      await openArena(); await page.waitForTimeout(800); await page.screenshot({ path: path.join(output, 'decayed-arena.png') });
      fixture.season = season(); fixture.states = roles.map(state);
      report.checks.push('Sunday heartbeat pays only two actual initiators with exact seasonal rewards; native read and claim credits once; 23:59 decays all three roles once');
    } else {
      roles.forEach((role, i) => assert.deepEqual(state(role), fixture.states[i]));
      assert.deepEqual(season(), fixture.season);
      let c = await login(roles[0]); await clock(window.decayAt + 30); await openArena(); await mail(roles[0], c, false);
      c = await login(roles[1]); await mail(roles[1], c, true);
      await openArena(); const before = state(roles[1]); await page.waitForTimeout(11000);
      assert.deepEqual(season(), fixture.season); assert.equal(state(roles[2]).mails.length, 0);
      assert.equal(state(roles[1]).arena.point, before.arena.point); assert.equal(state(roles[1]).gold, before.gold);
      await page.screenshot({ path: path.join(output, 'cold-arena.png') });
      report.checks.push('Actual same-database server restart preserves qualification, frozen ranks, first claim and decay; second role claims saved mail via native button; heartbeat cannot pay or decay again');
    }
    if (legacy) {
      assert.equal(inDb(repo => repo.getGlobal(arenaSeasonStorageKey(1) + ':legacy:' + fixture.old.start)), fixture.old.raw);
      assert.equal(season().version, 1); assert.equal(season().award, 'paid');
      report.checks.push('Exact original shallow record survives atomically; migration retains both real current challengers and cannot duplicate paid mail or decay after restart');
    }
    assert.deepEqual(report.errors, []); assert.deepEqual(report.resources, []); report.passed = true;
    if (!cold) await fs.writeFile(fixtureFile, JSON.stringify(fixture));
  } catch (error) {
    report.passed = false; report.error = error.stack; process.exitCode = 1;
    if (page) await page.screenshot({ path: path.join(output, 'failure.png') }).catch(() => {});
  } finally {
    if (clockChanged && ask) try { await ask(10110, { cmd: '恢复服务器时间' }); report.clockRestored = true; }
    catch (error) { report.passed = false; report.clockFailure = String(error); process.exitCode = 1; }
    await fs.writeFile(path.join(output, 'report.json'), JSON.stringify(report, null, 2)); await browser.close();
  }
  console.log(JSON.stringify({ output, passed: report.passed, checks: report.checks, error: report.error }));
}
main().catch(error => { console.error(error); process.exitCode = 1; });
