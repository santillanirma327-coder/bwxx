// Original tavern mouse draws, corrupted durable evidence, takeover refusal and genuine restart.
'use strict';
const assert = require('node:assert/strict'), fs = require('node:fs/promises'), path = require('node:path');
const { chromium, settings } = require('./browserRuntime.cjs');
async function main() {
  const rt = settings(), cold = process.argv.includes('--cold');
  assert.equal(rt.origin, 'http://127.0.0.1:20910'); assert.equal(process.env.WS_PORT, '20911');
  assert.ok(rt.dbFile.split(path.sep).includes('recruit-state'));
  const { Db } = await import('../src/db/db.ts'), { Repo } = await import('../src/db/repo.ts');
  const { Player } = await import('../src/game/player.ts'), { createHero } = await import('../src/game/modules/hero.ts');
  const { RES_ATTR } = await import('../src/game/services/attrs.ts'), { decode, ByteReader } = await import('../src/net/codec.ts');
  const recv = JSON.parse(await fs.readFile(path.join(__dirname, '../data/protocol/recv.json')));
  const send = JSON.parse(await fs.readFile(path.join(__dirname, '../data/protocol/send.json')));
  const output = path.join(rt.outputRoot, 'recruit-state-browser-' + Date.now()), fixtureFile = path.join(rt.outputRoot, 'fixture.json');
  await fs.mkdir(output, { recursive: true });
  const dbCall = action => { const db = new Db(rt.dbFile); try { return action(new Repo(db), db); } finally { db.close(); } };
  const saved = cold ? JSON.parse(await fs.readFile(fixtureFile, 'utf8')) : undefined;
  const roles = saved?.roles ?? dbCall(repo => {
    assert.equal(repo.allRoles(1).length, 0);
    return ['normal', 'legacy'].map((kind, i) => {
      const account = 'recruit_state_' + Date.now() + '_' + i, a = repo.findOrCreateAccount({ account, zoneId: 1 });
      const p = new Player(repo, repo.createRole({ accountId: a.id, zoneId: 1, name: '招募保护' + i, lev: 180, career: 0, sex: 1, realm: 1, gold: 0 }));
      p.set('hero', { heroes: [createHero(105010, 1, 100, 6)], next_id: 2, max_num: 100, buy_count: 0 });
      p.set('formation', { pos: { '1': 1 } });
      const future = Math.floor(Date.now() / 1000) + 86400;
      p.set('recruit', kind === 'legacy' ? { metadata: { keep: kind } }
        : { warFreeAt: future, famousFreeAt: future, pityCount: 29, warFirst: 1, metadata: { keep: kind } });
      p.set('wallet', { res: { [RES_ATTR.gold]: 1000, [RES_ATTR.call_score]: 0, [RES_ATTR.call_score_max]: 1000 } });
      p.set('bag', { items: [1000070, 1000080].map((base_id, j) => ({ id: 1000 + j, base_id, num: 30, bind: 0 })), next_id: 1002 });
      assert.ok(p.flush(true)); return { account, rid: p.rid, kind };
    });
  });
  const state = role => dbCall(repo => Object.fromEntries(['hero', 'bag', 'wallet', 'recruit'].map(k => [k, repo.loadModule(role.rid, k, undefined)])));
  const row = role => dbCall((_repo, db) => db.get('SELECT data,updated_at FROM role_module WHERE rid=? AND module=?', role.rid, 'recruit'));
  const write = (role, value) => dbCall((_repo, db) => db.run('UPDATE role_module SET data=?,updated_at=? WHERE rid=? AND module=?', value.data, value.updated_at, role.rid, 'recruit'));
  const count = (snapshot, id) => snapshot.bag.items.filter(i => i.base_id === id).reduce((n, i) => n + i.num, 0);
  const report = { cold, passed: false, checks: [], errors: [], resources: [], nativeErrors: [], packets: [], requests: [] };
  const browser = await chromium.launch({ headless: true, args: ['--disable-background-timer-throttling', '--disable-renderer-backgrounding'] });
  let page, candidate, injected;
  async function until(fn, message) { const end = Date.now() + 120000; while (Date.now() < end) { if (await fn()) return; await new Promise(r => setTimeout(r, 100)); } throw Error(message); }
  async function wait(start, cmd) { let packet; await until(() => !!(packet = report.packets.slice(start).find(p => p.cmd === cmd)), 'Missing response ' + cmd); return packet.data; }
  async function ask(cmd, args = {}) { const start = report.packets.length; await page.evaluate(({ cmd, args }) => NetMgr.gInst().sendMsg(cmd, args), { cmd, args }); return wait(start, cmd); }
  async function makePage() {
    const p = await browser.newPage({ viewport: { width: 900, height: 1000 } }); p.setDefaultTimeout(120000);
    p.on('pageerror', e => report.errors.push(String(e))); p.on('requestfailed', r => report.resources.push(r.url()));
    p.on('response', r => { if (r.status() >= 400) report.resources.push(r.url()); });
    p.on('websocket', ws => {
      assert.equal(new URL(ws.url()).port, '20911');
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
  async function tavern() {
    await page.evaluate(() => { RecruitCtrl.gInst().closeRecruitView(); ViewMgr.gInst().closeExceptPointView({ [ViewConst.mainUpUi]: true });
      RecruitCtrl.gInst().tiaoGuoEff = true; RecruitCtrl.gInst().showRecruitView(); });
    await page.waitForFunction(() => ViewMgr.gInst().getViewByName(ViewConst.recruitUi)?.tenBtn3?.stage); await page.waitForTimeout(1000);
  }
  async function draw(expected, type = 3, times = 10) {
    await tavern(); const start = report.packets.length, sent = report.requests.length;
    const point = await page.evaluate(({ type, times }) => {
      const v = ViewMgr.gInst().getViewByName(ViewConst.recruitUi), button = v[(times === 10 ? 'tenBtn' : 'freeBtn') + type], stage = button.stage;
      const b = button.getTransformedBounds(stage), canvas = document.querySelector('canvas').getBoundingClientRect();
      const x = b.x + b.width / 2, y = b.y + b.height / 2; let hit = stage.$hitTest(x, y);
      while (hit && hit !== button) hit = hit.parent; if (hit !== button) throw Error('Original draw button obscured');
      return { x: canvas.left + x * canvas.width / stage.stageWidth, y: canvas.top + y * canvas.height / stage.stageHeight };
    }, { type, times });
    await page.mouse.click(point.x, point.y); const reply = await wait(start, 30402); assert.equal(reply.res, expected);
    assert.deepEqual(report.requests.slice(sent).find(p => p.cmd === 30402)?.data, { type, times });
    if (expected) {
      await page.waitForFunction(count => {
        const v = ViewMgr.gInst().getViewByName(ViewConst.recruitEffectUi);
        return v?.confirmBtn?.visible && v.confirmBtn.stage && v.m_heroViews?.length === count && v.m_heroViews.every(view =>
          view.visible && !!view.getChildByName('itemGroup')?.getChildByName('upGroup')?.getChildByName('iconImg')?.texture);
      }, times);
      await page.waitForTimeout(1000);
    }
    else { assert.ok(!report.packets.slice(start).some(p => [12011, 17001, 20000, 20002, 30502].includes(p.cmd))); await page.waitForTimeout(800); }
    return reply;
  }
  async function shot(name) { await page.screenshot({ path: path.join(output, name + '.png') }); }
  function famousResult(role, before) {
    const after = state(role), fresh = after.hero.heroes.slice(before.hero.heroes.length);
    assert.equal(fresh.length, 10); assert.equal(after.hero.next_id, before.hero.next_id + 10);
    assert.deepEqual(fresh.map(h => h.id), Array.from({ length: 10 }, (_, i) => before.hero.next_id + i));
    assert.equal(new Set(after.hero.heroes.map(h => h.id)).size, after.hero.heroes.length);
    assert.equal(count(after, 1000080), count(before, 1000080) - 10); assert.equal(count(after, 1000070), count(before, 1000070));
    assert.equal(after.wallet.res[RES_ATTR.call_score], before.wallet.res[RES_ATTR.call_score] + 200);
    assert.equal(after.wallet.res[RES_ATTR.hero_exp], (before.wallet.res[RES_ATTR.hero_exp] ?? 0) + 50000);
    assert.equal(after.recruit.pityCount, fresh.reduce((n, h) => h.star >= 5 ? 0 : n + 1, before.recruit.pityCount ?? 0));
    assert.equal(after.recruit.famousFreeAt, before.recruit.famousFreeAt); assert.deepEqual(after.recruit.metadata, before.recruit.metadata);
    if (before.recruit.pityCount >= 29) assert.equal(fresh[0].star, 5); return after;
  }
  try {
    const normal = roles[0], legacy = roles[1];
    if (cold) {
      injected = { role: normal, original: saved.original }; assert.equal(row(normal).data, saved.damaged);
      await login(normal, 0); assert.equal((await (await fetch(rt.origin + '/health')).json()).online, 0); assert.equal(row(normal).data, saved.damaged);
      await shot('cold-damaged-login-refused'); write(normal, saved.original); injected = undefined;
      await login(normal); assert.deepEqual(state(normal), saved.states[normal.rid]); const before = state(normal); await draw(1); famousResult(normal, before);
      await shot('cold-repaired-original-ten-draw'); await login(legacy); assert.deepEqual(state(legacy), saved.states[legacy.rid]);
      assert.equal((await ask(30401)).init_left_times, 30); await shot('cold-legacy-optional-counters');
      report.checks.push('Actual stopped-server same-DB restart refuses damaged recruit before role binding; repair alone restores exact full state, original mouse ten-draw and precise fees/pity while optional legacy counters stay exact');
    } else {
      await login(normal); assert.equal((await ask(30401)).init_left_times, 1); await tavern(); const before = state(normal), original = row(normal);
      const bad = JSON.stringify({ ...before.recruit, pityCount: '29' }); injected = { role: normal, original }; write(normal, { ...original, data: bad });
      await draw(0); assert.equal(row(normal).data, bad); assert.deepEqual(state(normal), { ...before, recruit: JSON.parse(bad) }); await shot('warm-damaged-original-ten-refused');
      report.checks.push('Original famous mouse ten-draw refuses string pity hidden behind healthy online cache without tickets, score, heroes, cooldown or successful notifications');
      candidate = await makePage(); await enter(candidate, normal, 0); await candidate.close(); candidate = undefined;
      assert.equal((await (await fetch(rt.origin + '/health')).json()).online, 1);
      assert.equal((await ask(11102, { content: JSON.stringify({ music: false, sound: true, rfScale: 1 }) })).res, 1); assert.equal(row(normal).data, bad);
      await disconnect(); assert.equal(row(normal).data, bad); write(normal, original); injected = undefined;
      report.checks.push('Actual takeover refuses before replacing owner; successful unrelated settings and actual socket cleanup preserve damaged durable recruit evidence');
      await login(normal); assert.deepEqual(state(normal), before); await draw(1); famousResult(normal, before); await shot('repaired-original-pity-ten-draw');
      report.checks.push('Repairing only injected SQL permits original mouse retry: exactly ten famous tickets, ten unique heroes, first guaranteed five-star,200 score,50000 EXP and exact later-batch pity');
      await login(legacy); const old = state(legacy), oldRow = row(legacy); const info = await ask(30401);
      assert.equal(info.free_war, 1); assert.equal(info.free_famous, 1); assert.equal(info.init_left_times, 30); assert.deepEqual(row(legacy), oldRow);
      await draw(1, 1, 1); const actual = state(legacy); assert.equal(actual.hero.heroes.length, old.hero.heroes.length + 1);
      assert.equal(actual.hero.heroes.at(-1).base_id, 303010); assert.equal(count(actual, 1000070), count(old, 1000070));
      assert.equal(actual.recruit.warFirst, 1); assert.ok(actual.recruit.warFreeAt > 0); assert.equal(actual.recruit.pityCount, undefined);
      assert.equal(actual.recruit.famousFreeAt, undefined); assert.deepEqual(actual.recruit.metadata, old.recruit.metadata); await shot('legacy-missing-counters-original-free-draw');
      report.checks.push('Missing optional legacy counters show both original free buttons and30 pity without query writes; original first war free mouse draw grants303010 once with no tickets and preserves unrelated missing fields/metadata');
      await login(normal); const good = row(normal); injected = { role: normal, original: good }; const damaged = '{"pityCount":'; write(normal, { ...good, data: damaged });
      const stable = state(normal); await draw(0); assert.deepEqual(state(normal), stable); await disconnect(); assert.equal(row(normal).data, damaged);
      await fs.writeFile(fixtureFile, JSON.stringify({ roles, states: { [normal.rid]: { ...stable, recruit: JSON.parse(good.data) }, [legacy.rid]: state(legacy) }, original: good, damaged }));
      report.checks.push('Malformed raw JSON also refuses original mouse draw and survives owner cleanup; retained unchanged for the genuine server restart test');
    }
    await disconnect(); assert.deepEqual(report.errors, []); assert.deepEqual(report.resources, []); assert.deepEqual(report.nativeErrors, []); report.passed = true;
  } catch (error) { report.failure = error.stack; process.exitCode = 1; await page?.screenshot({ path: path.join(output, 'failure.png') }).catch(() => {}); }
  finally {
    await candidate?.close().catch(() => {}); await disconnect().catch(() => {}); if (!report.passed && injected) write(injected.role, injected.original);
    await fs.writeFile(path.join(output, 'report.json'), JSON.stringify(report, (_key, value) => typeof value === 'bigint' ? String(value) : value, 2)); await browser.close();
  }
  console.log(JSON.stringify({ output, passed: report.passed, checks: report.checks, failure: report.failure }));
}
main().catch(error => { console.error(error); process.exitCode = 1; });
