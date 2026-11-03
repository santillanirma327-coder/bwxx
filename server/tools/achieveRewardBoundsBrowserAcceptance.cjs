// Original achievement rows, actual mouse claim buttons, full mixed rewards and same-DB restart.
'use strict';
const assert = require('node:assert/strict'), fs = require('node:fs/promises'), path = require('node:path');
const { chromium, settings } = require('./browserRuntime.cjs');
async function main() {
  const rt = settings(), cold = process.argv.includes('--cold'), MAX = 0xffffffff;
  assert.equal(rt.origin, 'http://127.0.0.1:20600'); assert.equal(process.env.WS_PORT, '20601');
  assert.ok(rt.dbFile.split(path.sep).includes('achieve-reward-bounds'));
  const { Db } = await import('../src/db/db.ts'), { Repo } = await import('../src/db/repo.ts');
  const { Player } = await import('../src/game/player.ts'), { createHero } = await import('../src/game/modules/hero.ts');
  const { addEquipItem } = await import('../src/game/services/item.ts');
  const { decode, ByteReader } = await import('../src/net/codec.ts');
  const recv = JSON.parse(await fs.readFile(path.join(__dirname, '../data/protocol/recv.json')));
  const send = JSON.parse(await fs.readFile(path.join(__dirname, '../data/protocol/send.json')));
  const output = path.join(rt.outputRoot, 'achieve-bounds-browser-' + Date.now()), fixtureFile = path.join(rt.outputRoot, 'fixture.json');
  await fs.mkdir(output, { recursive: true });
  const dbCall = fn => { const db = new Db(rt.dbFile); try { return fn(new Repo(db), db); } finally { db.close(); } };
  const saved = cold ? JSON.parse(await fs.readFile(fixtureFile, 'utf8')) : undefined;
  const role = saved?.role ?? dbCall(repo => {
    assert.equal(repo.allRoles(1).length, 0);
    const account = 'achieve_bounds_' + Date.now(), a = repo.findOrCreateAccount({ account, zoneId: 1 });
    const p = new Player(repo, repo.createRole({ accountId: a.id, zoneId: 1, name: '成就领奖验收', lev: 180, career: 0, sex: 1, realm: 1, gold: 0 }));
    p.set('hero', { heroes: [createHero(105010, 1, 1, 1)], next_id: 2, max_num: 100, buy_count: 0 }); p.set('formation', { pos: { 1: 1 } });
    const protectedItem = structuredClone(addEquipItem(p, 5008010, [], 10)); p.read('bag').metadata = { keep: 'achieve-bag' };
    p.set('wallet', { res: { '-2': MAX, '-3': MAX }, metadata: { keep: 'achieve-wallet' } });
    p.set('achieve', { snapshot_version: 3, entries: {}, metadata: { keep: 'achieve-claims' } });
    p.set('gameplayAchievementProgress', { generalDraws: 5, travelOrange: 0, travelRed: 0, sacrificedHeroes: 0, guildDungeonChallenges: 0, guildDungeonKills: 0 });
    assert.ok(p.flush(true)); return { account, rid: p.rid, protectedItem };
  });
  const state = () => dbCall(repo => Object.fromEntries(['achieve', 'wallet', 'bag', 'recharge', 'gameplayAchievementProgress'].map(k => [k, repo.loadModule(role.rid, k, undefined)])));
  const records = () => dbCall((_repo, db) => db.all('SELECT module,data,updated_at FROM role_module WHERE rid=? ORDER BY module', role.rid));
  const restore = (key, original) => dbCall((_repo, db) => db.run('UPDATE role_module SET data=?,updated_at=? WHERE rid=? AND module=?', original.data, original.updated_at, role.rid, key));
  const report = { cold, passed: false, checks: [], errors: [], nativeErrors: [], resources: [], packets: [], requests: [] };
  const browser = await chromium.launch({ headless: true }); let page, injected;
  async function until(fn, message, timeout = 120000) { const end = Date.now() + timeout; while (Date.now() < end) { if (await fn()) return; await new Promise(r => setTimeout(r, 100)); } throw Error(message); }
  async function wait(start, cmd) { let packet; await until(() => !!(packet = report.packets.slice(start).find(p => p.cmd === cmd)), 'Missing packet ' + cmd); return packet.data; }
  async function ask(cmd, args = {}) { const start = report.packets.length; await page.evaluate(({ cmd, args }) => NetMgr.gInst().sendMsg(cmd, args), { cmd, args }); return wait(start, cmd); }
  async function disconnect() { if (!page) return; report.nativeErrors.push(...await page.evaluate(() => globalThis.__achieveErrors ?? [])); await page.close(); page = undefined; await until(async () => !(await (await fetch(rt.origin + '/health')).json()).online, 'Owning socket cleanup'); }
  async function login() {
    await disconnect(); page = await browser.newPage({ viewport: { width: 900, height: 1000 } }); page.setDefaultTimeout(120000);
    page.on('pageerror', e => report.errors.push(e.stack || String(e))); page.on('requestfailed', r => report.resources.push(r.url())); page.on('response', r => { if (r.status() >= 400) report.resources.push(r.url()); });
    page.on('websocket', ws => { assert.equal(new URL(ws.url()).port, '20601'); for (const [event, schemas, target] of [['framereceived', recv, report.packets], ['framesent', send, report.requests]]) ws.on(event, f => { if (typeof f.payload === 'string') return; const b = Buffer.from(f.payload), cmd = b.readUInt16LE(4); if (schemas[cmd]) target.push({ cmd, data: decode(schemas[cmd], new ByteReader(b.subarray(6))) }); }); });
    await page.goto(rt.origin + '/index.html'); await page.waitForFunction(() => globalThis.LoginCtrl?.gLoginCtrl?.m_sltPoy);
    await page.evaluate(a => LoginCtrl.gInst().startLogin(a), role.account); await page.waitForFunction(() => !!LoginCtrl.gInst().m_curSelectServerData);
    await page.evaluate(() => LoginCtrl.gInst().connectServer()); await page.waitForFunction(() => !!RoleCtrl.gInst().getRoleInfo() && HangupCtrl.gInst().m_curStageId > 0);
    await page.evaluate(() => { globalThis.__achieveErrors = []; const n = NetMgr.gInst(), dispatch = n.dispatchEvent; n.dispatchEvent = function () { try { return dispatch.apply(this, arguments); } catch (e) { __achieveErrors.push(e.stack || String(e)); throw e; } }; });
    await page.waitForTimeout(3000); await ask(11102, { content: JSON.stringify({ music: true, sound: true, rfScale: 1 }) });
  }
  async function open() {
    await page.evaluate(() => { ViewMgr.gInst().closeExceptPointView({ [ViewConst.mainUpUi]: true }); AcvCtrl.gInst().openAcvAct(1); });
    await page.waitForFunction(() => ViewMgr.gInst().getViewByName(ViewConst.achieveActUi)?.m_pageGroup?.some(p => p instanceof AcvPage && p.itemCltn?.source?.length));
    await ask(12501); await page.waitForTimeout(900);
    // Achievement queries still refresh legitimate source snapshots in this batch.
    // Flush that pre-existing work before measuring a refused reward transaction.
    await ask(11102, { content: JSON.stringify({ music: true, sound: true, rfScale: 1 }) });
  }
  async function click(id) {
    await page.evaluate(id => {
      const p = ViewMgr.gInst().getViewByName(ViewConst.achieveActUi).m_pageGroup.find(p => p instanceof AcvPage);
      const i = p.itemCltn.source.findIndex(r => r.achieveId === id); if (i < 0) throw Error('Original achievement row missing ' + id);
      p.itemList.validateNow(); const stride = p.itemList.getChildAt(1).y - p.itemList.getChildAt(0).y;
      if (!(stride > 0)) throw Error('Original row layout missing'); p.scroller.stopAnimation(); p.scroller.viewport.scrollV = i * stride;
    }, id);
    await page.waitForTimeout(600);
    const point = await page.evaluate(id => {
      const p = ViewMgr.gInst().getViewByName(ViewConst.achieveActUi).m_pageGroup.find(p => p instanceof AcvPage);
      const r = Array.from({ length: p.itemList.numChildren }, (_, i) => p.itemList.getChildAt(i)).find(r => r.data?.achieveId === id);
      const button = r?.cp3; if (!button?.visible) throw Error('Original claim button hidden ' + id);
      const b = button.getTransformedBounds(button.stage), c = document.querySelector('canvas').getBoundingClientRect();
      return { x: c.left + (b.x + b.width / 2) * c.width / button.stage.stageWidth, y: c.top + (b.y + b.height / 2) * c.height / button.stage.stageHeight };
    }, id); await page.mouse.click(point.x, point.y);
  }
  async function shot(name) { await page.waitForTimeout(800); await page.screenshot({ path: path.join(output, name + '.png') }); }
  const noReward = start => assert.ok(!report.packets.slice(start).some(p => [17021, 17001, 12011].includes(p.cmd)));
  async function claim(id, success, popup) {
    await open(); const before = state(), start = report.packets.length, requests = report.requests.length;
    await click(id); assert.equal((await wait(start, 12503)).res, success);
    assert.deepEqual(report.requests.slice(requests).find(p => p.cmd === 12503)?.data, { id });
    if (!success) { assert.deepEqual(state(), before); noReward(start); return; }
    assert.deepEqual((await wait(start, 17021)).list, popup); await wait(start, 12501);
    await page.waitForFunction(expected => { const v = ViewMgr.gInst().getViewByName(ViewConst.backpackGetAwardTipsUi); return v?.visible && v.index === expected && v.itemList.every(i => i.visible); }, popup.length);
    await shot('achievement-' + id + '-complete-original-reward'); assert.equal(state().achieve.entries[id].status, 2);
  }
  try {
    await login(); await open();
    if (cold) {
      assert.deepEqual(state(), saved.state); for (const id of [101, 1701]) assert.equal((await ask(12503, { id })).res, 0);
      assert.deepEqual(state(), saved.state); await shot('actual-restart-exact-claimed-achievements');
      report.checks.push('True server stop and same-database restart retain both exact achievement markers, full original rewards, protected equipment, paid state and all metadata; duplicates refuse');
    } else {
      for (const key of ['wallet', 'bag']) for (const raw of ['{broken', 'null', '[]', key === 'wallet' ? '{"res":{"-3":-1}}' : '{"items":[],"next_id":0}']) {
        const original = records().find(r => r.module === key); injected = { key, original };
        dbCall((_repo, db) => db.run('UPDATE role_module SET data=? WHERE rid=? AND module=?', raw, role.rid, key));
        const before = records(), start = report.packets.length; assert.equal((await ask(12503, { id: 101 })).res, 0);
        assert.deepEqual(records(), before); noReward(start); restore(key, original); injected = undefined;
      }
      report.checks.push('Eight warm malformed wallet/bag SQL cases refuse original 12503 with exact SQL evidence and no reward packet');
      for (const id of [101, 1701]) await claim(id, 0); await shot('full-wallet-original-achievement-refusal');
      const denied = state(); await page.waitForTimeout(26000); assert.deepEqual(state(), denied);
      report.checks.push('Both original mouse claim buttons refuse full resource wallets; mixed item/coin award rolls back completely through 26 real background seconds');
      const paid = structuredClone(state().recharge), actions = structuredClone(state().gameplayAchievementProgress);
      await ask(10110, { cmd: '获得资源 -3 -500' }); await claim(101, 1, [{ base_id: 2, num: 500 }]); assert.equal(state().wallet.res['-3'], MAX);
      report.checks.push('Original level achievement retries its complete 500-gold award exactly to uint32 maximum');
      await ask(10110, { cmd: '获得资源 -2 -100000' }); await claim(1701, 1, [{ base_id: 1000120, num: 1 }, { base_id: 4, num: 100000 }]);
      assert.equal(state().wallet.res['-2'], MAX); assert.equal(state().bag.items.filter(i => i.base_id === 1000120).reduce((n, i) => n + i.num, 0), 1);
      assert.deepEqual(state().bag.items.find(i => i.id === role.protectedItem.id), role.protectedItem); assert.deepEqual(state().recharge, paid); assert.deepEqual(state().gameplayAchievementProgress, actions);
      report.checks.push('Original mixed achievement retries one complete physical item plus 100000 coins together, retaining equipment and actual source history without paid counters');
      const complete = state(); await login(); await open(); assert.deepEqual(state(), complete);
      for (const [key, keep] of [['wallet', 'achieve-wallet'], ['bag', 'achieve-bag'], ['achieve', 'achieve-claims']]) assert.deepEqual(state()[key].metadata, { keep });
      for (const id of [101, 1701]) assert.equal((await ask(12503, { id })).res, 0);
      await shot('normal-relogin-exact-claimed-achievements'); await disconnect(); await fs.writeFile(fixtureFile, JSON.stringify({ role, state: state() }));
      report.checks.push('Normal native reentry retains all balances, item IDs, claim markers and metadata and refuses both duplicate claims');
    }
    if (page) report.nativeErrors.push(...await page.evaluate(() => __achieveErrors));
    assert.deepEqual(report.errors, []); assert.deepEqual(report.nativeErrors, []); assert.deepEqual(report.resources, []); report.passed = true;
  } catch (error) { report.failure = error.stack || String(error); process.exitCode = 1; await page?.screenshot({ path: path.join(output, 'failure.png') }).catch(() => {}); }
  finally { if (injected) restore(injected.key, injected.original); await fs.writeFile(path.join(output, 'report.json'), JSON.stringify(report, (_k, v) => typeof v === 'bigint' ? String(v) : v, 2)); await browser.close(); }
  console.log(JSON.stringify({ output, passed: report.passed, checks: report.checks, failure: report.failure }));
}
main().catch(error => { console.error(error); process.exitCode = 1; });
