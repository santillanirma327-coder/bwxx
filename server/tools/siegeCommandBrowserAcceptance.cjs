// Use only the disposable siege-command-native.db on isolated ports 19000/19001.
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright-core');

async function main() {
  const { WsClient } = await import('../src/net/wsClient.ts');
  const { encodeFrame, decode, ByteReader } = await import('../src/net/codec.ts');
  const { Db } = await import('../src/db/db.ts');
  const { Repo } = await import('../src/db/repo.ts');
  const { createHero } = await import('../src/game/modules/hero.ts');
  const send = JSON.parse(await fs.readFile(path.resolve(__dirname, '../data/protocol/send.json')));
  const recv = JSON.parse(await fs.readFile(path.resolve(__dirname, '../data/protocol/recv.json')));
  const origin = 'http://127.0.0.1:19000', stamp = Date.now();
  const dbFile = path.resolve(__dirname, '..', process.env.SIEGE_COMMAND_DB || 'data/runtime-verification/siege-command-native.db');
  assert.ok(dbFile.startsWith(path.resolve(__dirname, '../data/runtime-verification') + path.sep));
  const output = path.resolve(__dirname, `../data/runtime-verification/siege-command-browser-${stamp}`);
  await fs.mkdir(output, { recursive: true });
  const report = { origin, dbFile, checks: [], errors: [], failedRequests: [] }, roles = [], pages = [];
  const json = value => JSON.stringify(value, (_, x) => typeof x === 'bigint' ? String(x) : x, 2);
  function wire() {
    const packets = [];
    const watch = frame => {
      const cmd = frame.readUInt16LE(4);
      if (recv[cmd]) packets.push({ cmd, data: decode(recv[cmd], new ByteReader(frame.subarray(6))) });
    };
    const wait = async (start, cmd) => {
      for (let i = 0; i < 200; i++) {
        const found = packets.slice(start).find(p => p.cmd === cmd); if (found) return found.data;
        await new Promise(resolve => setTimeout(resolve, 50));
      }
      throw Error(`Missing packet ${cmd}`);
    };
    return { packets, watch, wait };
  }
  async function socket(role, create = false) {
    const w = wire(), client = new WsClient({ url: 'ws://127.0.0.1:19001' }); client.on('message', w.watch);
    const ask = async (cmd, args = {}) => {
      const start = w.packets.length; client.sendBinary(encodeFrame(cmd, send[cmd], args, { fillDefaults: true })); return w.wait(start, cmd);
    };
    await client.connect(); await ask(10012); await ask(10000, { account: role.account, pf: 'release', zoneid: 1 });
    if (create) { const result = await ask(10004, { realm: 0, career: 0, sex: 1, name: role.name, reg_pf: 'release', zone_id: 1 }); assert.equal(result.code, 1); role.rid = Number(result.id); }
    else await ask(10006, { rid: role.rid, time: Date.now(), ticket: '', currentpf: 'release' });
    return { client, ask };
  }
  const db = new Db(dbFile);
  try {
    const repo = new Repo(db); assert.equal(repo.allRoles().length, 0, 'The native command fixture requires a fresh dedicated database');
    for (let i = 0; i < 5; i++) {
      const role = { account: `siege_command_${stamp}_${i}`, name: `指挥${i}${String(stamp).slice(-4)}` };
      const s = await socket(role, true); s.client.close(); roles.push(role);
      assert.equal(repo.getRole(role.rid).account_id, repo.findAccount(role.account, 1).id);
      repo.updateRoleFields(role.rid, { lev: 160 });
      repo.saveModule(role.rid, 'hero', { heroes: [createHero(105010, 1, i === 4 ? 600 : 100, 10)], next_id: 2, max_num: 100, buy_count: 0 });
      repo.saveModule(role.rid, 'formation', { pos: { '6': 1 } });
    }
  } finally { db.close(); }
  const browser = await chromium.launch({ channel: 'msedge', headless: true, args: ['--disable-background-timer-throttling', '--disable-renderer-backgrounding'] });
  let changedClock = false;
  const readGlobal = () => { const db = new Db(dbFile); try { return JSON.parse(new Repo(db).getGlobal('siege')); } finally { db.close(); } };
  async function open(role) {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } }), w = wire(); pages.push({ page, wire: w, role });
    page.on('websocket', ws => ws.on('framereceived', f => { if (typeof f.payload !== 'string') w.watch(Buffer.from(f.payload)); }));
    page.on('pageerror', e => report.errors.push(e.stack || e.message));
    page.on('requestfailed', r => report.failedRequests.push({ url: r.url(), error: r.failure()?.errorText }));
    page.on('response', r => { if (r.status() >= 400) report.failedRequests.push({ url: r.url(), status: r.status() }); });
    const ask = async (cmd, data = {}) => {
      const start = w.packets.length;
      await page.evaluate(({ cmd, data }) => {
        if (data.min_fc !== undefined) { const n = Number(data.min_fc); data.min_fc = { lowInt: n % 4294967296, highInt: Math.floor(n / 4294967296) }; }
        NetMgr.gInst().sendMsg(cmd, data);
      }, { cmd, data }); return w.wait(start, cmd);
    };
    await page.goto(origin + '/index.html'); await page.waitForFunction(() => globalThis.LoginCtrl?.gLoginCtrl?.m_sltPoy);
    await page.evaluate(account => LoginCtrl.gInst().startLogin(account), role.account);
    await page.waitForFunction(() => !!LoginCtrl.gInst().m_curSelectServerData);
    await page.evaluate(() => LoginCtrl.gInst().connectServer());
    await page.waitForFunction(() => !!RoleCtrl.gInst().getRoleInfo() && HangupCtrl.gInst().m_curStageId > 0);
    return { page, ask, wire: w };
  }
  try {
    const commander = await open(roles[0]); changedClock = true;
    await commander.ask(10110, { cmd: '设服务器时间 2026-10-20 10:00:00' });
    const base = await commander.ask(31901, { type: 0 }); assert.equal(base.my_realm, 1); assert.equal(base.is_leader, 1);
    const enemy = await open(roles[1]); assert.equal((await enemy.ask(31901, { type: 0 })).my_realm, 2);
    for (const i of [2, 3]) { const s = await socket(roles[i]); try { assert.equal((await s.ask(31901, { type: 0 })).my_realm, i + 1); } finally { s.client.close(); } }
    const ally = await open(roles[4]); assert.equal((await ally.ask(31901, { type: 0 })).my_realm, 1);
    await ally.page.evaluate(() => {
      globalThis.__siegeTileAudit = { delivered: 0, stale: 0, mismatches: 0 };
      const original = SiegeUi.prototype.loadTexture;
      SiegeUi.prototype.loadTexture = function(tile, result) {
        const owner = this, expected = result[1];
        setTimeout(() => {
          const stale = !!tile && tile.preTextureName !== expected, before = tile?.texture;
          original.call(owner, tile, result);
          const audit = globalThis.__siegeTileAudit; audit.delivered++;
          if (stale) { audit.stale++; if (tile.texture !== before) audit.mismatches++; }
        }, 150);
      };
    });
    for (const p of [commander, enemy, ally]) {
      await p.page.waitForFunction(() => SiegeCtrl.gInst().opStatus === 1 && !!SiegeCtrl.gInst().infoDt);
      await p.page.evaluate(() => SiegeCtrl.gInst().opSiegeUi());
      await p.page.waitForFunction(() => ViewMgr.gInst().viewIsVisible(ViewConst.siegeUi));
    }
    await ally.page.evaluate(async () => {
      const map = ViewMgr.gInst().getViewByName(ViewConst.siegeUi);
      for (const [x, y] of [[1800, 1600], [350, 350], [1700, 300], [350, 1550]]) {
        map.changeCamera(x, y, true); await new Promise(resolve => requestAnimationFrame(resolve)); map.drawTimerTick();
      }
    });
    await ally.page.waitForFunction(() => {
      const map = ViewMgr.gInst().getViewByName(ViewConst.siegeUi);
      const tiles = Object.entries(map?.m_tileSpriteGroup ?? {});
      return tiles.length > 0 && tiles.every(([id, tile]) => tile.texture && !tile.preTextureName && tile.textureName === 'assets/map/Objects/gcz/' + map.getSrc(Number(id)));
    });
    report.tiles = await ally.page.evaluate(() => globalThis.__siegeTileAudit);
    assert.ok(report.tiles.stale > 0, 'The delayed native map must exercise recycled tiles'); assert.equal(report.tiles.mismatches, 0);
    await ally.page.screenshot({ path: path.join(output, 'settled-map.png') });
    report.checks.push('native camera movement with delayed tile callbacks preserves the current tile texture and rejects stale results');
    assert.equal((await commander.ask(31921, { annoucement: '本阵营集合洛阳' })).res, 1);
    assert.equal((await enemy.ask(31921, { annoucement: '另一阵营独立公告' })).res, 1);
    await ally.ask(31901, { type: 0 });
    await ally.page.waitForFunction(() => SiegeCtrl.gInst().infoDt?.ggTxt === '本阵营集合洛阳');
    assert.equal((await enemy.ask(31901, { type: 0 })).annoucement, '另一阵营独立公告');
    await ally.page.evaluate(() => SiegeCtrl.gInst().opNotice());
    await ally.page.waitForFunction(() => {
      const view = ViewMgr.gInst().getViewByName(ViewConst.sNoticeUi);
      return view?.txtF?.text === '本阵营集合洛阳' && view.cp0?.scaleX === 1 && view.cp0?.scaleY === 1;
    });
    await ally.page.evaluate(() => {
      const keep = {}; for (const key of [ViewConst.mainUpUi, ViewConst.siegeUi, ViewConst.sNoticeUi]) keep[key] = true;
      ViewMgr.gInst().closeExceptPointView(keep);
    });
    await ally.page.screenshot({ path: path.join(output, 'allied-announcement.png') });
    await ally.page.evaluate(() => SiegeCtrl.gInst().closeView(ViewConst.sNoticeUi));
    assert.equal((await commander.ask(31918, { min_lev: 200, min_fc: 100000 })).res, 1);
    const denied = await ally.ask(31901, { type: 0 }); assert.equal(denied.can_see, 0); assert.equal(denied.annoucement, '');
    const deployment = await ally.ask(31916, { city_id: 1 }); assert.equal(deployment.can_see, 0); assert.deepEqual(deployment.role_list, []);
    assert.equal((await ally.ask(31911, { list: [{ type: 41, city_id: 0, pos_list: [{ pos: 4, id: 1 }] }] })).res, 1);
    assert.equal((await ally.ask(31914, { city_id: 1, type: 41 })).res, 1);
    await ally.page.screenshot({ path: path.join(output, 'restricted-map.png') });
    await commander.page.evaluate(() => SiegeCtrl.gInst().selectCity(5));
    await commander.page.waitForFunction(() => SiegeCtrl.gInst().curCtInfo?.cityId === 5);
    assert.equal((await commander.ask(31919, { city_id: 5, flag: 1 })).res, 1);
    assert.equal((await enemy.ask(31917)).min_lev, 0);
    report.checks.push('native realm-specific announcements, commander permissions, hidden orders and deployment lists, and unrestricted valid dispatch');
    await commander.ask(10110, { cmd: '设服务器时间 2026-10-21 00:00:00' });
    const elected = await ally.ask(31901, { type: 0 }); assert.equal(elected.is_leader, 1); assert.equal(elected.annoucement, '');
    await commander.page.waitForFunction(name => SiegeCtrl.gInst().infoDt?.isLeader === 0 && SiegeCtrl.gInst().infoDt?.lName === name, roles[4].name);
    assert.equal((await commander.ask(31901, { type: 0 })).leader_name, roles[4].name);
    const g = readGlobal(); assert.equal(g.command_day, '2026-10-21'); assert.equal(g.leaders['1'], roles[4].rid);
    assert.deepEqual(g.cities['5'].flags, {}); assert.equal(g.commands['1'].min_lev, 200); assert.equal(g.commands['2'].announcement, '');
    assert.equal((await commander.ask(31921, { annoucement: '无权写入' })).res, 0);
    assert.equal((await ally.ask(31921, { annoucement: '新指挥已接任' })).res, 1);
    await ally.ask(31901, { type: 0 });
    await ally.page.evaluate(() => SiegeCtrl.gInst().opNotice());
    await ally.page.waitForFunction(() => {
      const view = ViewMgr.gInst().getViewByName(ViewConst.sNoticeUi);
      return view?.txtF?.text === '新指挥已接任' && !!view.isMaster && view.cp0?.scaleX === 1 && view.cp0?.scaleY === 1;
    });
    await ally.page.evaluate(() => {
      const keep = {}; for (const key of [ViewConst.mainUpUi, ViewConst.siegeUi, ViewConst.sNoticeUi]) keep[key] = true;
      ViewMgr.gInst().closeExceptPointView(keep);
    });
    await ally.page.screenshot({ path: path.join(output, 'new-commander.png') });
    report.checks.push('native midnight leader update, old commander permission loss, flags and announcements cleared, limits retained, and stronger ally appointed');
    assert.deepEqual(report.errors, []); assert.deepEqual(report.failedRequests, []); report.passed = true;
  } catch (error) {
    report.passed = false; report.error = error.stack || String(error);
    for (let i = 0; i < pages.length; i++) await pages[i].page.screenshot({ path: path.join(output, `failure-${i}.png`) }).catch(() => {});
    throw error;
  } finally {
    if (changedClock) {
      let s;
      try { s = await socket(roles[0]); await s.ask(10110, { cmd: '恢复服务器时间' }); report.clockRestored = true; }
      catch (error) { report.clockRestored = false; report.cleanupFailure = String(error); report.passed = false; process.exitCode = 1; }
      finally { s?.client.close(); }
    }
    await fs.writeFile(path.join(output, 'report.json'), json(report));
    await fs.writeFile(path.join(output, 'packets.json'), json(pages.map(x => ({ account: x.role.account, packets: x.wire.packets }))));
    await browser.close(); console.log(json({ output, ...report }));
  }
}
main().catch(error => { console.error(error.stack || error); process.exitCode = 1; });
