'use strict';
const fs = require('node:fs/promises'), path = require('node:path'), assert = require('node:assert/strict');
const { chromium, settings } = require('./browserRuntime.cjs');

async function main() {
  const rt = settings(), cold = process.argv.includes('--cold');
  assert.equal(rt.origin, 'http://127.0.0.1:19790'); assert.equal(process.env.WS_PORT, '19791');
  assert.ok(rt.dbFile.replaceAll('\\', '/').includes('/runtime-verification/tax-state-validation/'));
  const { Db } = await import('../src/db/db.ts'), { Repo } = await import('../src/db/repo.ts'), { Player } = await import('../src/game/player.ts');
  const { createHero } = await import('../src/game/modules/hero.ts');
  const { GameData } = await import('../src/data/configLoader.ts');
  const { decode, ByteReader } = await import('../src/net/codec.ts');
  const config = new GameData('data/config');
  const recv = JSON.parse(await fs.readFile(path.join(__dirname, '../data/protocol/recv.json')));
  const output = path.join(rt.outputRoot, 'tax-state-browser-' + Date.now()), fixtureFile = path.join(rt.outputRoot, 'fixture.json');
  await fs.mkdir(output, { recursive: true });
  const inDb = action => { const db = new Db(rt.dbFile); try { return action(new Repo(db)); } finally { db.close(); } };
  let roles;
  if (cold) roles = JSON.parse(await fs.readFile(fixtureFile, 'utf8'));
  else roles = inDb(repo => {
    assert.equal(repo.allRoles(1).length, 0);
    const now = Math.floor(Date.now() / 1000), day = Math.floor((now + 28800) / 86400) * 86400 - 28800;
    const at = [day, day + 9 * 3600, day + 19 * 3600].filter(t => t <= now).at(-1);
    return ['negative', 'null', 'timestamp', 'valid'].map(kind => {
      const account = `tax_state_${kind}_${Date.now()}`, a = repo.findOrCreateAccount({ account, zoneId: 1 });
      const p = new Player(repo, repo.createRole({ accountId: a.id, zoneId: 1, name: '征收' + kind, lev: 200, career: 1, sex: 1, realm: 1, gold: 0 }));
      p.set('hero', { heroes: [createHero(105010, 1, 100, 5)], next_id: 2, max_num: 100, buy_count: 0 });
      p.set('formation', { pos: { 1: 1 } });
      p.set('wallet', { res: { '-2': 0, '-3': 1000 } });
      if (kind !== 'valid') p.set('tax', { buckets: Object.fromEntries([1, 2, 3].map(type => [type,
        { at: kind === 'timestamp' ? 'bad' : at, used: kind === 'negative' ? -1 : kind === 'null' ? null : 0 }])) });
      assert.equal(p.flush(true), true);
      return { account, rid: p.rid, kind };
    });
  });
  const state = rid => inDb(repo => ({ tax: repo.loadModule(rid, 'tax', null), wallet: repo.loadModule(rid, 'wallet', null), bag: repo.loadModule(rid, 'bag', null) }));
  const report = { cold, checks: [], errors: [], resources: [] };
  const browser = await chromium.launch({ headless: true }); let page;
  try {
    for (const role of roles) {
      page = await browser.newPage({ viewport: { width: 900, height: 1000 } }); const packets = [];
      page.on('pageerror', e => report.errors.push(e.message));
      page.on('requestfailed', r => report.resources.push(new URL(r.url()).pathname));
      page.on('response', r => { if (r.status() >= 400) report.resources.push(new URL(r.url()).pathname); });
      page.on('websocket', ws => {
        assert.equal(new URL(ws.url()).port, '19791');
        ws.on('framereceived', frame => { if (typeof frame.payload === 'string') return; const b = Buffer.from(frame.payload), cmd = b.readUInt16LE(4);
          if ([12011, 17021, 30701, 30702].includes(cmd)) packets.push({ cmd, data: decode(recv[cmd], new ByteReader(b.subarray(6))) });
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
      await page.evaluate(() => { ViewMgr.gInst().closeExceptPointView({ [ViewConst.mainUpUi]: true }); TaxLyCtrl.gInst().openTaxLyUi(); });
      await page.waitForFunction(() => ViewMgr.gInst().viewIsVisible(ViewConst.taxesLevyUi) && TaxLyCtrl.gInst().tDat?.taxList?.length === 3);
      let info = await ask(30701); const before = state(role.rid);
      if (role.kind !== 'valid') {
        assert.deepEqual(info.tax_list.map(r => r.left_times), [0, 0, 0]);
        const start = packets.length;
        for (const type of [1, 2, 3, 1, 2, 3]) assert.equal((await ask(30702, { type })).res, 0);
        assert.deepEqual(state(role.rid), before);
        assert.equal(packets.slice(start).some(p => p.cmd === 12011 || p.cmd === 17021), false);
      } else if (!cold) {
        assert.deepEqual(info.tax_list.map(r => r.left_times), [1, 1, 1]);
        assert.equal((await ask(30702, { type: 1 })).res, 1);
        const award = config.records('tax_data', '2').find(r => r.type === 1 && r.level_lower === 200).award;
        const coin = Number(Object.values(award)[0].num);
        assert.equal(state(role.rid).wallet.res['-2'], coin);
        assert.equal(state(role.rid).wallet.res['-3'], 1000);
        assert.equal((await ask(30702, { type: 1 })).res, 0);
      } else {
        assert.deepEqual(state(role.rid), role.state);
        assert.equal((await ask(30702, { type: 1 })).res, 0);
        assert.deepEqual(state(role.rid), role.state);
      }
      info = await ask(30701);
      await page.waitForFunction(expected => expected.every((n, i) => TaxLyCtrl.gInst().tDat.taxList[i].times === n), info.tax_list.map(r => r.left_times));
      await page.evaluate(() => ViewMgr.gInst().closeExceptPointView({ [ViewConst.mainUpUi]: true, [ViewConst.taxesLevyUi]: true }));
      await page.waitForTimeout(1000); await page.screenshot({ path: path.join(output, role.kind + '-tax.png') });
      role.state = state(role.rid);
      report.checks.push(`${cold ? 'Cold' : 'Native'} ${role.kind}: original tax quotas, precise wallet persistence and rejected replays without success notifications`);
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
