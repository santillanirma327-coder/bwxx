'use strict';
const fs = require('node:fs/promises'), path = require('node:path'), assert = require('node:assert/strict');
const { chromium, settings } = require('./browserRuntime.cjs');

async function main() {
  const rt = settings(), cold = process.argv.includes('--cold');
  assert.equal(rt.origin, 'http://127.0.0.1:19780'); assert.equal(process.env.WS_PORT, '19781');
  assert.ok(rt.dbFile.replaceAll('\\', '/').includes('/runtime-verification/arena-week-migration/'));
  const { Db } = await import('../src/db/db.ts'), { Repo } = await import('../src/db/repo.ts'), { Player } = await import('../src/game/player.ts');
  const { createHero } = await import('../src/game/modules/hero.ts');
  const { arenaDay, arenaPeriod } = await import('../src/game/services/arenaPeriod.ts');
  const { decode, ByteReader } = await import('../src/net/codec.ts');
  const recv = JSON.parse(await fs.readFile(path.join(__dirname, '../data/protocol/recv.json')));
  const output = path.join(rt.outputRoot, 'arena-week-browser-' + Date.now()), fixtureFile = path.join(rt.outputRoot, 'fixture.json');
  await fs.mkdir(output, { recursive: true });
  const inDb = action => { const db = new Db(rt.dbFile); try { return action(new Repo(db)); } finally { db.close(); } };
  let roles;
  if (cold) roles = JSON.parse(await fs.readFile(fixtureFile, 'utf8'));
  else roles = inDb(repo => {
    assert.equal(repo.allRoles(1).length, 0);
    const now = Math.floor(Date.now() / 1000);
    return ['legacy', 'rollover'].map(kind => {
      const account = `arena_week_${kind}_${Date.now()}`, a = repo.findOrCreateAccount({ account, zoneId: 1 });
      const p = new Player(repo, repo.createRole({ accountId: a.id, zoneId: 1, name: kind === 'legacy' ? '旧档周宝箱' : '换周宝箱', lev: 200, career: 1, sex: 1, realm: 1, gold: 0 }));
      p.set('hero', { heroes: [createHero(105010, 1, 100, 5)], next_id: 2, max_num: 100, buy_count: 0 });
      p.set('formation', { pos: { 1: 1 } });
      p.set('arena', { point: 1000, free_count: 3, buy_count: 0, seed: 1, logs: [], day: arenaDay(now),
        total_count: kind === 'legacy' ? 20 : 500, claimed_targets: [10],
        ...(kind === 'rollover' ? { weekKey: arenaPeriod(now - 7 * 86400).key, weekCount: 500, targetTaken: [10, 20] } : {}) });
      assert.equal(p.flush(true), true);
      return { account, rid: p.rid, kind };
    });
  });
  const state = rid => inDb(repo => ({ arena: repo.loadModule(rid, 'arena', null), bag: repo.loadModule(rid, 'bag', { items: [] }) }));
  const count = (s, id) => s.bag.items.filter(i => i.base_id === id).reduce((sum, i) => sum + i.num, 0);
  const report = { cold, checks: [], errors: [], resources: [] };
  const browser = await chromium.launch({ headless: true }); let page;
  try {
    for (const role of roles) {
      page = await browser.newPage({ viewport: { width: 900, height: 1000 } });
      const packets = [];
      page.on('pageerror', e => report.errors.push(e.message));
      page.on('requestfailed', r => report.resources.push(new URL(r.url()).pathname));
      page.on('response', r => { if (r.status() >= 400) report.resources.push(new URL(r.url()).pathname); });
      page.on('websocket', ws => {
        assert.equal(new URL(ws.url()).port, '19781');
        ws.on('framereceived', frame => { if (typeof frame.payload === 'string') return; const b = Buffer.from(frame.payload), cmd = b.readUInt16LE(4);
          if ([14002, 14201, 14202, 14205].includes(cmd)) packets.push({ cmd, data: decode(recv[cmd], new ByteReader(b.subarray(6))) });
        });
      });
      const wait = async (start, cmd) => {
        const deadline = Date.now() + 15000;
        while (Date.now() < deadline) { const p = packets.slice(start).find(p => p.cmd === cmd); if (p) return p.data; await page.waitForTimeout(50); }
        throw Error('Missing response ' + cmd);
      };
      const ask = async (cmd, data = {}) => { const start = packets.length; await page.evaluate(({ cmd, data }) => NetMgr.gInst().sendMsg(cmd, data), { cmd, data }); return wait(start, cmd); };
      await page.goto(rt.origin + '/index.html');
      await page.waitForFunction(() => globalThis.LoginCtrl?.gLoginCtrl?.m_sltPoy);
      await page.evaluate(a => LoginCtrl.gInst().startLogin(a), role.account);
      await page.waitForFunction(() => !!LoginCtrl.gInst().m_curSelectServerData);
      await page.evaluate(() => LoginCtrl.gInst().connectServer());
      await page.waitForFunction(() => !!RoleCtrl.gInst().getRoleInfo() && HangupCtrl.gInst().m_curStageId > 0);
      await page.evaluate(() => { ViewMgr.gInst().closeExceptPointView({ [ViewConst.mainUpUi]: true }); ArenaCtrl.gInst().opAnUi(); });
      await page.waitForFunction(() => ArenaCtrl.gInst().m_enemyList?.length > 0 && ViewMgr.gInst().viewIsVisible(ViewConst.anUi));
      let info = await ask(14201);
      const status = num => info.target_awards.find(a => a.num === num).status;
      assert.equal(info.end_time, arenaPeriod(Math.floor(Date.now() / 1000)).end);
      if (!cold) {
        const before = state(role.rid);
        assert.equal(info.total_count, role.kind === 'legacy' ? 20 : 0);
        assert.equal(status(10), role.kind === 'legacy' ? 1 : 0);
        assert.equal(status(20), role.kind === 'legacy' ? 2 : 0);
        assert.equal(status(35), 0);
        assert.equal((await ask(14205, { num: 10 })).res, 0);
        assert.equal(count(state(role.rid), 1000160), count(before, 1000160));
        if (role.kind === 'legacy') {
          assert.equal((await ask(14205, { num: 20 })).res, 1);
          assert.equal(count(state(role.rid), 1000080), count(before, 1000080) + 1);
          assert.equal((await ask(14205, { num: 20 })).res, 0);
          assert.equal(count(state(role.rid), 1000080), count(before, 1000080) + 1);
        } else assert.equal((await ask(14205, { num: 20 })).res, 0);
        const start = packets.length;
        await page.evaluate(() => {
          const foe = ArenaCtrl.gInst().m_enemyList[0];
          NetMgr.gInst().sendMsg(14202, { order: foe.order, id: foe.id });
        });
        const challenge = await wait(start, 14202);
        assert.equal(challenge.res, 1, challenge.msg);
        assert.equal((await wait(start, 14002)).type, 7);
        info = await ask(14201);
        assert.equal(info.total_count, role.kind === 'legacy' ? 21 : 1);
        assert.equal(info.free_count, 2);
        const saved = state(role.rid);
        assert.equal(saved.arena.total_count, role.kind === 'legacy' ? 21 : 501);
        assert.equal(saved.arena.weekCount, info.total_count);
        assert.deepEqual(saved.arena.targetTaken, role.kind === 'legacy' ? [10, 20] : []);
        role.state = saved;
      } else {
        assert.deepEqual(state(role.rid), role.state);
        assert.equal(info.total_count, role.state.arena.weekCount);
        assert.equal(status(10), role.kind === 'legacy' ? 1 : 0);
        assert.equal((await ask(14205, { num: 20 })).res, 0);
        assert.deepEqual(state(role.rid), role.state);
      }
      await page.waitForFunction(() => !EntityMgr.gInst().getIsFighting(), null, { timeout: 90000 });
      await page.evaluate(() => { ViewMgr.gInst().closeExceptPointView({ [ViewConst.mainUpUi]: true }); ArenaCtrl.gInst().opAnUi(); });
      await page.waitForFunction(() => ViewMgr.gInst().viewIsVisible(ViewConst.anUi));
      await page.waitForTimeout(1000);
      await page.screenshot({ path: path.join(output, role.kind + '-arena.png') });
      report.checks.push(`${cold ? 'Cold' : 'Native'} ${role.kind}: exact weekly count and Monday deadline, preserved legacy claims, reward replay rejected, weekly and lifetime challenge increments durable`);
      await page.close(); page = undefined;
    }
    assert.deepEqual(report.errors, []); assert.deepEqual(report.resources, []); report.passed = true;
    // The second real player may challenge the first; keep its resulting defense log and points.
    if (!cold) for (const role of roles) role.state = state(role.rid);
    await fs.writeFile(fixtureFile, JSON.stringify(roles));
  } catch (error) {
    report.passed = false; report.error = error.stack; process.exitCode = 1;
    if (page) await page.screenshot({ path: path.join(output, 'failure.png') }).catch(() => {});
  } finally { await fs.writeFile(path.join(output, 'report.json'), JSON.stringify(report, null, 2)); await browser.close(); }
  console.log(JSON.stringify({ output, passed: report.passed, checks: report.checks, error: report.error }));
}
main().catch(error => { console.error(error); process.exitCode = 1; });
