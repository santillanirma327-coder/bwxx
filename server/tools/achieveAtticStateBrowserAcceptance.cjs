// Original achievement durable evidence, actual takeover, offline retry and same-DB restart.
'use strict';
const assert = require('node:assert/strict'), fs = require('node:fs/promises'), path = require('node:path');
const { chromium, settings } = require('./browserRuntime.cjs');
async function main() {
  const rt = settings(), cold = process.argv.includes('--cold');
  const sourceKey = 'heroAttic', secondaryId = 5810;
  const secondaryReward = [{base_id:8001001,num:50}];
  const ports = [20810, 20811];
  assert.equal(rt.origin, 'http://127.0.0.1:' + ports[0]); assert.equal(process.env.WS_PORT, String(ports[1]));
  assert.ok(rt.dbFile.split(path.sep).includes('achieve-attic-state'));
  const { Db } = await import('../src/db/db.ts'), { Repo } = await import('../src/db/repo.ts');
  const { Player } = await import('../src/game/player.ts'), { createHero } = await import('../src/game/modules/hero.ts');
  const { GameData } = await import('../src/data/configLoader.ts'), { atticIds, atticValue } = await import('../src/game/services/heroAtticState.ts');
  const data = new GameData('data/config'), building=atticIds(data)[0];
  const { addEquipItem } = await import('../src/game/services/item.ts');
  const { decode, ByteReader } = await import('../src/net/codec.ts');
  const recv = JSON.parse(await fs.readFile(path.join(__dirname, '../data/protocol/recv.json')));
  const send = JSON.parse(await fs.readFile(path.join(__dirname, '../data/protocol/send.json')));
  const output = path.join(rt.outputRoot, 'achieve-attic-state-browser-' + Date.now()), fixtureFile = path.join(rt.outputRoot, 'fixture.json');
  await fs.mkdir(output, { recursive: true });
  const dbCall = fn => { const db = new Db(rt.dbFile); try { return fn(new Repo(db), db); } finally { db.close(); } };
  const saved = cold ? JSON.parse(await fs.readFile(fixtureFile, 'utf8')) : undefined;
  const role = saved?.role ?? dbCall(repo => {
    assert.equal(repo.allRoles(1).length, 0);
    const account = 'achieve_bounds_' + Date.now(), a = repo.findOrCreateAccount({ account, zoneId: 1 });
    const p = new Player(repo, repo.createRole({ accountId: a.id, zoneId: 1, name: '成就领奖验收', lev: 180, career: 0, sex: 1, realm: 1, gold: 0 }));
    p.set('hero', { heroes: [1,2,3].map(id => ({ ...createHero(105060, id, 100, 10), wake_lev: 1, tactics_list:id===1?[{pos:2,base_id:0},{pos:3,base_id:0}]:id===2?[{pos:2,base_id:0}]:[] })), next_id: 4, max_num: 100, buy_count: 0 }); p.set('formation', { pos: { 1: 1 } });
    const protectedItem = structuredClone(addEquipItem(p, 5008010, [], 10)); p.read('bag').metadata = { keep: 'achieve-bag' };
    p.set('wallet', { res: { '-2': 0, '-3': 0 }, metadata: { keep: 'achieve-wallet' } });
    p.set('tactics', { activated: {8000101:1,8000201:1}, activeByColor: {4:1,5:1}, wear: {}, bookTaken: {}, metadata: {keep:'tactics'} });
    p.set('heroAttic',{version:1,seed:'a'.repeat(64),draws:0,buildings:{[building]:{star:1,progress:Object.fromEntries([1,2,3,4].map(type=>[type,atticValue(data,building,0,type).max]))}},metadata:{keep:'attic'}});
    p.set('achieve', { snapshot_version: 3, entries: {}, metadata: { keep: 'achieve-claims' } });
    p.set('gameplayAchievementProgress', { generalDraws: 5, travelOrange: 0, travelRed: 0, sacrificedHeroes: 0, guildDungeonChallenges: 0, guildDungeonKills: 0, metadata: { keep: 'actions' } });
    p.set('achievementProgress', { heroStars: { 4: 10 }, heroWakes: {}, tacticsSlots: [], metadata: { keep: 'acquisition' } });
    assert.ok(p.flush(true)); return { account, rid: p.rid, protectedItem };
  });
  const state = () => dbCall(repo => Object.fromEntries(['achieve', 'wallet', 'bag', 'recharge', 'gameplayAchievementProgress', 'achievementProgress', 'hero', 'tactics', 'worldDice', 'heroAttic'].map(k => [k, repo.loadModule(role.rid, k, undefined)])));
  const records = () => dbCall((_repo, db) => db.all('SELECT module,data,updated_at FROM role_module WHERE rid=? ORDER BY module', role.rid));
  const restore = (key, original) => dbCall((_repo, db) => db.run('UPDATE role_module SET data=?,updated_at=? WHERE rid=? AND module=?', original.data, original.updated_at, role.rid, key));
  const damagedRaw = (() => { const raw=JSON.parse(records().find(r=>r.module===sourceKey).data); raw.buildings[building].star='1'; return JSON.stringify(raw); })();
  const report = { cold, passed: false, checks: [], errors: [], nativeErrors: [], resources: [], packets: [], requests: [] };
  const browser = await chromium.launch({ headless: true }); let page, candidate, injected;
  async function until(fn, message, timeout = 120000) { const end = Date.now() + timeout; while (Date.now() < end) { if (await fn()) return; await new Promise(r => setTimeout(r, 100)); } throw Error(message); }
  async function wait(start, cmd) { let packet; await until(() => !!(packet = report.packets.slice(start).find(p => p.cmd === cmd)), 'Missing packet ' + cmd); return packet.data; }
  async function ask(cmd, args = {}) { const start = report.packets.length; await page.evaluate(({ cmd, args }) => NetMgr.gInst().sendMsg(cmd, args), { cmd, args }); return wait(start, cmd); }
  async function disconnect() { if (!page) return; report.nativeErrors.push(...await page.evaluate(() => globalThis.__achieveErrors ?? [])); await page.close(); page = undefined; await until(async () => !(await (await fetch(rt.origin + '/health')).json()).online, 'Owning socket cleanup'); }
  async function login(refused = false) {
    await disconnect(); page = await browser.newPage({ viewport: { width: 900, height: 1000 } }); page.setDefaultTimeout(120000);
    page.on('pageerror', e => report.errors.push(e.stack || String(e))); page.on('requestfailed', r => report.resources.push(r.url())); page.on('response', r => { if (r.status() >= 400) report.resources.push(r.url()); });
    page.on('websocket', ws => { assert.equal(new URL(ws.url()).port, String(ports[1])); for (const [event, schemas, target] of [['framereceived', recv, report.packets], ['framesent', send, report.requests]]) ws.on(event, f => { if (typeof f.payload === 'string') return; const b = Buffer.from(f.payload), cmd = b.readUInt16LE(4); if (schemas[cmd]) target.push({ cmd, data: decode(schemas[cmd], new ByteReader(b.subarray(6))) }); }); });
    await page.goto(rt.origin + '/index.html'); await page.waitForFunction(() => globalThis.LoginCtrl?.gLoginCtrl?.m_sltPoy);
    await page.evaluate(a => LoginCtrl.gInst().startLogin(a), role.account); await page.waitForFunction(() => !!LoginCtrl.gInst().m_curSelectServerData);
    const start = report.packets.length; await page.evaluate(() => LoginCtrl.gInst().connectServer());
    const entered = await wait(start, 10006);
    if (refused) { assert.equal(entered.code, 0); assert.match(entered.msg, /武阁存档异常/); assert.equal((await (await fetch(rt.origin + '/health')).json()).online, 0); return; }
    assert.equal(entered.code, 1); await page.waitForFunction(() => !!RoleCtrl.gInst().getRoleInfo() && HangupCtrl.gInst().m_curStageId > 0);
    await page.evaluate(() => { globalThis.__achieveErrors = []; const n = NetMgr.gInst(), dispatch = n.dispatchEvent; n.dispatchEvent = function () { try { return dispatch.apply(this, arguments); } catch (e) { __achieveErrors.push(e.stack || String(e)); throw e; } }; });
    await page.waitForTimeout(3000); await ask(11102, { content: JSON.stringify({ music: true, sound: true, rfScale: 1 }) });
  }
  async function open() {
    await page.evaluate(() => { ViewMgr.gInst().closeExceptPointView({ [ViewConst.mainUpUi]: true }); AcvCtrl.gInst().openAcvAct(1); });
    await page.waitForFunction(() => ViewMgr.gInst().getViewByName(ViewConst.achieveActUi)?.m_pageGroup?.some(p => p instanceof AcvPage && p.itemCltn?.source?.length));
    await ask(12501); await page.waitForTimeout(900);
    // Flush legitimate login work before measuring a refused reward transaction.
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
    await page.waitForFunction(id => {
      const p=ViewMgr.gInst().getViewByName(ViewConst.achieveActUi).m_pageGroup.find(p=>p instanceof AcvPage);
      p.itemList.validateNow();
      return Array.from({length:p.itemList.numChildren},(_,i)=>p.itemList.getChildAt(i)).some(r=>r.data?.achieveId===id&&r.cp3?.visible);
    }, id);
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
  const record = key => records().find(r => r.module === key);
  const inject = raw => dbCall((_repo, db) => db.run('UPDATE role_module SET data=? WHERE rid=? AND module=?', raw, role.rid, sourceKey));
  async function takeover() {
    candidate = await browser.newPage({ viewport: { width: 900, height: 1000 } });
    candidate.on('pageerror', e => report.errors.push(e.stack || String(e)));
    candidate.on('websocket', ws => { assert.equal(new URL(ws.url()).port, String(ports[1])); ws.on('framereceived', f => { if (typeof f.payload === 'string') return; const b = Buffer.from(f.payload), cmd = b.readUInt16LE(4); if (recv[cmd]) report.packets.push({ cmd, data: decode(recv[cmd], new ByteReader(b.subarray(6))) }); }); });
    await candidate.goto(rt.origin + '/index.html'); await candidate.waitForFunction(() => globalThis.LoginCtrl?.gLoginCtrl?.m_sltPoy);
    await candidate.evaluate(a => LoginCtrl.gInst().startLogin(a), role.account); await candidate.waitForFunction(() => !!LoginCtrl.gInst().m_curSelectServerData);
    const start = report.packets.length; await candidate.evaluate(() => LoginCtrl.gInst().connectServer()); assert.equal((await wait(start, 10006)).code, 0);
    await candidate.close(); candidate = undefined;
  }
  try {
    if (cold) { injected = { key: sourceKey, original: record(sourceKey) }; inject(damagedRaw); }
    await login(cold); if (!cold) await open();
    if (cold) {
      assert.equal(record(sourceKey).data, damagedRaw);
      await shot('actual-cold-damaged-login-refused'); assert.equal(record(sourceKey).data, damagedRaw);
      restore(injected.key, injected.original); injected = undefined; await login(); await open(); assert.deepEqual(state(), saved.state);
      for (const id of [101, secondaryId, 5401]) assert.equal((await ask(12503, { id })).res, 0);
      assert.deepEqual(state(), saved.state); await shot('actual-restart-repaired-exact-claims');
      report.checks.push('True server stop and same-database restart explicitly refuse login before binding a role with damaged attic SQL; repair permits normal reentry with exact claims, full rewards, roster and metadata without duplicates');
    } else {
      const before = state(), original = record(sourceKey); injected = { key: sourceKey, original }; inject(damagedRaw);
      for (const id of [101, secondaryId, 5401]) {
        const start = report.packets.length, requests = report.requests.length; await click(id); assert.equal((await wait(start, 12503)).res, 0);
        assert.deepEqual(report.requests.slice(requests).find(p => p.cmd === 12503)?.data, { id }); noReward(start); assert.equal(record(sourceKey).data, damagedRaw);
      }
      const panel = await ask(12501); assert.equal(panel.achieve_list.length, 397); assert.ok(panel.achieve_list.every(r => r.status === 0 && r.progress === 0));
      await open(); await shot('warm-damaged-original-panel-disabled');
      report.checks.push('Three original mouse achievement buttons refuse warm damaged source SQL without any reward, and the original 397-row panel shows zero progress with disabled claim state');
      await takeover(); const settings = record('systemSettings');
      await page.waitForTimeout(26000); assert.equal(record(sourceKey).data, damagedRaw);
      assert.equal((await ask(11102, { content: JSON.stringify({ music: false, sound: false, rfScale: 2 }) })).res, 1);
      assert.notDeepEqual(record('systemSettings'), settings); assert.equal(record(sourceKey).data, damagedRaw);
      report.checks.push('Rejected takeover before binding, 26 real timer seconds and a successful unrelated settings transaction preserve damaged attic SQL; no healthy attic cache overwrites the evidence');
      await disconnect(); await new Promise(resolve => setTimeout(resolve, 12000)); assert.equal(record(sourceKey).data, damagedRaw);
      restore(sourceKey, original); injected = undefined;
      assert.deepEqual(record(sourceKey), original);
      assert.deepEqual(state(), before);
      report.checks.push('Real owning socket cleanup and twelve offline seconds retain damaged attic evidence; restoring only the injected row preserves the exact roster and achievement state');
      await login(); await claim(101, 1, [{ base_id: 2, num: 500 }]); await claim(secondaryId, 1, secondaryReward); await claim(5401, 1, [{base_id:8000900,num:2}]);
      const complete = state(); assert.equal(complete.wallet.res['-3'], 500); assert.equal(complete.wallet.res['-2'], 0); assert.equal(complete.bag.items.filter(i=>i.base_id===8000900).reduce((n,i)=>n+i.num,0),2); assert.equal(complete.bag.items.filter(i=>i.base_id===8001001).reduce((n,i)=>n+i.num,0),50); assert.deepEqual(complete.heroAttic,before.heroAttic); assert.deepEqual(complete.tactics,before.tactics); assert.deepEqual(complete.achievementProgress,before.achievementProgress);
      assert.deepEqual(complete.hero, before.hero);
      assert.equal(complete.bag.items.filter(i => i.base_id === 1000120).reduce((n, i) => n + i.num, 0), 0);
      assert.deepEqual(complete.bag.items.find(i => i.id === role.protectedItem.id), role.protectedItem);
      assert.deepEqual(complete.recharge, before.recharge); assert.deepEqual(complete.gameplayAchievementProgress, before.gameplayAchievementProgress);
      for (const id of [101, secondaryId, 5401]) assert.equal((await ask(12503, { id })).res, 0);
      report.checks.push('Repaired original mouse claims grant complete original awards exactly once, retaining strengthened equipment, paid state, source metadata and real source history');
      await login(); await open(); assert.deepEqual(state(), complete); await shot('normal-relogin-exact-claims');
      await disconnect(); await fs.writeFile(fixtureFile, JSON.stringify({ role, state: state() }));
      report.checks.push('Normal original reentry preserves all three durable claim markers, exact full rewards and all metadata');
    }
    if (page) report.nativeErrors.push(...await page.evaluate(() => __achieveErrors));
    assert.deepEqual(report.errors, []); assert.deepEqual(report.nativeErrors, []); assert.deepEqual(report.resources, []); report.passed = true;
  } catch (error) { report.failure = error.stack || String(error); process.exitCode = 1; await page?.screenshot({ path: path.join(output, 'failure.png') }).catch(() => {}); }
  finally { if (injected) restore(injected.key, injected.original); await candidate?.close().catch(() => {}); await fs.writeFile(path.join(output, 'report.json'), JSON.stringify(report, (_k, v) => typeof v === 'bigint' ? String(v) : v, 2)); await browser.close(); }
  console.log(JSON.stringify({ output, passed: report.passed, checks: report.checks, failure: report.failure }));
}
main().catch(error => { console.error(error); process.exitCode = 1; });
