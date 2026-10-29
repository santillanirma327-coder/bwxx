'use strict';
const fs = require('node:fs/promises'), path = require('node:path'), assert = require('node:assert/strict');
const { chromium, settings } = require('./browserRuntime.cjs');
async function main() {
  const rt = settings(), cold = process.argv.includes('--cold');
  assert.equal(rt.origin, 'http://127.0.0.1:19810'); assert.equal(process.env.WS_PORT, '19811');
  assert.ok(rt.dbFile.replaceAll('\\', '/').includes('/runtime-verification/guild-skills-atomic/'));
  const { Db } = await import('../src/db/db.ts'), { Repo } = await import('../src/db/repo.ts'), { Player } = await import('../src/game/player.ts');
  const { createHero } = await import('../src/game/modules/hero.ts');
  const { GameData } = await import('../src/data/configLoader.ts');
  const { decode, ByteReader } = await import('../src/net/codec.ts');
  const config = new GameData('data/config'), rows = config.records('guild_skill_data', '2');
  const recv = JSON.parse(await fs.readFile(path.join(__dirname, '../data/protocol/recv.json')));
  const output = path.join(rt.outputRoot, 'guild-skills-browser-' + Date.now()), fixtureFile = path.join(rt.outputRoot, 'fixture.json');
  await fs.mkdir(output, { recursive: true });
  const inDb = action => { const db = new Db(rt.dbFile); try { return action(new Repo(db)); } finally { db.close(); } };
  let fixture;
  if (cold) fixture = JSON.parse(await fs.readFile(fixtureFile, 'utf8'));
  else fixture = inDb(repo => {
    assert.equal(repo.allRoles(1).length, 0);
    const account = 'guild_skills_' + Date.now(), a = repo.findOrCreateAccount({ account, zoneId: 1 }), now = Math.floor(Date.now() / 1000);
    const p = new Player(repo, repo.createRole({ accountId: a.id, zoneId: 1, name: '技能验证', lev: 160, career: 1, sex: 1, realm: 1, gold: 0 }));
    p.updateRole({ guild_id: 6401, guild_name: '技能验证', guild_job: 2 });
    p.set('hero', { heroes: [createHero(105010, 1, 100, 5)], next_id: 2, max_num: 100, buy_count: 0 });
    p.set('formation', { pos: { 1: 1 } }); p.set('wallet', { res: { '-2': 100000000, '-3': 1000, '-49': 1000000 } });
    assert.equal(p.flush(true), true);
    repo.saveGuild({ id: 6401, name: '技能验证', lev: 1, exp: 0, board: '', banner: '', flagId: 1, joinType: 0, joinLev: 0,
      leaderId: p.rid, createTime: now, members: { [p.rid]: { rid: p.rid, post: 2, value: 0, dailyValue: 0, enterTime: now, lastLogin: now } }, applies: [], skills: {}, logs: [] });
    return { account, rid: p.rid };
  });
  const state = () => inDb(repo => {
    const g = repo.allGuilds().find(g => g.guild_id === 6401);
    return { skills: JSON.parse(g.skills), reset: g.skill_reset, active: g.active ? JSON.parse(g.active) : null, wallet: repo.loadModule(fixture.rid, 'wallet', null) };
  });
  const report = { cold, checks: [], errors: [], resources: [] }, packets = [];
  const browser = await chromium.launch({ headless: true }); const page = await browser.newPage({ viewport: { width: 900, height: 1000 } });
  page.on('pageerror', e => report.errors.push(e.message));
  page.on('requestfailed', r => report.resources.push(new URL(r.url()).pathname));
  page.on('response', r => { if (r.status() >= 400) report.resources.push(new URL(r.url()).pathname); });
  page.on('websocket', ws => {
    assert.equal(new URL(ws.url()).port, '19811');
    ws.on('framereceived', frame => { if (typeof frame.payload === 'string') return; const b = Buffer.from(frame.payload), cmd = b.readUInt16LE(4);
      if ([12011, 17021, 18024, 18030, 18031, 18032].includes(cmd)) packets.push({ cmd, data: decode(recv[cmd], new ByteReader(b.subarray(6))) });
    });
  });
  const wait = async (start, cmd) => {
    const deadline = Date.now() + 15000;
    while (Date.now() < deadline) { const p = packets.slice(start).find(p => p.cmd === cmd); if (p) return p.data; await page.waitForTimeout(50); }
    throw Error('Missing response ' + cmd);
  };
  const ask = async (cmd, data = {}) => { const start = packets.length; await page.evaluate(({ cmd, data }) => NetMgr.gInst().sendMsg(cmd, data), { cmd, data }); return wait(start, cmd); };
  const open = async career => {
    await page.evaluate(() => ViewMgr.gInst().closeExceptPointView({ [ViewConst.mainUpUi]: true }));
    await page.waitForFunction(() => !ViewMgr.gInst().viewIsVisible(ViewConst.gdSkillUi) && !ViewMgr.gInst().viewIsVisible(ViewConst.gdSkReUi));
    await page.evaluate(() => GuildCtrl.gInst().openGuildSkillUi());
    await page.waitForFunction(() => ViewMgr.gInst().viewIsVisible(ViewConst.gdSkillUi) && ViewMgr.gInst().getViewByName(ViewConst.gdSkillUi)?._skillInfo?.list.length === 4);
    await ask(18030);
    const saved = state(), total = Object.entries(saved.skills).filter(([key]) => key.startsWith(career + ':')).reduce((sum, [, level]) => sum + level, 0);
    await page.waitForFunction(({career, total, remaining}) => {
      const info = ViewMgr.gInst().getViewByName(ViewConst.gdSkillUi)?._skillInfo;
      return info?.list.find(row => row.career === career)?.totalLev === total && info.reset_count === remaining;
    }, {career, total, remaining: 3 - saved.reset});
    await page.evaluate(c => ViewMgr.gInst().getViewByName(ViewConst.gdSkillUi).tabClick(c - 1), career);
  };
  const upgrade = async career => {
    await open(career); const start = packets.length;
    await page.evaluate(() => ViewMgr.gInst().getViewByName(ViewConst.gdSkillUi).cp3.dispatchEventWith(egret.TouchEvent.TOUCH_TAP, true));
    assert.equal((await wait(start, 18031)).res, 1); await wait(start, 18030);
  };
  const reset = async career => {
    await open(career);
    await page.evaluate(() => ViewMgr.gInst().getViewByName(ViewConst.gdSkillUi).cp9.dispatchEventWith(egret.TouchEvent.TOUCH_TAP, true));
    await page.waitForFunction(() => ViewMgr.gInst().viewIsVisible(ViewConst.gdSkReUi));
    const start = packets.length;
    await page.evaluate(() => ViewMgr.gInst().getViewByName(ViewConst.gdSkReUi).cp3.dispatchEventWith(egret.TouchEvent.TOUCH_TAP, true));
    assert.equal((await wait(start, 18032)).res, 1); await wait(start, 18030);
  };
  try {
    await page.goto(rt.origin + '/index.html');
    await page.waitForFunction(() => globalThis.LoginCtrl?.gLoginCtrl?.m_sltPoy);
    await page.evaluate(a => LoginCtrl.gInst().startLogin(a), fixture.account);
    await page.waitForFunction(() => !!LoginCtrl.gInst().m_curSelectServerData);
    await page.evaluate(() => LoginCtrl.gInst().connectServer());
    await page.waitForFunction(() => !!RoleCtrl.gInst().getRoleInfo() && HangupCtrl.gInst().m_curStageId > 0);
    if (!cold) {
      for (let i = 0; i < 7; i++) await upgrade(1);
      assert.deepEqual([1, 2, 3, 4, 5, 6].map(pos => state().skills['1:' + pos]), [2, 1, 1, 1, 1, 1]);
      await open(1); await page.waitForTimeout(800);
      await page.screenshot({ path: path.join(output, 'seven-upgrades.png') });
      await upgrade(2);
      const cost = rows.find(r => r.pos === 1 && r.lev === 1).loss;
      await reset(1); assert.equal(state().skills['2:1'], 1);
      for (const d of Object.values(cost)) assert.equal(state().wallet.res[d.label === 'coin' ? '-2' : '-49'], (d.label === 'coin' ? 100000000 : 1000000) - d.num);
      await reset(2);
      assert.equal(state().wallet.res['-2'], 100000000); assert.equal(state().wallet.res['-49'], 1000000);
      await upgrade(1); await reset(1); assert.equal(state().reset, 3);
      await upgrade(2); fixture.state = state();
      report.checks.push('Native seven-step order, independent page, exact cumulative refunds and three durable resets');
    } else {
      assert.deepEqual(state(), fixture.state); report.checks.push('Actual same-database cold startup retains skills, wallet, activity and exhausted reset quota');
    }
    const before = state(), start = packets.length;
    assert.equal((await ask(18032, { career: 2 })).res, 0); assert.equal((await ask(18032, { career: 2 })).res, 0);
    assert.deepEqual(state(), before); assert.equal(packets.slice(start).some(p => [17021, 12011, 18024].includes(p.cmd)), false);
    assert.equal((await ask(18030)).reset_count, 0);
    await open(2); await page.waitForFunction(() => ViewMgr.gInst().getViewByName(ViewConst.gdSkillUi)?._skillInfo?.reset_count === 0);
    await page.waitForTimeout(1000); await page.screenshot({ path: path.join(output, 'reset-cap.png') });
    report.checks.push('Reset cap rejects replay without changing resources, skills or notifications');
    assert.deepEqual(report.errors, []); assert.deepEqual(report.resources, []); report.passed = true;
    await fs.writeFile(fixtureFile, JSON.stringify(fixture));
  } catch (error) {
    report.passed = false; report.error = error.stack; process.exitCode = 1;
    await page.screenshot({ path: path.join(output, 'failure.png') }).catch(() => {});
  } finally { await fs.writeFile(path.join(output, 'report.json'), JSON.stringify(report, null, 2)); await browser.close(); }
  console.log(JSON.stringify({ output, passed: report.passed, checks: report.checks, error: report.error }));
}
main().catch(error => { console.error(error); process.exitCode = 1; });
