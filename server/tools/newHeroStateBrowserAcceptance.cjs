// Current-natural-date item recruitment, gold quota and genuine same-DB restart.
'use strict';
const assert = require('node:assert/strict'), fs = require('node:fs/promises'), path = require('node:path');
const { chromium, settings } = require('./browserRuntime.cjs');
async function main() {
  const rt = settings(), cold = process.argv.includes('--cold');
  assert.equal(rt.origin, 'http://127.0.0.1:20940'); assert.equal(process.env.WS_PORT, '20941'); assert.equal(process.env.OPEN_TIME, '0');
  assert.ok(rt.dbFile.split(path.sep).includes('new-hero-state'));
  const { Db } = await import('../src/db/db.ts'), { Repo } = await import('../src/db/repo.ts');
  const { Player } = await import('../src/game/player.ts'), { createHero } = await import('../src/game/modules/hero.ts');
  const { GameData } = await import('../src/data/configLoader.ts'), { newHeroRecruitTerm } = await import('../src/game/services/newHeroRecruit.ts');
  const { RES_ATTR } = await import('../src/game/services/attrs.ts'), { decode, ByteReader } = await import('../src/net/codec.ts');
  const data = new GameData(path.join(__dirname, '../data/config'));
  const world = { deps: { data, config: { openTime: 0 } }, now: () => Math.floor(Date.now() / 1000) };
  const term = newHeroRecruitTerm(world); assert.ok(term); const upId = Number(term.config.hero_id);
  const recv = JSON.parse(await fs.readFile(path.join(__dirname, '../data/protocol/recv.json'))), send = JSON.parse(await fs.readFile(path.join(__dirname, '../data/protocol/send.json')));
  const output = path.join(rt.outputRoot, 'new-hero-state-browser-' + Date.now()), fixtureFile = path.join(rt.outputRoot, 'fixture.json'); await fs.mkdir(output, { recursive: true });
  const dbCall = fn => { const db = new Db(rt.dbFile); try { return fn(new Repo(db), db); } finally { db.close(); } };
  const saved = cold ? JSON.parse(await fs.readFile(fixtureFile, 'utf8')) : undefined;
  const roles = saved?.roles ?? dbCall(repo => {
    assert.equal(repo.allRoles(1).length, 0); return ['normal', 'legacy', 'gold'].map((kind, i) => {
      const account = 'new_hero_state_' + Date.now() + '_' + i, a = repo.findOrCreateAccount({ account, zoneId: 1 });
      const p = new Player(repo, repo.createRole({ accountId: a.id, zoneId: 1, name: '碎片保护' + i, lev: 180, career: 0, sex: 1, realm: 1, gold: 0 }));
      p.set('hero', { heroes: [createHero(105010, 1, 100, 6)], next_id: 2, max_num: 100, buy_count: 0 }); p.set('formation', { pos: { '1': 1 } });
      const state = { start: term.start, unique: term.id, total: kind === 'normal' ? 20 : 0, sinceUp: kind === 'legacy' ? 0 : 99,
        freeAt: kind === 'legacy' ? 0 : world.now() + 86400, claimed: [], metadata: { keep: kind } };
      if (kind !== 'legacy') Object.assign(state, { dailyDay: new Date((world.now() + 28800) * 1000).toISOString().slice(0, 10), dailyUsed: 0, goldDay: new Date((world.now() + 28800) * 1000).toISOString().slice(0, 10), goldUsed: kind === 'gold' ? 19 : 0 });
      p.set('newHeroRecruit', state); p.set('wallet', { res: { [RES_ATTR.gold]: 10000, [RES_ATTR.call_score_max]: 1000 } });
      p.set('bag', { items: kind === 'gold' ? [] : [{ id: 1000, base_id: 1000290, num: 30, bind: 0 }], next_id: 1001 }); assert.ok(p.flush(true)); return { account, rid: p.rid, kind };
    });
  });
  const state = role => dbCall(repo => Object.fromEntries(['hero', 'bag', 'wallet', 'newHeroRecruit'].map(k => [k, repo.loadModule(role.rid, k, undefined)])));
  const row = role => dbCall((_repo, db) => db.get('SELECT data,updated_at FROM role_module WHERE rid=? AND module=?', role.rid, 'newHeroRecruit'));
  const write = (role, value) => dbCall((_repo, db) => db.run('UPDATE role_module SET data=?,updated_at=? WHERE rid=? AND module=?', value.data, value.updated_at, role.rid, 'newHeroRecruit'));
  const tokens = snapshot => snapshot.bag.items.filter(i => i.base_id === 1000290).reduce((n, i) => n + i.num, 0);
  const report = { cold, term: { start: term.start, id: term.id }, passed: false, checks: [], errors: [], resources: [], nativeErrors: [], packets: [], requests: [] };
  const browser = await chromium.launch({ headless: true, args: ['--disable-background-timer-throttling', '--disable-renderer-backgrounding'] }); let page, candidate, injected;
  async function until(fn, message) { const end = Date.now() + 120000; while (Date.now() < end) { if (await fn()) return; await new Promise(r => setTimeout(r, 100)); } throw Error(message); }
  async function wait(start, cmd) { let packet; await until(() => !!(packet = report.packets.slice(start).find(p => p.cmd === cmd)), 'Missing response ' + cmd); return packet.data; }
  async function ask(cmd, args = {}) { const start = report.packets.length; await page.evaluate(({ cmd, args }) => NetMgr.gInst().sendMsg(cmd, args), { cmd, args }); return wait(start, cmd); }
  async function makePage() {
    const p = await browser.newPage({ viewport: { width: 900, height: 1000 } }); p.setDefaultTimeout(120000);
    p.on('pageerror', e => report.errors.push(String(e))); p.on('requestfailed', r => report.resources.push(r.url()));
    p.on('response', r => { if (r.status() >= 400) report.resources.push(r.url()); });
    p.on('websocket', ws => {
      assert.equal(new URL(ws.url()).port, '20941');
      for (const [event, schemas, target] of [['framereceived', recv, report.packets], ['framesent', send, report.requests]]) ws.on(event, f => {
        if (typeof f.payload === 'string') return; const b = Buffer.from(f.payload), cmd = b.readUInt16LE(4);
        if (schemas[cmd]) target.push({ cmd, data: decode(schemas[cmd], new ByteReader(b.subarray(6))) });
      });
    });
    return p;
  }
  async function enter(p, role, expected) {
    await p.goto(rt.origin + '/index.html'); await p.waitForFunction(() => globalThis.LoginCtrl?.gLoginCtrl?.m_sltPoy);
    await p.evaluate(a => LoginCtrl.gInst().startLogin(a), role.account); await p.waitForFunction(() => !!LoginCtrl.gInst().m_curSelectServerData);
    const start = report.packets.length; await p.evaluate(() => LoginCtrl.gInst().connectServer()); const reply = await wait(start, 10006);
    assert.equal(reply.code, expected); if (!expected) { assert.match(reply.msg, /招募存档异常/); return; }
    await p.waitForFunction(() => !!RoleCtrl.gInst().getRoleInfo() && HangupCtrl.gInst().m_curStageId > 0);
    await p.evaluate(() => { globalThis.__recruitErrors = []; const n = NetMgr.gInst(), dispatch = n.dispatchEvent;
      n.dispatchEvent = function () { try { return dispatch.apply(this, arguments); } catch (e) { __recruitErrors.push(e.stack || String(e)); throw e; } }; });
    await p.waitForTimeout(2500);
  }
  async function disconnect() {
    if (!page) return; report.nativeErrors.push(...await page.evaluate(() => globalThis.__recruitErrors ?? []).catch(() => []));
    await page.close(); page = undefined; await until(async () => !(await (await fetch(rt.origin + '/health')).json()).online, 'Socket cleanup');
  }
  async function login(role, expected = 1) { await disconnect(); page = await makePage(); await enter(page, role, expected);
    if (expected) await ask(11102, { content: JSON.stringify({ music: true, sound: true, rfScale: 1 }) }); }
  async function open() {
    await page.evaluate(() => { ViewMgr.gInst().closeExceptPointView({ [ViewConst.mainUpUi]: true }); SwingGiftCtrl.gInst().showSwingGiftMainUi(33); });
    await page.waitForFunction(() => ViewMgr.gInst().getViewByName(ViewConst.swingGiftMainUi)?.m_pageGroup?.[33]?.m_curModel?.scmd19078Data?.activity_id === 2801);
    await page.waitForTimeout(1000);
  }
  async function click(name) {
    const point = await page.evaluate(name => {
      const panel = ViewMgr.gInst().getViewByName(ViewConst.swingGiftMainUi)?.m_pageGroup?.[33];
      const button = name === 'paidConfirm' ? ViewMgr.gInst().getViewByName(ViewConst.recruitTipsUi).confirmBtn : panel[name];
      const stage = button.stage, b = button.getTransformedBounds(stage), c = document.querySelector('canvas').getBoundingClientRect();
      const x = b.x + b.width / 2, y = b.y + b.height / 2; let hit = stage.$hitTest(x, y);
      while (hit && hit !== button) hit = hit.parent; if (hit !== button) throw Error('Original control obscured: ' + name);
      return { x: c.left + x * c.width / stage.stageWidth, y: c.top + y * c.height / stage.stageHeight };
    }, name); await page.mouse.click(point.x, point.y);
  }
  async function shot(name) { await page.screenshot({ path: path.join(output, name + '.png') }); }
  async function reward(name) {
    await page.waitForFunction(() => { const v = ViewMgr.gInst().getViewByName(ViewConst.backpackGetAwardTipsUi);
      return v?.group?.scaleY === 1 && v.itemList?.length > 0 && v.index === v.itemList.length && v.itemList.every(i => i.visible && i.nameLabel?.text &&
        i.item?.visible && i.item.getChildByName('itemGroup')?.getChildByName('upGroup')?.getChildByName('iconImg')?.texture); });
    await page.waitForTimeout(1000); await shot(name);
    await page.evaluate(() => ViewMgr.gInst().getViewByName(ViewConst.backpackGetAwardTipsUi).closeGetAwardUi()); await page.waitForTimeout(500);
  }
  async function draw(expected, times = 10, name = 'original-ten-draw', paid = false) {
    if (expected) await open(); const start = report.packets.length, sent = report.requests.length; await click(times === 10 ? 'onceBtn2' : paid ? 'onceBtn1' : 'freeBtn1');
    if (paid) { await page.waitForFunction(() => ViewMgr.gInst().getViewByName(ViewConst.recruitTipsUi)?.confirmBtn?.stage); await page.waitForTimeout(300); await click('paidConfirm'); }
    const reply = await wait(start, 19079); assert.equal(reply.res, expected); assert.deepEqual(report.requests.slice(sent).find(p => p.cmd === 19079)?.data, { times });
    if (expected) await reward(name);
    else { assert.ok(!report.packets.slice(start).some(p => [12011, 17000, 17001, 17021, 20000, 20002, 12391].includes(p.cmd))); await page.waitForTimeout(500); }
    return reply;
  }
  async function claim(expected) {
    if (expected) await open(); const start = report.packets.length, sent = report.requests.length; await click('stageGroup'); const reply = await wait(start, 19080);
    assert.equal(reply.res, expected); assert.deepEqual(report.requests.slice(sent).find(p => p.cmd === 19080)?.data, { stage: 10 });
    if (expected) { const popup = await wait(start, 17021); assert.deepEqual(popup.list, [{ base_id: 1000290, num: 2 }]); await page.waitForTimeout(1000); }
    else assert.ok(!report.packets.slice(start).some(p => [12011, 17000, 17001, 17021, 20000, 20002, 12391].includes(p.cmd)));
    return reply;
  }
  const count = (snapshot, id) => snapshot.bag.items.filter(i => i.base_id === id).reduce((n, i) => n + i.num, 0);
  function tenResult(role, before, reply) {
    const after = state(role); assert.deepEqual(reply.hero_list, []); assert.deepEqual(after.hero, before.hero);
    assert.equal(tokens(after), tokens(before) - 10); assert.equal(after.wallet.res[RES_ATTR.gold], before.wallet.res[RES_ATTR.gold]);
    assert.equal(after.wallet.res[RES_ATTR.hero_exp], (before.wallet.res[RES_ATTR.hero_exp] ?? 0) + 50000);
    assert.equal(after.newHeroRecruit.total, before.newHeroRecruit.total + 10); assert.equal(after.newHeroRecruit.dailyUsed, (before.newHeroRecruit.dailyUsed ?? 0) + 10);
    assert.equal(after.newHeroRecruit.goldUsed, before.newHeroRecruit.goldUsed ?? 0); assert.equal(after.newHeroRecruit.freeAt, before.newHeroRecruit.freeAt);
    assert.deepEqual(after.newHeroRecruit.claimed, before.newHeroRecruit.claimed); assert.deepEqual(after.newHeroRecruit.metadata, before.newHeroRecruit.metadata);
    if (before.newHeroRecruit.sinceUp >= 99) assert.ok(count(after, upId) - count(before, upId) >= 50);
    return after;
  }
  try {
    const normal = roles[0], legacy = roles[1], gold = roles[2];
    if (cold) {
      injected = { role: normal, original: saved.original }; assert.equal(row(normal).data, saved.damaged); await login(normal, 0);
      assert.equal((await (await fetch(rt.origin + '/health')).json()).online, 0); assert.equal(row(normal).data, saved.damaged); await shot('cold-json-login-refused');
      write(normal, saved.original); injected = undefined; await login(normal); assert.deepEqual(state(normal), saved.states[normal.rid]);
      const before = state(normal), reply = await draw(1, 10, 'cold-repaired-native-ten-items'); tenResult(normal, before, reply);
      const complete = state(normal); assert.equal((await ask(19080, { stage: 10 })).res, 0); assert.deepEqual(state(normal), complete);
      await login(legacy); assert.deepEqual(state(legacy), saved.states[legacy.rid]);
      await login(gold); assert.deepEqual(state(gold), saved.states[gold.rid]); await open(); assert.equal((await ask(19078)).gold_times, 20);
      const stable = state(gold); assert.equal((await ask(19079, { times: 1 })).res, 0); assert.deepEqual(state(gold), stable); await shot('cold-gold-quota-still20');
      report.checks.push('Real stopped-server same-DB restart refuses bad JSON before binding; row repair restores exact items, currencies, claims, pity and both quotas; native ten continues, stage10 cannot repeat and gold20 remains exhausted after restart');
    } else {
      await login(normal); await open(); const before = state(normal), original = row(normal), bad = JSON.stringify({ ...before.newHeroRecruit, total: '20' });
      injected = { role: normal, original }; write(normal, { ...original, data: bad }); await claim(0);
      assert.deepEqual(state(normal), { ...before, newHeroRecruit: JSON.parse(bad) }); await shot('warm-total-native-stage-refused');
      write(normal, original); await open(); write(normal, { ...original, data: bad }); await draw(0);
      assert.deepEqual(state(normal), { ...before, newHeroRecruit: JSON.parse(bad) });
      const directory = await ask(19002); assert.equal(directory.activity_list.find(r => r.activity_id === term.activityId && r.entrance === term.entrance).status, 2);
      assert.deepEqual((await ask(12390)).stat_list.find(r => r.type === 8), { type: 8, today_num: 0, max: 0 });
      report.checks.push('Original stage10 and token ten mouse controls refuse bad total behind healthy cache without awards/cost; only own shared entry closes and type8 emits0/0');
      candidate = await makePage(); await enter(candidate, normal, 0); await candidate.close(); candidate = undefined;
      assert.equal((await (await fetch(rt.origin + '/health')).json()).online, 1);
      assert.equal((await ask(11102, { content: JSON.stringify({ music: false, sound: true, rfScale: 1 }) })).res, 1); assert.equal(row(normal).data, bad);
      await disconnect(); assert.equal(row(normal).data, bad); write(normal, original); injected = undefined;
      report.checks.push('Actual takeover refuses before replacing owner; unrelated settings and real socket cleanup retain bad SQL');
      await login(normal); assert.deepEqual(state(normal), before); await claim(1); assert.equal(tokens(state(normal)), tokens(before) + 2);
      assert.deepEqual(state(normal).newHeroRecruit.claimed, [10]); await shot('native-stage10-two-tokens');
      const claimed = state(normal); assert.equal((await ask(19080, { stage: 10 })).res, 0); assert.deepEqual(state(normal), claimed);
      const reply = await draw(1, 10, 'native-hundredth50-up-fragment-ten'); tenResult(normal, claimed, reply);
      report.checks.push('Repair permits native stage10 exactly2 tokens once; original ten spends10 tokens and grants50000EXP/items including100th50UP fragments, no hero instance, no gold usage');
      await login(legacy); const old = state(legacy), oldRow = row(legacy); await open(); assert.deepEqual(row(legacy), oldRow);
      await draw(1, 1, 'legacy-optional-both-days-native-free'); const actual = state(legacy);
      assert.deepEqual(actual.hero, old.hero); assert.equal(tokens(actual), tokens(old)); assert.equal(actual.newHeroRecruit.total, 1);
      assert.equal(actual.wallet.res[RES_ATTR.hero_exp], (old.wallet.res[RES_ATTR.hero_exp] ?? 0) + 5000); assert.equal(actual.newHeroRecruit.dailyUsed, 1);
      assert.equal(actual.newHeroRecruit.goldUsed, 0); assert.ok(actual.newHeroRecruit.freeAt > world.now()); assert.deepEqual(actual.newHeroRecruit.metadata, old.newHeroRecruit.metadata);
      report.checks.push('Legal legacy without both daily groups is read-only until actual free mouse draw; grants items/5000EXP, no hero/token/gold cost and initializes actual quotas only');
      await login(gold); await open(); const goldBefore = state(gold), goldRow = row(gold), badGold = JSON.stringify({ ...goldBefore.newHeroRecruit, goldUsed: -20 });
      injected = { role: gold, original: goldRow }; write(gold, { ...goldRow, data: badGold }); await draw(0, 1, undefined, true);
      assert.deepEqual(state(gold), { ...goldBefore, newHeroRecruit: JSON.parse(badGold) }); await shot('negative-gold-native-paid-refused');
      candidate = await makePage(); await enter(candidate, gold, 0); await candidate.close(); candidate = undefined; assert.equal(row(gold).data, badGold);
      await disconnect(); assert.equal(row(gold).data, badGold); write(gold, goldRow); injected = undefined; await login(gold);
      await draw(1, 1, 'native-gold19-to20-exact250-and50fragments', true); const paid = state(gold);
      assert.equal(paid.wallet.res[RES_ATTR.gold], goldBefore.wallet.res[RES_ATTR.gold] - 250); assert.equal(paid.wallet.res[RES_ATTR.hero_exp], (goldBefore.wallet.res[RES_ATTR.hero_exp] ?? 0) + 5000);
      assert.equal(paid.newHeroRecruit.goldUsed, 20); assert.equal(paid.newHeroRecruit.dailyUsed, 1); assert.equal(paid.newHeroRecruit.sinceUp, 0);
      assert.equal(count(paid, upId) - count(goldBefore, upId), 50); assert.deepEqual(paid.hero, goldBefore.hero);
      assert.equal((await ask(19079, { times: 1 })).res, 0); assert.deepEqual(state(gold), paid); await open(); assert.equal((await ask(19078)).gold_times, 20); await shot('native-gold20-exhausted');
      report.checks.push('Original paid single and actual gold confirmation refuse negative gold quota without spending; takeover/disconnect preserve it. Row repair allows19→20 for exact250gold/5000EXP/50UP fragments; next server draw refuses without extra cost');
      await login(normal); await open(); const good = row(normal), damaged = '{"total":'; injected = { role: normal, original: good }; write(normal, { ...good, data: damaged });
      const stable = state(normal); await draw(0); assert.deepEqual(state(normal), stable); await disconnect(); assert.equal(row(normal).data, damaged);
      await fs.writeFile(fixtureFile, JSON.stringify({ roles, states: { [normal.rid]: { ...stable, newHeroRecruit: JSON.parse(good.data) }, [legacy.rid]: state(legacy), [gold.rid]: state(gold) }, original: good, damaged }));
      report.checks.push('Bad JSON also refuses original ten and survives real disconnect unchanged for cold restart');
    }
    await disconnect(); assert.deepEqual(report.errors, []); assert.deepEqual(report.resources, []); assert.deepEqual(report.nativeErrors, []); report.passed = true;
  } catch (error) { report.failure = error.stack; process.exitCode = 1; await page?.screenshot({ path: path.join(output, 'failure.png') }).catch(() => {}); }
  finally { await candidate?.close().catch(() => {}); await disconnect().catch(() => {}); if (!report.passed && injected) write(injected.role, injected.original);
    await fs.writeFile(path.join(output, 'report.json'), JSON.stringify(report, (_key, value) => typeof value === 'bigint' ? String(value) : value, 2)); await browser.close(); }
  console.log(JSON.stringify({ output, passed: report.passed, checks: report.checks, failure: report.failure }));
}
main().catch(error => { console.error(error); process.exitCode = 1; });
