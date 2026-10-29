'use strict';
const fs = require('node:fs/promises'), path = require('node:path'), assert = require('node:assert/strict');
const {chromium, settings} = require('./browserRuntime.cjs');
async function main() {
  const rt = settings(), cold = process.argv.includes('--cold');
  assert.equal(rt.origin, 'http://127.0.0.1:19740'); assert.equal(process.env.WS_PORT, '19741');
  assert.equal(process.env.AUTH_MODE, 'ticket'); assert.equal(process.env.GM_ACCESS_MODE, 'admin');
  assert.ok(rt.dbFile.replaceAll('\\', '/').includes('/runtime-verification/access-policy/'));
  const {Db} = await import('../src/db/db.ts'), {Repo} = await import('../src/db/repo.ts'), {Player} = await import('../src/game/player.ts');
  const {createHero} = await import('../src/game/modules/hero.ts'), {decode, ByteReader} = await import('../src/net/codec.ts');
  const {issueLoginTicket} = await import('../src/game/services/accessPolicy.ts');
  const recv = JSON.parse(await fs.readFile(path.join(__dirname, '../data/protocol/recv.json')));
  const output = path.join(rt.outputRoot, 'access-browser-' + Date.now()), fixtureFile = path.join(rt.outputRoot, 'fixture.json');
  await fs.mkdir(output, {recursive: true});
  const dbCall = callback => {const db = new Db(rt.dbFile); try {return callback(new Repo(db), db);} finally {db.close();}};
  let fixture;
  if (cold) fixture = JSON.parse(await fs.readFile(fixtureFile, 'utf8'));
  else fixture = dbCall(repo => {
    assert.equal(repo.allRoles(1).length, 0);
    return ['access_user', 'access_admin'].map(account => {
      const a = repo.findOrCreateAccount({account, zoneId: 1});
      const player = new Player(repo, repo.createRole({accountId: a.id, zoneId: 1, name: account === 'access_admin' ? '授权管理' : '普通账号', lev: 8, career: 1, sex: 1, realm: 1, gold: 500}));
      player.set('hero', {heroes: [createHero(105010, 1, 10, 6)], next_id: 2, max_num: 100, buy_count: 0});
      player.set('formation', {pos: {1: 1}}); player.flush(true); return {account, rid: player.rid};
    });
  });
  await fs.writeFile(fixtureFile, JSON.stringify(fixture));
  const report = {cold, checks: [], errors: [], resources: []};
  const browser = await chromium.launch({headless: true});
  try {
    async function login(account, signed) {
      const page = await browser.newPage({viewport: {width: 900, height: 1000}}), packets = [];
      page.on('pageerror', error => report.errors.push(error.message));
      page.on('requestfailed', request => report.resources.push(new URL(request.url()).pathname));
      page.on('response', response => {if (response.status() >= 400) report.resources.push(new URL(response.url()).pathname);});
      page.on('websocket', ws => {
        assert.equal(new URL(ws.url()).port, '19741');
        ws.on('framereceived', frame => {
          if (typeof frame.payload === 'string') return;
          const bytes = Buffer.from(frame.payload), cmd = bytes.readUInt16LE(4);
          if ([10000, 10110, 12302].includes(cmd)) packets.push({cmd, value: decode(recv[cmd], new ByteReader(bytes.subarray(6)))});
        });
      });
      const url = new URL(rt.origin + '/index.html');
      if (signed) url.hash = new URLSearchParams({'bwxx-account': account, 'bwxx-ticket': issueLoginTicket(process.env.AUTH_SECRET, account, 1)}).toString();
      await page.goto(url.href);
      await page.waitForFunction(() => globalThis.LoginCtrl?.gLoginCtrl?.m_sltPoy);
      assert.equal(new URL(page.url()).hash, '', 'ticket fragment is removed after loading');
      await page.evaluate(account => LoginCtrl.gInst().startLogin(account), account);
      await page.waitForFunction(() => !!LoginCtrl.gInst().m_curSelectServerData);
      await page.evaluate(() => LoginCtrl.gInst().connectServer());
      const deadline = Date.now() + 15000;
      while (!packets.some(p => p.cmd === 10000) && Date.now() < deadline) await page.waitForTimeout(50);
      assert.equal(packets.find(p => p.cmd === 10000)?.value.code, signed ? 1 : 0);
      if (signed) await page.waitForFunction(() => !!RoleCtrl.gInst().getRoleInfo() && HangupCtrl.gInst().m_curStageId > 0);
      return {page, packets};
    }
    const invalid = await login('access_forged', false);
    dbCall((_repo, db) => assert.equal(db.get('SELECT COUNT(*) AS n FROM account WHERE account=?', 'access_forged').n, 0));
    await invalid.page.close(); report.checks.push('Native client without a signed ticket is rejected before account creation');
    for (const [index, role] of fixture.entries()) {
      dbCall(repo => assert.equal(repo.getRole(role.rid).lev, cold && index === 1 ? 9 : 8));
      const {page, packets} = await login(role.account, true);
      const target = index === 1 ? cold ? 10 : 9 : 99;
      await page.evaluate(lev => NetMgr.gInst().sendMsg(10110, {cmd: '设等级 ' + lev}), target);
      await page.waitForTimeout(600);
      const reply = packets.find(p => p.cmd === 10110)?.value.msg; assert.equal(typeof reply, 'string');
      if (!index) assert.match(reply, /未获GM权限/); else assert.doesNotMatch(reply, /未获GM权限/);
      dbCall(repo => assert.equal(repo.getRole(role.rid).lev, index ? target : 8));
      const before = dbCall(repo => ({gold: repo.getRole(role.rid).gold, recharge: repo.loadModule(role.rid, 'recharge', null)}));
      await page.evaluate(() => NetMgr.gInst().sendMsg(12302, {type: 0, reward_id: 2}));
      await page.waitForTimeout(600);
      assert.equal(packets.find(p => p.cmd === 12302)?.value.res, 0);
      dbCall(repo => assert.deepEqual({gold: repo.getRole(role.rid).gold, recharge: repo.loadModule(role.rid, 'recharge', null)}, before));
      await page.screenshot({path: path.join(output, index ? 'authorized-admin.png' : 'ordinary-player.png')});
      await page.close();
    }
    report.checks.push('Signed original-account login retains existing rids; ordinary GM is denied and verified administrator command is saved');
    report.checks.push('Client simulated purchases are denied for both users and administrators without changing gold or recharge state');
    if (cold) report.checks.push('Actual same-database restart preserves prior administrator progress and repeats protected native login');
    assert.deepEqual(report.errors, []); assert.deepEqual(report.resources, []); report.passed = true;
  } catch (error) {report.passed = false; report.error = error.stack; process.exitCode = 1;}
  finally {await fs.writeFile(path.join(output, 'report.json'), JSON.stringify(report, null, 2)); await browser.close();}
  console.log(JSON.stringify({output, passed: report.passed, checks: report.checks, error: report.error}));
}
main().catch(error => {console.error(error); process.exitCode = 1;});
