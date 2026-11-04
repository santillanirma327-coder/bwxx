// Current-natural-date original hero-choice mouse flow and genuine same-DB restart.
'use strict';
const assert = require('node:assert/strict'), fs = require('node:fs/promises'), path = require('node:path');
const { chromium, settings } = require('./browserRuntime.cjs');
async function main() {
  const rt = settings(), cold = process.argv.includes('--cold');
  assert.equal(rt.origin, 'http://127.0.0.1:20930'); assert.equal(process.env.WS_PORT, '20931'); assert.equal(process.env.OPEN_TIME, '0');
  assert.ok(rt.dbFile.split(path.sep).includes('hero-choose-state'));
  const { Db } = await import('../src/db/db.ts'), { Repo } = await import('../src/db/repo.ts');
  const { Player } = await import('../src/game/player.ts'), { createHero } = await import('../src/game/modules/hero.ts');
  const { GameData } = await import('../src/data/configLoader.ts'), { heroChooseTerm, heroChooseChoices } = await import('../src/game/services/heroChooseRecruit.ts');
  const { RES_ATTR } = await import('../src/game/services/attrs.ts'), { decode, ByteReader } = await import('../src/net/codec.ts');
  const data = new GameData(path.join(__dirname, '../data/config'));
  const world = { deps: { data, config: { openTime: 0 } }, now: () => Math.floor(Date.now() / 1000) };
  const term = heroChooseTerm(world); assert.ok(term); const upIds = heroChooseChoices(world, term).map(r => r.uphero_id);
  const recv = JSON.parse(await fs.readFile(path.join(__dirname, '../data/protocol/recv.json'))), send = JSON.parse(await fs.readFile(path.join(__dirname, '../data/protocol/send.json')));
  const output = path.join(rt.outputRoot, 'hero-choose-state-browser-' + Date.now()), fixtureFile = path.join(rt.outputRoot, 'fixture.json'); await fs.mkdir(output, { recursive: true });
  const dbCall = fn => { const db = new Db(rt.dbFile); try { return fn(new Repo(db), db); } finally { db.close(); } };
  const saved = cold ? JSON.parse(await fs.readFile(fixtureFile, 'utf8')) : undefined;
  const roles = saved?.roles ?? dbCall(repo => {
    assert.equal(repo.allRoles(1).length, 0); return ['normal', 'legacy'].map((kind, i) => {
      const account = 'hero_choose_state_' + Date.now() + '_' + i, a = repo.findOrCreateAccount({ account, zoneId: 1 });
      const p = new Player(repo, repo.createRole({ accountId: a.id, zoneId: 1, name: '自选保护' + i, lev: 180, career: 0, sex: 1, realm: 1, gold: 0 }));
      p.set('hero', { heroes: [createHero(105010, 1, 100, 6)], next_id: 2, max_num: 100, buy_count: 0 }); p.set('formation', { pos: { '1': 1 } });
      const state = { start: term.start, unique: term.id, selected: upIds[0], total: kind === 'normal' ? 30 : 0, sinceUp: kind === 'normal' ? 99 : 0,
        freeAt: kind === 'normal' ? world.now() + 86400 : 0, claimed: kind === 'normal' ? [10] : [], metadata: { keep: kind } };
      if (kind === 'normal') Object.assign(state, { dailyDay: new Date((world.now() + 28800) * 1000).toISOString().slice(0, 10), dailyUsed: 0 });
      p.set('heroChooseRecruit', state); p.set('wallet', { res: { [RES_ATTR.gold]: 1000, [RES_ATTR.call_score_max]: 1000 } });
      p.set('bag', { items: [{ id: 1000, base_id: 1000290, num: 30, bind: 0 }], next_id: 1001 }); assert.ok(p.flush(true)); return { account, rid: p.rid, kind };
    });
  });
  const state = role => dbCall(repo => Object.fromEntries(['hero', 'bag', 'wallet', 'heroChooseRecruit'].map(k => [k, repo.loadModule(role.rid, k, undefined)])));
  const row = role => dbCall((_repo, db) => db.get('SELECT data,updated_at FROM role_module WHERE rid=? AND module=?', role.rid, 'heroChooseRecruit'));
  const write = (role, value) => dbCall((_repo, db) => db.run('UPDATE role_module SET data=?,updated_at=? WHERE rid=? AND module=?', value.data, value.updated_at, role.rid, 'heroChooseRecruit'));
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
      assert.equal(new URL(ws.url()).port, '20931');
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
    assert.equal(reply.code, expected); if (!expected) { assert.match(reply.msg, /自选新将存档异常/); return; }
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
    await page.evaluate(() => { ViewMgr.gInst().closeExceptPointView({ [ViewConst.mainUpUi]: true }); SwingGiftCtrl.gInst().showSwingGiftMainUi(2); });
    await page.waitForFunction(() => { const v = ViewMgr.gInst().getViewByName(ViewConst.swingGiftMainUi)?.m_pageGroup?.[2]; return v?.m_curModel?.scmd19340Data?.activity_id === 4401 && v.hero_bones?.isFinishLoaded && v.nameLab?.text && v.changeBtn; });
    await page.waitForTimeout(1000);
  }
  async function click(name) {
    const point = await page.evaluate(name => {
      const panel = ViewMgr.gInst().getViewByName(ViewConst.swingGiftMainUi)?.m_pageGroup?.[2];
      const choose = ViewMgr.gInst().getViewByName(ViewConst.xjSelUi);
      const button = name === 'chooseSecond' ? choose.cp5 : name === 'chooseConfirm' ? choose.cp3 : name === 'preview' ? ViewMgr.gInst().getViewByName(ViewConst.heroPreviewUi).cp9
        : name === 'confirm' ? ViewMgr.gInst().getViewByName(ViewConst.swingGiftEffectNewUi).confirmBtn : panel[name];
      const stage = button.stage, b = button.getTransformedBounds(stage), c = document.querySelector('canvas').getBoundingClientRect();
      const x = b.x + b.width / 2, y = b.y + b.height / 2; let hit = stage.$hitTest(x, y);
      while (hit && hit !== button) hit = hit.parent; if (hit !== button) throw Error('Original control obscured: ' + name);
      return { x: c.left + x * c.width / stage.stageWidth, y: c.top + y * c.height / stage.stageHeight };
    }, name); await page.mouse.click(point.x, point.y);
  }
  async function shot(name) { await page.screenshot({ path: path.join(output, name + '.png') }); }
  async function reveal(count, name) {
    await until(async () => {
      const status = await page.evaluate(count => {
        const p = ViewMgr.gInst().getViewByName(ViewConst.heroPreviewUi), v = ViewMgr.gInst().getViewByName(ViewConst.swingGiftEffectNewUi);
        return { preview: !!(p?.visible && p.cp9?.visible && p.cp5?.visible && p.hero_bones?.isFinishLoaded && !p.hero_bones.m_bonesCompleteCb),
          done: !!(v?.confirmBtn?.visible && v.m_heroViewGroup?.length === count && v.m_heroViewGroup.every(r => r.visible &&
            !!r.getChildByName('itemGroup')?.getChildByName('upGroup')?.getChildByName('iconImg')?.texture)) };
      }, count);
      if (status.done) return true; if (status.preview) { await page.waitForTimeout(300); await click('preview'); } return false;
    }, 'Complete native reveal and actual hero preview controls');
    await page.waitForTimeout(1000); await shot(name); await click('confirm'); await page.waitForTimeout(500);
  }
  async function draw(expected, times = 10, name = 'original-ten-draw') {
    if (expected) await open(); const start = report.packets.length, sent = report.requests.length; await click(times === 10 ? 'onceBtn2' : 'freeBtn1');
    const reply = await wait(start, 19341); assert.equal(reply.res, expected); assert.deepEqual(report.requests.slice(sent).find(p => p.cmd === 19341)?.data, { times });
    if (expected) await reveal(times, name);
    else { assert.ok(!report.packets.slice(start).some(p => [12011, 17000, 17001, 17021, 20000, 20002, 12391].includes(p.cmd))); await page.waitForTimeout(500); }
    return reply;
  }
  async function claim(expected) {
    if (expected) await open(); const start = report.packets.length, sent = report.requests.length; await click('stageGroup'); const reply = await wait(start, 19343);
    assert.equal(reply.res, expected); assert.deepEqual(report.requests.slice(sent).find(p => p.cmd === 19343)?.data, { stage: 30 });
    if (expected) { const popup = await wait(start, 17021); assert.deepEqual(popup.list, [{ base_id: upIds[1], num: 5 }]); await page.waitForTimeout(1000); }
    else assert.ok(!report.packets.slice(start).some(p => [12011, 17000, 17001, 17021, 20000, 20002, 12391].includes(p.cmd)));
    return reply;
  }
  function tenResult(role, before, reply) {
    const after = state(role), fresh = after.hero.heroes.slice(before.hero.heroes.length);
    assert.equal(fresh.length, 10); assert.deepEqual(fresh.map(h => h.id), Array.from({ length: 10 }, (_, i) => before.hero.next_id + i));
    assert.equal(new Set(after.hero.heroes.map(h => h.id)).size, after.hero.heroes.length); assert.equal(tokens(after), tokens(before) - 10);
    assert.equal(after.wallet.res[RES_ATTR.gold], before.wallet.res[RES_ATTR.gold]); assert.equal(after.wallet.res[RES_ATTR.hero_exp], (before.wallet.res[RES_ATTR.hero_exp] ?? 0) + 50000);
    assert.equal(after.heroChooseRecruit.total, before.heroChooseRecruit.total + 10); assert.equal(after.heroChooseRecruit.dailyUsed, (before.heroChooseRecruit.dailyUsed ?? 0) + 10);
    assert.equal(after.heroChooseRecruit.freeAt, before.heroChooseRecruit.freeAt); assert.deepEqual(after.heroChooseRecruit.claimed, before.heroChooseRecruit.claimed);
    assert.deepEqual(after.heroChooseRecruit.metadata, before.heroChooseRecruit.metadata); assert.equal(reply.left_up_times, Math.max(1, 100 - after.heroChooseRecruit.sinceUp));
    assert.ok(fresh.some(h => h.star >= 4)); if (before.heroChooseRecruit.sinceUp >= 99) { assert.equal(fresh[0].star, 5); assert.equal(fresh[0].base_id, before.heroChooseRecruit.selected); } return after;
  }
  async function select(expected) {
    await click('changeBtn'); await page.waitForFunction(() => ViewMgr.gInst().getViewByName(ViewConst.xjSelUi)?.cp3?.stage);
    await page.waitForTimeout(500); await click('chooseSecond'); await page.waitForTimeout(300);
    const start = report.packets.length, sent = report.requests.length; await click('chooseConfirm');
    const reply = await wait(start, 19342); assert.equal(reply.res, expected);
    assert.deepEqual(report.requests.slice(sent).find(p => p.cmd === 19342)?.data, { base_id: upIds[1] });
    await page.waitForTimeout(700); return reply;
  }
  try {
    const normal = roles[0], legacy = roles[1];
    if (cold) {
      injected = { role: normal, original: saved.original }; assert.equal(row(normal).data, saved.damaged); await login(normal, 0);
      assert.equal((await (await fetch(rt.origin + '/health')).json()).online, 0); assert.equal(row(normal).data, saved.damaged); await shot('cold-damaged-login-refused');
      write(normal, saved.original); injected = undefined; await login(normal); assert.deepEqual(state(normal), saved.states[normal.rid]);
      const before = state(normal), reply = await draw(1, 10, 'cold-repaired-original-ten'); tenResult(normal, before, reply);
      const complete = state(normal); assert.equal((await ask(19343, { stage: 30 })).res, 0); assert.deepEqual(state(normal), complete);
      await login(legacy); assert.deepEqual(state(legacy), saved.states[legacy.rid]); await open(); assert.equal((await ask(19340)).cur_stage, 1); await shot('cold-legacy-progress');
      report.checks.push('Genuine stopped-server same-DB restart refuses bad JSON before binding; row-only repair restores exact selected UP, fees, claims, pity, daily quota and legacy metadata; native ten continues without duplicate30stage');
    } else {
      await login(normal); await open(); const before = state(normal), original = row(normal), bad = JSON.stringify({ ...before.heroChooseRecruit, selected: 1000290 });
      injected = { role: normal, original }; write(normal, { ...original, data: bad }); await claim(0);
      assert.deepEqual(state(normal), { ...before, heroChooseRecruit: JSON.parse(bad) }); await shot('warm-invalid-selection-stage-refused');
      write(normal, original); await open(); write(normal, { ...original, data: bad }); await select(0); assert.equal(row(normal).data, bad);
      write(normal, original); await open(); write(normal, { ...original, data: bad }); await draw(0);
      assert.deepEqual(state(normal), { ...before, heroChooseRecruit: JSON.parse(bad) });
      const directory = await ask(19002), entry = directory.activity_list.find(r => r.activity_id === term.activityId && r.entrance === term.entrance); assert.equal(entry.status, 2);
      assert.deepEqual((await ask(12390)).stat_list.find(r => r.type === 14), { type: 14, today_num: 0, max: 0 });
      report.checks.push('Original30stage, selection confirmation and token ten mouse controls refuse unrelated numeric selected ID behind healthy cache without awards/payment; shared entry closes and type14 counter is0/0');
      candidate = await makePage(); await enter(candidate, normal, 0); await candidate.close(); candidate = undefined;
      assert.equal((await (await fetch(rt.origin + '/health')).json()).online, 1);
      assert.equal((await ask(11102, { content: JSON.stringify({ music: false, sound: true, rfScale: 1 }) })).res, 1); assert.equal(row(normal).data, bad);
      await disconnect(); assert.equal(row(normal).data, bad); write(normal, original); injected = undefined;
      report.checks.push('Actual takeover refusal retains original owner; unrelated settings and owning socket cleanup preserve damaged SQL');
      await login(normal); assert.deepEqual(state(normal), before); await open(); await select(1);
      assert.deepEqual(state(normal).heroChooseRecruit, { ...before.heroChooseRecruit, selected: upIds[1] }); await shot('repaired-native-second-selection');
      const selected = state(normal); await claim(1); const awarded = state(normal);
      assert.equal(tokens(awarded), tokens(selected)); assert.deepEqual(awarded.heroChooseRecruit.claimed, [10, 30]);
      assert.equal(awarded.bag.items.filter(i => i.base_id === upIds[1]).reduce((n, i) => n + i.num, 0), 5); await shot('native-stage30-five-selected-fragments');
      assert.equal((await ask(19343, { stage: 30 })).res, 0); assert.deepEqual(state(normal), awarded);
      const reply = await draw(1, 10, 'native-hundredth-selected-up-ten'); tenResult(normal, awarded, reply);
      report.checks.push('Actual second-candidate radio and confirm preserve99pity/all other evidence; native30stage grants exactly5 newly selected fragments once; native ten costs10 tokens, grants50000EXP, honors100th selected UP and minimum four-star');
      await login(legacy); const old = state(legacy), oldRow = row(legacy); await open(); assert.deepEqual(row(legacy), oldRow);
      await draw(1, 1, 'legacy-daily-optional-native-free'); const actual = state(legacy);
      assert.equal(actual.hero.heroes.length, old.hero.heroes.length + 1); assert.equal(tokens(actual), tokens(old)); assert.equal(actual.heroChooseRecruit.total, 1);
      assert.equal(actual.wallet.res[RES_ATTR.hero_exp], (old.wallet.res[RES_ATTR.hero_exp] ?? 0) + 5000);
      assert.equal(actual.heroChooseRecruit.dailyUsed, 1); assert.ok(actual.heroChooseRecruit.freeAt > world.now()); assert.deepEqual(actual.heroChooseRecruit.metadata, old.heroChooseRecruit.metadata);
      report.checks.push('Optional-daily legacy state stays unchanged through native info; natural-day free mouse draw grants one hero/5000EXP, initializes actual usage and spends no tokens');
      await login(normal); await open(); const good = row(normal), damaged = '{"total":'; injected = { role: normal, original: good }; write(normal, { ...good, data: damaged });
      const stable = state(normal); await draw(0); assert.deepEqual(state(normal), stable); await disconnect(); assert.equal(row(normal).data, damaged);
      await fs.writeFile(fixtureFile, JSON.stringify({ roles, states: { [normal.rid]: { ...stable, heroChooseRecruit: JSON.parse(good.data) }, [legacy.rid]: state(legacy) }, original: good, damaged }));
      report.checks.push('Bad JSON refuses native draw and survives real disconnect unchanged for actual cold restart');
    }
    await disconnect(); assert.deepEqual(report.errors, []); assert.deepEqual(report.resources, []); assert.deepEqual(report.nativeErrors, []); report.passed = true;
  } catch (error) { report.failure = error.stack; process.exitCode = 1; await page?.screenshot({ path: path.join(output, 'failure.png') }).catch(() => {}); }
  finally { await candidate?.close().catch(() => {}); await disconnect().catch(() => {}); if (!report.passed && injected) write(injected.role, injected.original);
    await fs.writeFile(path.join(output, 'report.json'), JSON.stringify(report, (_key, value) => typeof value === 'bigint' ? String(value) : value, 2)); await browser.close(); }
  console.log(JSON.stringify({ output, passed: report.passed, checks: report.checks, failure: report.failure }));
}
main().catch(error => { console.error(error); process.exitCode = 1; });
