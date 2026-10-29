'use strict';
const fs = require('node:fs/promises'), path = require('node:path'), assert = require('node:assert/strict');
const {chromium, settings} = require('./browserRuntime.cjs');
async function main() {
  const rt = settings(), cold = process.argv.includes('--cold');
  assert.equal(rt.origin, 'http://127.0.0.1:19730'); assert.equal(process.env.WS_PORT, '19731');
  assert.ok(rt.dbFile.replaceAll('\\', '/').includes('/runtime-verification/idle-session/'));
  const {Db} = await import('../src/db/db.ts'), {Repo} = await import('../src/db/repo.ts'), {Player} = await import('../src/game/player.ts');
  const {createHero} = await import('../src/game/modules/hero.ts'), {decode, ByteReader} = await import('../src/net/codec.ts');
  const recv = JSON.parse(await fs.readFile(path.join(__dirname, '../data/protocol/recv.json')));
  const output = path.join(rt.outputRoot, 'idle-browser-' + Date.now()), fixtureFile = path.join(rt.outputRoot, 'fixture.json');
  await fs.mkdir(output, {recursive: true});
  const dbCall = callback => {const db = new Db(rt.dbFile); try {return callback(new Repo(db), db);} finally {db.close();}};
  let fixture;
  if (cold) fixture = JSON.parse(await fs.readFile(fixtureFile, 'utf8'));
  else fixture = dbCall(repo => {
    assert.equal(repo.allRoles(1).length, 0);
    const account = 'idle_' + Date.now(), a = repo.findOrCreateAccount({account, zoneId: 1});
    const player = new Player(repo, repo.createRole({accountId: a.id, zoneId: 1, name: '操作检测', lev: 8, career: 1, sex: 1, realm: 1, gold: 500}));
    player.set('hero', {heroes: [createHero(105010, 1, 10, 6)], next_id: 2, max_num: 100, buy_count: 0});
    player.set('formation', {pos: {1: 1}}); player.flush(true);
    return {account, rid: player.rid, lev: player.lev};
  });
  await fs.writeFile(fixtureFile, JSON.stringify(fixture));
  const report = {cold, checks: [], sent: [], packets: [], errors: [], resources: []};
  const browser = await chromium.launch({headless: true, args: ['--disable-background-timer-throttling', '--disable-renderer-backgrounding']});
  try {
    const page = await browser.newPage({viewport: {width: 900, height: 1000}});
    page.on('pageerror', error => report.errors.push(error.message));
    page.on('requestfailed', request => report.resources.push(request.url()));
    page.on('response', response => {if (response.status() >= 400) report.resources.push(response.url());});
    page.on('websocket', ws => {
      assert.equal(new URL(ws.url()).port, '19731');
      ws.on('framesent', frame => {if (typeof frame.payload !== 'string') report.sent.push({cmd: Buffer.from(frame.payload).readUInt16LE(4), at: Date.now()});});
      ws.on('framereceived', frame => {
        if (typeof frame.payload === 'string') return;
        const bytes = Buffer.from(frame.payload), cmd = bytes.readUInt16LE(4);
        if (cmd === 12021) report.packets.push({cmd, at: Date.now(), value: decode(recv[cmd], new ByteReader(bytes.subarray(6)))});
      });
    });
    await page.goto(rt.origin + '/index.html');
    await page.waitForFunction(() => globalThis.LoginCtrl?.gLoginCtrl?.m_sltPoy);
    await page.evaluate(account => LoginCtrl.gInst().startLogin(account), fixture.account);
    await page.waitForFunction(() => !!LoginCtrl.gInst().m_curSelectServerData);
    await page.evaluate(() => LoginCtrl.gInst().connectServer());
    await page.waitForFunction(() => !!RoleCtrl.gInst().getRoleInfo() && HangupCtrl.gInst().m_curStageId > 0);
    for (let i = 0; i < 4; i++) {await page.mouse.click(10, 10); await page.waitForTimeout(2000);}
    assert.equal((await (await fetch(rt.origin + '/health')).json()).online, 1);
    assert.ok(report.sent.some(packet => packet.cmd === 10016));
    assert.equal(report.packets.length, 0);
    report.checks.push('Trusted mouse input keeps a role online beyond the configured idle interval without game-state operations');
    const deadline = Date.now() + 11000;
    while (!report.packets.length && Date.now() < deadline) await page.waitForTimeout(200);
    assert.equal(report.packets.length, 1); assert.match(report.packets[0].value.code, /长时间未操作/);
    const lastInput = report.sent.filter(packet => packet.cmd === 10016).at(-1);
    assert.ok(report.packets[0].at - lastInput.at >= 5900);
    assert.ok(report.sent.some(packet => packet.cmd === 10010 && packet.at > lastInput.at));
    await page.waitForTimeout(700);
    assert.equal((await (await fetch(rt.origin + '/health')).json()).online, 0);
    await page.screenshot({path: path.join(output, 'idle-disconnect.png')});
    dbCall(repo => {
      const role = repo.getRole(fixture.rid); assert.equal(role.lev, fixture.lev); assert.ok(role.last_logout_at > 0);
      assert.equal(repo.loadModule(fixture.rid, 'hero', null).heroes[0].lev, 10);
    });
    report.checks.push('Heartbeat/polling alone cannot renew activity; original12021 disconnects once, saves progress and records real logout');
    if (cold) report.checks.push('Actual same-database restart retains the same role and progress and idle policy remains active');
    assert.deepEqual(report.errors, []); assert.deepEqual(report.resources, []); report.passed = true;
  } catch (error) {report.passed = false; report.error = error.stack; process.exitCode = 1;}
  finally {await fs.writeFile(path.join(output, 'report.json'), JSON.stringify(report, null, 2)); await browser.close();}
  console.log(JSON.stringify({output, passed: report.passed, checks: report.checks, error: report.error}));
}
main().catch(error => {console.error(error); process.exitCode = 1;});
