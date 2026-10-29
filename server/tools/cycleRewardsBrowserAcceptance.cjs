'use strict';
const fs = require('node:fs/promises'), path = require('node:path'), assert = require('node:assert/strict');
const { chromium, settings } = require('./browserRuntime.cjs');

async function main() {
  const rt = settings(), cold = process.argv.includes('--cold');
  assert.equal(rt.origin, 'http://127.0.0.1:19770'); assert.equal(process.env.WS_PORT, '19771');
  assert.ok(rt.dbFile.replaceAll('\\', '/').includes('/runtime-verification/cycles-and-rewards-audit/'));
  const { Db } = await import('../src/db/db.ts'), { Repo } = await import('../src/db/repo.ts'), { Player } = await import('../src/game/player.ts');
  const { createHero } = await import('../src/game/modules/hero.ts'), { getHangup } = await import('../src/game/modules/hangup.ts');
  const { getActivitySave } = await import('../src/game/modules/activity/common.ts');
  const { GameData } = await import('../src/data/configLoader.ts');
  const { getWallet } = await import('../src/game/services/wallet.ts'), { RES_ATTR } = await import('../src/game/services/attrs.ts');
  const { decode, ByteReader } = await import('../src/net/codec.ts');
  const config = new GameData(path.resolve(__dirname, '../data/config'));
  const stage = config.record('main_guard_data', 'stageData', 21);
  const recv = JSON.parse(await fs.readFile(path.join(__dirname, '../data/protocol/recv.json')));
  const output = path.join(rt.outputRoot, 'cycle-browser-' + Date.now()), fixtureFile = path.join(rt.outputRoot, 'fixture.json');
  await fs.mkdir(output, { recursive: true });
  const inDb = action => { const d = new Db(rt.dbFile); try { return action(new Repo(d)); } finally { d.close(); } };
  let roles;
  if (cold) roles = JSON.parse(await fs.readFile(fixtureFile, 'utf8'));
  else roles = inDb(repo => {
    assert.equal(repo.allRoles(1).length, 0);
    return [0, 13].map(vip => {
      const account = `cycle_${vip}_${Date.now()}`, a = repo.findOrCreateAccount({ account, zoneId: 1 });
      const p = new Player(repo, repo.createRole({ accountId: a.id, zoneId: 1, name: '挂机V' + vip, lev: 200, career: 1, sex: 1, realm: 1, gold: 0 }));
      p.updateRole({ vip_lev: vip });
      p.set('hero', { heroes: [createHero(105010, 1, 100, 5)], next_id: 2, max_num: 100, buy_count: 0 });
      p.set('formation', { pos: { 1: 1 } });
      const h = getHangup(p); h.cur_id = 21; h.last_time = Math.floor(Date.now() / 1000) - 100 * 3600; p.markDirty('hangup');
      const activity = getActivitySave(p); activity.up_level = [15]; p.markDirty('activity');
      getWallet(p); assert.equal(p.flush(true), true);
      return { account, rid: p.rid, vip, minutes: vip === 13 ? 2040 : 720, rate: vip === 13 ? 2 : 1 };
    });
  });
  const state = rid => inDb(repo => ({ hangup: repo.loadModule(rid, 'hangup', null), wallet: repo.loadModule(rid, 'wallet', null), activity: repo.loadModule(rid, 'activity', null) }));
  const report = { cold, checks: [], errors: [], resources: [] };
  const browser = await chromium.launch({ headless: true }); let page;
  try {
    for (const role of roles) {
      const packets = [];
      page = await browser.newPage({ viewport: { width: 900, height: 1000 } });
      page.on('pageerror', e => report.errors.push(e.message));
      page.on('requestfailed', r => report.resources.push(new URL(r.url()).pathname));
      page.on('response', r => { if (r.status() >= 400) report.resources.push(new URL(r.url()).pathname); });
      page.on('websocket', ws => {
        assert.equal(new URL(ws.url()).port, '19771');
        ws.on('framereceived', frame => { if (typeof frame.payload === 'string') return; const b = Buffer.from(frame.payload), cmd = b.readUInt16LE(4);
          if ([14101, 14103, 14106, 19002, 19011, 19012, 19329, 31501].includes(cmd)) packets.push({ cmd, data: decode(recv[cmd], new ByteReader(b.subarray(6))) });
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
      assert.equal((await ask(14101)).max_minute, role.minutes);
      if (!cold) {
        const before = state(role.rid);
        assert.equal((await ask(14103)).res, 1);
        const reward = await wait(0, 14106);
        assert.equal(reward.type, 1); assert.equal(reward.res, role.minutes * 60);
        for (const [id, pm] of [[1, stage.pm_role_exp], [4, stage.pm_coin], [13, stage.pm_hero_exp]])
          assert.equal(reward.list.find(r => r.base_id === id)?.num, Math.round(pm * role.minutes * role.rate));
        role.coin = Number(before.wallet.res[RES_ATTR.coin] ?? 0) + Math.round(stage.pm_coin * role.minutes * role.rate);
        role.claimTime = state(role.rid).hangup.last_time;
        assert.equal((await ask(14103)).res, 0);
      }
      const stored = state(role.rid);
      assert.equal(stored.wallet.res[RES_ATTR.coin], role.coin); assert.equal(stored.hangup.last_time, role.claimTime);
      assert.deepEqual(stored.activity.up_level, [15]);
      const list = await ask(19002), up = await ask(19011), consume = await ask(19329), weekend = await ask(31501);
      const term = list.activity_list.find(row => row.activity_id === 2);
      assert.equal(term.end_time, up.end_time); assert.equal(term.end_time, consume.end_time);
      assert.equal(term.end_time - term.start_time, 30 * 86400); assert.equal(weekend.end_time - weekend.start_time, 86400);
      assert.equal((await ask(19012, { lev: 15 })).res, 0);
      await page.waitForTimeout(1000);
      assert.equal((await ask(19011)).end_time, up.end_time);
      if (!cold) role.displayEnd = up.end_time; else assert.equal(up.end_time, role.displayEnd);
      await page.evaluate(() => { ViewMgr.gInst().closeExceptPointView({ [ViewConst.mainUpUi]: true }); MainCtrl.gInst().selectMainFunc(MainConst.funcGroup.fight); MainCtrl.gInst().confirmSelectMainFunc(MainConst.funcGroup.fight); });
      await page.waitForFunction(minutes => HangupCtrl.gInst().m_stageBaseInfo?.max_minute === minutes && !!ViewMgr.gInst().getViewByName(ViewConst.hangupUi)?.cp0?.visible, role.minutes);
      await page.waitForTimeout(1000);
      await page.screenshot({ path: path.join(output, `vip${role.vip}-hangup.png`) });
      report.checks.push(`${cold ? 'Cold' : 'Native'} VIP${role.vip}: ${role.minutes} minute cap, exact boosted assets, one committed timestamp, stable activity deadlines and permanent reward replay rejection`);
      await page.close(); page = undefined;
    }
    assert.deepEqual(report.errors, []); assert.deepEqual(report.resources, []); report.passed = true;
    await fs.writeFile(fixtureFile, JSON.stringify(roles));
  } catch (error) {
    report.passed = false; report.error = error.stack; process.exitCode = 1;
    if (page) await page.screenshot({ path: path.join(output, 'failure.png') }).catch(() => {});
  } finally { await fs.writeFile(path.join(output, 'report.json'), JSON.stringify(report, null, 2)); await browser.close(); }
  console.log(JSON.stringify({ output, passed: report.passed, checks: report.checks, error: report.error }));
}
main().catch(error => { console.error(error); process.exitCode = 1; });
