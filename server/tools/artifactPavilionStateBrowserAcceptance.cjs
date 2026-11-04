// Current-natural-date artifact-pavilion mouse flow and genuine same-DB restart.
'use strict';
const assert = require('node:assert/strict'), fs = require('node:fs/promises'), path = require('node:path');
const { chromium, settings } = require('./browserRuntime.cjs');
async function main() {
  const rt = settings(), cold = process.argv.includes('--cold');
  assert.equal(rt.origin, 'http://127.0.0.1:20960'); assert.equal(process.env.WS_PORT, '20961'); assert.equal(process.env.OPEN_TIME, '0');
  assert.ok(rt.dbFile.split(path.sep).includes('artifact-pavilion-state'));
  const { Db } = await import('../src/db/db.ts'), { Repo } = await import('../src/db/repo.ts');
  const { Player } = await import('../src/game/player.ts'), { createHero } = await import('../src/game/modules/hero.ts');
  const { GameData } = await import('../src/data/configLoader.ts'), { pavilionTerm } = await import('../src/game/services/artifactPavilion.ts');
  const { RES_ATTR } = await import('../src/game/services/attrs.ts'), { decode, ByteReader } = await import('../src/net/codec.ts');
  const data = new GameData(path.join(__dirname, '../data/config'));
  const world = { deps: { data, config: { openTime: 0 } }, now: () => Math.floor(Date.now() / 1000) };
  const term = pavilionTerm(world); assert.ok(term); const ancient = term.config.show_item;
  const recv = JSON.parse(await fs.readFile(path.join(__dirname, '../data/protocol/recv.json'))), send = JSON.parse(await fs.readFile(path.join(__dirname, '../data/protocol/send.json')));
  const output = path.join(rt.outputRoot, 'artifact-pavilion-state-browser-' + Date.now()), fixtureFile = path.join(rt.outputRoot, 'fixture.json'); await fs.mkdir(output, { recursive: true });
  const dbCall = fn => { const db = new Db(rt.dbFile); try { return fn(new Repo(db), db); } finally { db.close(); } };
  const saved = cold ? JSON.parse(await fs.readFile(fixtureFile, 'utf8')) : undefined;
  const roles = saved?.roles ?? dbCall(repo => {
    assert.equal(repo.allRoles(1).length, 0); return ['normal', 'legacy', 'gold'].map((kind, i) => {
      const account = 'artifact_pavilion_state_' + Date.now() + '_' + i, a = repo.findOrCreateAccount({ account, zoneId: 1 });
      const p = new Player(repo, repo.createRole({ accountId: a.id, zoneId: 1, name: '宝阁保护' + i, lev: 180, career: 0, sex: 1, realm: 1, gold: 0 }));
      p.set('hero', { heroes: [createHero(105010, 1, 100, 6)], next_id: 2, max_num: 100, buy_count: 0 }); p.set('formation', { pos: { '1': 1 } });
      const state = { start: term.start, unique: term.id, total: kind === 'normal' ? 20 : 0, sinceAncient: 99,
        freeAt: kind === 'legacy' ? 0 : world.now() + 86400, claimed: [], metadata: { keep: kind } };
      if (kind !== 'legacy') Object.assign(state, { dailyDay: new Date((world.now() + 28800) * 1000).toISOString().slice(0, 10), dailyUsed: 0 });
      p.set('artifactPavilion', state); p.set('wallet', { res: { [RES_ATTR.gold]: 10000, [RES_ATTR.call_score_max]: 1000 } });
      p.set('bag', { items: kind === 'gold' ? [] : [{ id: 1000, base_id: 1000270, num: 30, bind: 0 }], next_id: 1001 }); assert.ok(p.flush(true)); return { account, rid: p.rid, kind };
    });
  });
  const state = role => dbCall(repo => Object.fromEntries(['hero', 'bag', 'wallet', 'artifactPavilion', 'artifact'].map(k => [k, repo.loadModule(role.rid, k, undefined)])));
  const row = role => dbCall((_repo, db) => db.get('SELECT data,updated_at FROM role_module WHERE rid=? AND module=?', role.rid, 'artifactPavilion'));
  const write = (role, value) => dbCall((_repo, db) => db.run('UPDATE role_module SET data=?,updated_at=? WHERE rid=? AND module=?', value.data, value.updated_at, role.rid, 'artifactPavilion'));
  const tokens = snapshot => snapshot.bag.items.filter(i => i.base_id === 1000270).reduce((n, i) => n + i.num, 0);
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
      assert.equal(new URL(ws.url()).port, '20961');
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
    assert.equal(reply.code, expected); if (!expected) { assert.match(reply.msg, /神器宝阁存档异常/); return; }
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
    await page.evaluate(() => { ViewMgr.gInst().closeExceptPointView({ [ViewConst.mainUpUi]: true }); SwingGiftCtrl.gInst().showSwingGiftMainUi(27); });
    await page.waitForFunction(() => { const v = ViewMgr.gInst().getViewByName(ViewConst.swingGiftMainUi)?.m_pageGroup?.[27]; return v?.info?.activity_id === 2503 && v.freeBtn1?.stage && v.onceBtn2?.stage; });
    await page.waitForTimeout(1000);
  }
  async function click(name) {
    const point = await page.evaluate(name => {
      const panel = ViewMgr.gInst().getViewByName(ViewConst.swingGiftMainUi)?.m_pageGroup?.[27];
      const button = name === 'paidConfirm' ? ViewMgr.gInst().getViewByName(ViewConst.recruitTipsUi).confirmBtn : panel[name === 'stageGroup' ? 'progressAwardGroup0' : name];
      const stage = button.stage, b = button.getTransformedBounds(stage), c = document.querySelector('canvas').getBoundingClientRect();
      const x = b.x + b.width / 2, y = b.y + b.height / 2; let hit = stage.$hitTest(x, y);
      while (hit && hit !== button) hit = hit.parent; if (hit !== button) throw Error('Original control obscured: ' + name);
      return { x: c.left + x * c.width / stage.stageWidth, y: c.top + y * c.height / stage.stageHeight };
    }, name); await page.mouse.click(point.x, point.y);
  }
  async function shot(name) { await page.screenshot({ path: path.join(output, name + '.png') }); }
  async function reward(name) {
    await until(async () => {
      const shown = await page.evaluate(() => { const v = ViewMgr.gInst().getViewByName(ViewConst.gALtRslt), b = ViewMgr.gInst().getViewByName(ViewConst.backpackGetAwardTipsUi);
        return { whole: !!(v?.visible && v.group?.scaleY === 1 && v.hero_bones?.isFinishLoaded && v.nameLab?.text),
          items: !!(b?.visible && b.group?.scaleY === 1 && b.itemList?.length > 0 && b.index === b.itemList.length && b.itemList.every(i => i.visible && i.nameLabel?.text && i.item?.visible && i.item.getChildByName('itemGroup')?.getChildByName('upGroup')?.getChildByName('iconImg')?.texture)) }; });
      if (shown.whole) { await page.waitForTimeout(1000); await shot(name + '-whole'); await page.evaluate(() => ViewMgr.gInst().getViewByName(ViewConst.gALtRslt).closeGetAwardUi()); return false; }
      return shown.items;
    }, 'Complete artifact model and every item icon');
    await page.waitForTimeout(1000); await shot(name); await page.evaluate(() => ViewMgr.gInst().getViewByName(ViewConst.backpackGetAwardTipsUi).closeGetAwardUi()); await page.waitForTimeout(500);
  }
  async function draw(expected, times = 10, name = 'original-ten-draw', paid = false) {
    if (expected) await open(); const start = report.packets.length, sent = report.requests.length; await click(times === 10 ? 'onceBtn2' : paid ? 'onceBtn1' : 'freeBtn1');
    if (paid) { await page.waitForFunction(() => ViewMgr.gInst().getViewByName(ViewConst.recruitTipsUi)?.confirmBtn?.stage); await page.waitForTimeout(300); await click('paidConfirm'); }
    const reply = await wait(start, 19072); assert.equal(reply.res, expected); assert.deepEqual(report.requests.slice(sent).find(p => p.cmd === 19072)?.data, { times });
    if (expected) await reward(name);
    else { assert.ok(!report.packets.slice(start).some(p => [12011, 17000, 17001, 17021, 20000, 20002, 12391].includes(p.cmd))); await page.waitForTimeout(500); }
    return reply;
  }
  async function claim(expected) {
    if (expected) await open(); const start = report.packets.length, sent = report.requests.length; await click('stageGroup'); const reply = await wait(start, 19073);
    assert.equal(reply.res, expected); assert.deepEqual(report.requests.slice(sent).find(p => p.cmd === 19073)?.data, { stage: 10 });
    if (expected) { const popup = await wait(start, 17021); assert.deepEqual(popup.list, [{ base_id: 1000270, num: 2 }]); await reward('native-stage10-two-tokens'); }
    else assert.ok(!report.packets.slice(start).some(p => [12011, 17000, 17001, 17021, 20000, 20002, 12391].includes(p.cmd)));
    return reply;
  }
  const count = (snapshot, id) => snapshot.bag.items.filter(i => i.base_id === id).reduce((n, i) => n + i.num, 0);
  const owned = (snapshot, id) => Math.max(snapshot.artifact?.owned?.[id] ?? 0, count(snapshot, id),
    Object.values(snapshot.artifact?.equips ?? {}).some(eq => eq.id === id) ? 1 : 0);
  function tenResult(role, before, reply) {
    const after = state(role); assert.equal(reply.item_list.length, 10); assert.deepEqual(after.hero, before.hero);
    assert.equal(tokens(after), tokens(before) - 10); assert.equal(after.wallet.res[RES_ATTR.gold], before.wallet.res[RES_ATTR.gold]);
    assert.equal(after.artifactPavilion.total, before.artifactPavilion.total + 10); assert.equal(after.artifactPavilion.dailyUsed, (before.artifactPavilion.dailyUsed ?? 0) + 10);
    assert.equal(after.artifactPavilion.freeAt, before.artifactPavilion.freeAt); assert.deepEqual(after.artifactPavilion.claimed, before.artifactPavilion.claimed);
    assert.deepEqual(after.artifactPavilion.metadata, before.artifactPavilion.metadata); assert.equal(reply.left_artifact_times, Math.max(1, 100 - after.artifactPavilion.sinceAncient));
    if (before.artifactPavilion.sinceAncient >= 99) {
      assert.deepEqual(reply.item_list[0], { base_id: ancient, quantity: 1 });
      assert.ok(owned(after, ancient) >= owned(before, ancient) + 1);
    }
    stoneResult(before, after, reply, 50000);
    return after;
  }

  function stoneResult(before, after, reply, extra) {
    const pool = reply.item_list.filter(i => i.base_id === 63).reduce((n, i) => n + i.quantity, 0);
    assert.equal(after.wallet.res[RES_ATTR.knife_stone] - (before.wallet.res[RES_ATTR.knife_stone] ?? 0), pool + extra);
  }
  try {
    const normal = roles[0], legacy = roles[1], gold = roles[2];
    if (cold) {
      injected = { role: normal, original: saved.original }; assert.equal(row(normal).data, saved.damaged); await login(normal, 0);
      assert.equal((await (await fetch(rt.origin + '/health')).json()).online, 0); assert.equal(row(normal).data, saved.damaged); await shot('cold-json-login-refused');
      write(normal, saved.original); injected = undefined; await login(normal); assert.deepEqual(state(normal), saved.states[normal.rid]);
      const before = state(normal), reply = await draw(1, 10, 'cold-repaired-native-pavilion-ten'); tenResult(normal, before, reply);
      const complete = state(normal); assert.equal((await ask(19073, { stage: 10 })).res, 0); assert.deepEqual(state(normal), complete);
      await login(legacy); assert.deepEqual(state(legacy), saved.states[legacy.rid]);
      await login(gold); assert.deepEqual(state(gold), saved.states[gold.rid]); await open(); await shot('cold-paid-owned-artifact-progress');
      report.checks.push('Real stopped-server same-DB restart refuses malformed JSON before binding; row repair restores owned artifacts,currencies,claims,pity and daily fields; native ten continues with exact50000 configured bonus,stage10 cannot repeat and free/paid whole artifacts remain owned');
    } else {
      await login(normal); await open(); const before = state(normal), original = row(normal), bad = JSON.stringify({ ...before.artifactPavilion, total: '20' });
      injected = { role: normal, original }; write(normal, { ...original, data: bad }); await claim(0);
      assert.deepEqual(state(normal), { ...before, artifactPavilion: JSON.parse(bad) }); await shot('warm-total-stage-refused');
      write(normal, original); await open(); write(normal, { ...original, data: bad }); await draw(0);
      assert.deepEqual(state(normal), { ...before, artifactPavilion: JSON.parse(bad) });
      const directory = await ask(19002); assert.equal(directory.activity_list.find(r => r.activity_id === term.activityId && r.entrance === term.entrance).status, 2);
      assert.deepEqual((await ask(12390)).stat_list.find(r => r.type === 11), { type: 11, today_num: 0, max: 0 });
      report.checks.push('Original stage10 and ten mouse controls refuse string total behind healthy cache without fees/awards/evidence loss; shared own entry closes and type11 emits0/0');
      candidate = await makePage(); await enter(candidate, normal, 0); await candidate.close(); candidate = undefined;
      assert.equal((await (await fetch(rt.origin + '/health')).json()).online, 1);
      assert.equal((await ask(11102, { content: JSON.stringify({ music: false, sound: true, rfScale: 1 }) })).res, 1); assert.equal(row(normal).data, bad);
      await disconnect(); assert.equal(row(normal).data, bad); write(normal, original); injected = undefined;
      report.checks.push('Actual takeover refuses before replacing owner; unrelated settings and actual socket cleanup preserve damaged SQL');
      await login(normal); assert.deepEqual(state(normal), before); await claim(1); const awarded = state(normal);
      assert.equal(tokens(awarded), tokens(before) + 2); assert.deepEqual(awarded.artifactPavilion.claimed, [10]);
      assert.equal((await ask(19073, { stage: 10 })).res, 0); assert.deepEqual(state(normal), awarded);
      const reply = await draw(1, 10, 'native-token-ten-hundredth-whole-and50000bonus'); tenResult(normal, awarded, reply);
      report.checks.push('Repair permits actual stage10 for exactly2 tickets once; native ten spends10 tickets,100th produces real owned designated whole artifact and all draws add exact configured50000 forge stones plus rolled pool');
      await login(legacy); const old = state(legacy), oldRow = row(legacy); await ask(19071, { activity_id: 2503 }); assert.deepEqual(row(legacy), oldRow);
      const freeReply = await draw(1, 1, 'legacy-no-day-free-whole-and5000bonus'), actual = state(legacy);
      assert.deepEqual(actual.hero, old.hero); assert.equal(tokens(actual), tokens(old)); assert.equal(actual.wallet.res[RES_ATTR.gold], old.wallet.res[RES_ATTR.gold]);
      assert.equal(actual.artifactPavilion.total, 1); assert.equal(actual.artifactPavilion.dailyUsed, 1);
      assert.ok(actual.artifactPavilion.freeAt > world.now()); assert.deepEqual(actual.artifactPavilion.metadata, old.artifactPavilion.metadata);
      assert.deepEqual(freeReply.item_list, [{ base_id: ancient, quantity: 1 }]); assert.equal(owned(actual, ancient), owned(old, ancient) + 1); stoneResult(old, actual, freeReply, 5000);
      report.checks.push('Legacy absent day fields remain read-only until real free mouse draw; no token/gold cost,whole designated artifact and exact5000 configured bonus,actual cooldown/day initialize and metadata stays');
      await login(gold); const paidBefore = state(gold); const paidReply = await draw(1, 1, 'native-paid220-whole-and5000bonus', true), paid = state(gold);
      assert.deepEqual(paidReply.item_list, [{ base_id: ancient, quantity: 1 }]); assert.equal(paid.wallet.res[RES_ATTR.gold], paidBefore.wallet.res[RES_ATTR.gold] - 220);
      stoneResult(paidBefore, paid, paidReply, 5000); assert.equal(owned(paid, ancient), owned(paidBefore, ancient) + 1); assert.equal(paid.artifactPavilion.sinceAncient, 0); assert.equal(paid.artifactPavilion.dailyUsed, 1);
      report.checks.push('Actual paid single and gold confirmation route to19072,cost exactly220,grant designated whole artifact and exact5000 configured bonus; complete special model and item reward render');
      await login(normal); await open(); const good = row(normal), damaged = '{"total":'; injected = { role: normal, original: good }; write(normal, { ...good, data: damaged });
      const stable = state(normal); await draw(0); assert.deepEqual(state(normal), stable); await disconnect(); assert.equal(row(normal).data, damaged);
      await fs.writeFile(fixtureFile, JSON.stringify({ roles, states: { [normal.rid]: { ...stable, artifactPavilion: JSON.parse(good.data) }, [legacy.rid]: state(legacy), [gold.rid]: state(gold) }, original: good, damaged }));
      report.checks.push('Malformed JSON refuses original ten and remains unchanged after real disconnect for genuine cold restart');
    }
    await disconnect(); assert.deepEqual(report.errors, []); assert.deepEqual(report.resources, []); assert.deepEqual(report.nativeErrors, []); report.passed = true;
  } catch (error) { report.failure = error.stack; process.exitCode = 1; await page?.screenshot({ path: path.join(output, 'failure.png') }).catch(() => {}); }
  finally { await candidate?.close().catch(() => {}); await disconnect().catch(() => {}); if (!report.passed && injected) write(injected.role, injected.original);
    await fs.writeFile(path.join(output, 'report.json'), JSON.stringify(report, (_key, value) => typeof value === 'bigint' ? String(value) : value, 2)); await browser.close(); }
  console.log(JSON.stringify({ output, passed: report.passed, checks: report.checks, failure: report.failure }));
}
main().catch(error => { console.error(error); process.exitCode = 1; });
