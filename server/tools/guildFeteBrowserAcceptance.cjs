'use strict';
const fs = require('node:fs/promises'), path = require('node:path'), assert = require('node:assert/strict');
const { chromium, settings } = require('./browserRuntime.cjs');
async function main() {
  const rt = settings(), cold = process.argv.includes('--cold');
  assert.equal(rt.origin, 'http://127.0.0.1:19820'); assert.equal(process.env.WS_PORT, '19821');
  assert.ok(rt.dbFile.replaceAll('\\', '/').includes('/runtime-verification/guild-fete-durability/'));
  const { Db } = await import('../src/db/db.ts'), { Repo } = await import('../src/db/repo.ts'), { Player } = await import('../src/game/player.ts');
  const { createHero } = await import('../src/game/modules/hero.ts'), { GameData } = await import('../src/data/configLoader.ts');
  const { decode, ByteReader } = await import('../src/net/codec.ts');
  const config = new GameData('data/config'), recv = JSON.parse(await fs.readFile(path.join(__dirname, '../data/protocol/recv.json')));
  const output = path.join(rt.outputRoot, 'guild-fete-browser-' + Date.now()), fixtureFile = path.join(rt.outputRoot, 'fixture.json');
  await fs.mkdir(output, { recursive: true });
  const inDb = action => { const db = new Db(rt.dbFile); try { return action(new Repo(db)); } finally { db.close(); } };
  let roles;
  if (cold) roles = JSON.parse(await fs.readFile(fixtureFile, 'utf8'));
  else roles = inDb(repo => {
    assert.equal(repo.allRoles(1).length, 0);
    const now = Math.floor(Date.now() / 1000);
    return [1, 2, 3].map(type => {
      const account = `guild_fete_${type}_${Date.now()}`, a = repo.findOrCreateAccount({ account, zoneId: 1 }), guildId = 6600 + type;
      const p = new Player(repo, repo.createRole({ accountId: a.id, zoneId: 1, name: '祭祀验' + type, lev: 160, career: 1, sex: 1, realm: 1, gold: 0 }));
      p.updateRole({ guild_id: guildId, guild_name: '祭祀验证' + type, guild_job: 2 });
      p.set('hero', { heroes: [createHero(105010, 1, 100, 5)], next_id: 2, max_num: 100, buy_count: 0 });
      p.set('formation', { pos: { 1: 1 } }); p.set('wallet', { res: { '-2': 100000, '-3': 1000, '-49': 0 } });
      assert.equal(p.flush(true), true);
      repo.saveGuild({ id: guildId, name: '祭祀验证' + type, lev: 1, exp: 0, board: '', banner: '', flagId: 1, joinType: 0, joinLev: 0,
        leaderId: p.rid, createTime: now, members: { [p.rid]: { rid: p.rid, post: 2, value: 0, dailyValue: 0, enterTime: now, lastLogin: now } }, applies: [], skills: {}, logs: [] });
      return { account, rid: p.rid, guildId, type };
    });
  });
  const state = role => inDb(repo => {
    const g = repo.allGuilds().find(g => g.guild_id === role.guildId);
    return { personal: JSON.parse(repo.getGlobal('guild:fete:personal:1:'+role.rid)??'null'), fete: g.fete ? JSON.parse(g.fete) : null, active: g.active ? JSON.parse(g.active) : null, exp: g.exp,
      member: JSON.parse(g.members)[role.rid], contribution: repo.getRole(role.rid).contribution, wallet: repo.loadModule(role.rid, 'wallet', null) };
  });
  const report = { cold, checks: [], errors: [], resources: [] }, browser = await chromium.launch({ headless: true }); let page;
  try {
    for (const role of roles) {
      page = await browser.newPage({ viewport: { width: 900, height: 1000 } }); const packets = [];
      page.on('pageerror', e => report.errors.push(e.message));
      page.on('requestfailed', r => report.resources.push(new URL(r.url()).pathname));
      page.on('response', r => { if (r.status() >= 400) report.resources.push(new URL(r.url()).pathname); });
      page.on('websocket', ws => {
        assert.equal(new URL(ws.url()).port, '19821');
        ws.on('framereceived', frame => { if (typeof frame.payload === 'string') return; const b = Buffer.from(frame.payload), cmd = b.readUInt16LE(4);
          if ([12011, 17021, 18024, 18035, 18036].includes(cmd)) packets.push({ cmd, data: decode(recv[cmd], new ByteReader(b.subarray(6))) });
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
      await page.evaluate(() => { ViewMgr.gInst().closeExceptPointView({ [ViewConst.mainUpUi]: true }); GuildCtrl.gInst().openGuildFeteUi(); });
      await page.waitForFunction(() => ViewMgr.gInst().viewIsVisible(ViewConst.gdFeteUi) && ViewMgr.gInst().getViewByName(ViewConst.gdFeteUi)?.info?.levInfo?.length === 3);
      const cfg = config.record('guild_fete_data', '1', role.type), loss = Object.values(cfg.loss)[0];
      if (!cold) {
        const info = await ask(18035); assert.equal(info.fate_type, 0); assert.equal(info.fate_num, 0);
        const start = packets.length;
        await page.evaluate(type => ViewMgr.gInst().getViewByName(ViewConst.gdFeteUi).cp0.getChildByName('feteGroup' + (type - 1))
          .getChildByName('feteBtnGroup').dispatchEventWith(egret.TouchEvent.TOUCH_TAP, true), role.type);
        assert.equal((await wait(start, 18036)).res, 1);
        const after = state(role);
        assert.equal(after.personal.type, role.type); assert.equal(after.fete.num, cfg.guild_exp); assert.equal(after.exp, cfg.guild_exp);
        assert.equal(after.wallet.res[loss.label === 'coin' ? '-2' : '-3'], (loss.label === 'coin' ? 100000 : 1000) - loss.num);
        assert.equal(after.wallet.res['-49'], cfg.contribution); assert.equal(after.contribution, cfg.contribution); assert.equal(after.member.value, cfg.contribution);
        assert.equal(after.active.tasks[4 + role.type], 1);
      } else {
        const current = state(role);
        // Login can update presence metadata; contribution totals and gameplay state must match.
        for (const key of ['personal', 'fete', 'active', 'exp', 'wallet', 'contribution']) assert.deepEqual(current[key], role.state[key]);
        assert.equal(current.member.value, role.state.member.value); assert.equal(current.member.dailyValue, role.state.member.dailyValue);
      }
      await page.waitForFunction(({type, num}) => {
        const v = ViewMgr.gInst().getViewByName(ViewConst.gdFeteUi);
        return v?.info?.fate_type === type && v.info.fate_num === num && v.cp2.text.includes(String(num));
      }, {type: role.type, num: cfg.guild_exp});
      const before = state(role), start = packets.length;
      for (const type of [1, 2, 3]) assert.equal((await ask(18036, { type })).res, 0);
      assert.deepEqual(state(role), before); assert.equal(packets.slice(start).some(p => [17021, 12011, 18024].includes(p.cmd)), false);
      role.state = before;
      await page.waitForTimeout(900); await page.screenshot({ path: path.join(output, 'tier-' + role.type + '.png') });
      report.checks.push(`${cold ? 'Cold' : 'Native'} tier ${role.type}: exact paid contribution, guild experience and durable one-day replay rejection; chest protocol excluded`);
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
