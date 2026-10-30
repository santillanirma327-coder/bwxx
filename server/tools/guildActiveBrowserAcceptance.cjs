'use strict';
const fs = require('node:fs/promises'), path = require('node:path'), assert = require('node:assert/strict');
const { chromium, settings } = require('./browserRuntime.cjs');
async function main() {
  const rt = settings(), cold = process.argv.includes('--cold');
  assert.equal(rt.origin, 'http://127.0.0.1:19800'); assert.equal(process.env.WS_PORT, '19801');
  assert.ok(rt.dbFile.replaceAll('\\', '/').includes('/runtime-verification/guild-active-reward/'));
  const { Db } = await import('../src/db/db.ts'), { Repo } = await import('../src/db/repo.ts'), { Player } = await import('../src/game/player.ts');
  const { createHero } = await import('../src/game/modules/hero.ts');
  const { GameData } = await import('../src/data/configLoader.ts');
  const { decode, ByteReader } = await import('../src/net/codec.ts');
  const config = new GameData('data/config'), rows = config.records('guild_active_data', '2').sort((a, b) => a.exp - b.exp);
  const recv = JSON.parse(await fs.readFile(path.join(__dirname, '../data/protocol/recv.json')));
  const output = path.join(rt.outputRoot, 'guild-active-browser-' + Date.now()), fixtureFile = path.join(rt.outputRoot, 'fixture.json');
  await fs.mkdir(output, { recursive: true });
  const inDb = action => { const db = new Db(rt.dbFile); try { return action(new Repo(db)); } finally { db.close(); } };
  let fixture;
  if (cold) fixture = JSON.parse(await fs.readFile(fixtureFile, 'utf8'));
  else fixture = inDb(repo => {
    assert.equal(repo.allRoles(1).length, 0);
    const now = Math.floor(Date.now() / 1000), d = new Date(), monday = new Date(d);
    monday.setDate(d.getDate() - (d.getDay() + 6) % 7);
    const day = t => t.getFullYear() * 10000 + (t.getMonth() + 1) * 100 + t.getDate();
    const groups = new Map();
    const roles = [2, 2, rows.length, 1].map((tier, i) => {
      const guildId = i < 2 ? 6201 : 6200 + i, top = rows[tier - 1];
      const active = { day: day(d), today: top.exp, week: top.exp, weekDay: day(monday), tasks: { '3': 1 } };
      const account = `guild_active_${i}_${Date.now()}`, a = repo.findOrCreateAccount({ account, zoneId: 1 });
      const p = new Player(repo, repo.createRole({ accountId: a.id, zoneId: 1, name: '活跃验' + i, lev: 160, career: 1, sex: 1, realm: 1, gold: 0 }));
      p.updateRole({ guild_id: guildId, guild_name: '活跃验证', guild_job: i === 1 ? 0 : 2 });
      p.set('hero', { heroes: [createHero(105010, 1, 100, 5)], next_id: 2, max_num: 100, buy_count: 0 });
      p.set('formation', { pos: { 1: 1 } }); p.set('wallet', { res: { '-2': 0, '-3': 1000, '-49': 0 } });
      assert.equal(p.flush(true), true);
      const group = groups.get(guildId) ?? { members: {}, leaderId: p.rid, active }; groups.set(guildId, group);
      group.members[p.rid] = { rid: p.rid, post: i === 1 ? 0 : 2, value: 0, dailyValue: 0, enterTime: now, lastLogin: now };
      return { account, rid: p.rid, guildId, tier, active };
    });
    for (const [id, group] of groups) repo.saveGuild({ id, name: '活跃验证', lev: 1, exp: 0, board: '', banner: '', flagId: 1, joinType: 0, joinLev: 0,
      leaderId: group.leaderId, createTime: now, members: group.members, applies: [], skills: {}, logs: [], active: group.active });
    return { roles };
  });
  const state = rid => inDb(repo => {
    const g = repo.allGuilds().find(g => g.guild_id === fixture.roles.find(r => r.rid === rid).guildId);
    return { active: JSON.parse(g.active), claimed: g.active_claimed ? JSON.parse(g.active_claimed) : {}, wallet: repo.loadModule(rid, 'wallet', null) };
  });
  const report = { cold, checks: [], errors: [], resources: [] };
  const browser = await chromium.launch({ headless: true }); let page;
  try {
    for (const role of fixture.roles) {
      const top = rows[role.tier - 1], lev = role.tier, rewarded = top.award !== '';
      page = await browser.newPage({ viewport: { width: 900, height: 1000 } }); const packets = [];
      page.on('pageerror', e => report.errors.push(e.message));
      page.on('requestfailed', r => report.resources.push(new URL(r.url()).pathname));
      page.on('response', r => { if (r.status() >= 400) report.resources.push(new URL(r.url()).pathname); });
      page.on('websocket', ws => {
        assert.equal(new URL(ws.url()).port, '19801');
        ws.on('framereceived', frame => { if (typeof frame.payload === 'string') return; const b = Buffer.from(frame.payload), cmd = b.readUInt16LE(4);
          if ([12011, 17021, 18025, 18026].includes(cmd)) packets.push({ cmd, data: decode(recv[cmd], new ByteReader(b.subarray(6))) });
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
      await page.evaluate(() => { ViewMgr.gInst().closeExceptPointView({ [ViewConst.mainUpUi]: true }); GuildCtrl.gInst().openGuildActiveUi(); });
      await page.waitForFunction(() => ViewMgr.gInst().viewIsVisible(ViewConst.gdHyUi));
      const info = await ask(18025);
      assert.equal(info.lev, lev); assert.equal(info.exp, cold && rewarded ? 0 : top.exp); assert.equal(info.week_exp, role.active.week);
      await page.waitForFunction(({lev, exp}) => {
        const v = ViewMgr.gInst().getViewByName(ViewConst.gdHyUi);
        return v?.cp10?.text.includes(String(lev)) && v?.cp3?.text.includes(String(exp)) && v?._listC?.length > 0;
      }, {lev: lev - 1, exp: top.exp});
      assert.deepEqual(state(role.rid).active, role.active);
      assert.equal(await page.evaluate(() => ViewMgr.gInst().getViewByName(ViewConst.gdHyUi).cp8.enabled), !cold && rewarded);
      if (!cold && rewarded) {
        await page.waitForTimeout(700); await page.screenshot({ path: path.join(output, role.rid + '-before-claim.png') });
        const start = packets.length;
        await page.evaluate(() => ViewMgr.gInst().getViewByName(ViewConst.gdHyUi).cp8.dispatchEventWith(egret.TouchEvent.TOUCH_TAP, true));
        assert.equal((await wait(start, 18026)).res, 1);
        const after = state(role.rid);
        assert.equal(after.claimed.roles[role.rid], lev);
        for (const award of Object.values(top.award)) {
          const attr = award.label === 'coin' ? '-2' : award.label === 'contribution' ? '-49' : undefined;
          assert.ok(attr, 'Fixture reward changed'); assert.equal(after.wallet.res[attr], award.num);
        }
      } else {
        const current = state(role.rid);
        assert.deepEqual(current.active, role.active);
        if (cold) {
          assert.deepEqual(current.wallet, role.wallet);
          assert.deepEqual(current.claimed.roles??{}, Object.fromEntries(fixture.roles.filter(r => r.guildId === role.guildId && r.tier > 1).map(r => [r.rid, r.tier])));
        }
      }
      const before = state(role.rid), start = packets.length;
      if (rewarded) {
        assert.equal((await ask(18026)).res, 0); assert.equal((await ask(18026)).res, 0);
        await page.waitForFunction(() => !ViewMgr.gInst().getViewByName(ViewConst.gdHyUi).cp8.enabled && !RedCtrl.gInst().getRedDotIsShow(GuildConst.GD_RED1));
      } else assert.equal(await page.evaluate(() => ViewMgr.gInst().getViewByName(ViewConst.gdHyUi).cp0.getChildByName('item1').visible), false);
      assert.deepEqual(state(role.rid), before);
      assert.equal(packets.slice(start).some(p => [17021, 12011].includes(p.cmd)), false);
      role.wallet = before.wallet;
      if (!cold && rewarded) await page.mouse.click(450, 600);
      await page.evaluate(() => ViewMgr.gInst().closeExceptPointView({ [ViewConst.mainUpUi]: true, [ViewConst.gdHyUi]: true }));
      await page.waitForTimeout(800); await page.screenshot({ path: path.join(output, role.rid + '-active.png') });
      report.checks.push(`${cold ? 'Cold' : 'Native button'} member ${role.rid}: matching tier ${lev - 1} progress/reward, personal claim gate, exact durable reward or empty-tier disabled state, no duplicate credit`);
      await page.close(); page = undefined;
    }
    assert.deepEqual(report.errors, []); assert.deepEqual(report.resources, []); report.passed = true;
    await fs.writeFile(fixtureFile, JSON.stringify(fixture));
  } catch (error) {
    report.passed = false; report.error = error.stack; process.exitCode = 1;
    if (page) await page.screenshot({ path: path.join(output, 'failure.png') }).catch(() => {});
  } finally { await fs.writeFile(path.join(output, 'report.json'), JSON.stringify(report, null, 2)); await browser.close(); }
  console.log(JSON.stringify({ output, passed: report.passed, checks: report.checks, error: report.error }));
}
main().catch(error => { console.error(error); process.exitCode = 1; });
