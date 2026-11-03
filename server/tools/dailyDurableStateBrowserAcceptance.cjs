'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { chromium, settings } = require('./browserRuntime.cjs');

async function main() {
  const rt = settings(), cold = process.argv.includes('--cold'), queryAudit = process.env.DAILY_QUERY_AUDIT === '1';
  const ports = queryAudit ? [20590, 20591] : [20580, 20581];
  assert.equal(rt.origin, 'http://127.0.0.1:' + ports[0]); assert.equal(process.env.WS_PORT, String(ports[1]));
  assert.ok(rt.dbFile.split(path.sep).includes(queryAudit ? 'daily-query-isolation' : 'daily-durable-state'));
  const { Db } = await import('../src/db/db.ts'), { Repo } = await import('../src/db/repo.ts');
  const { Player } = await import('../src/game/player.ts'), { GameData } = await import('../src/data/configLoader.ts');
  const { createHero } = await import('../src/game/modules/hero.ts');
  const { getRechargeSave } = await import('../src/game/services/rechargeState.ts');
  const { decode, ByteReader } = await import('../src/net/codec.ts');
  const data = new GameData(path.join(__dirname, '../data/config'));
  const recv = JSON.parse(await fs.readFile(path.join(__dirname, '../data/protocol/recv.json')));
  const send = JSON.parse(await fs.readFile(path.join(__dirname, '../data/protocol/send.json')));
  const output = path.join(rt.outputRoot, 'daily-durable-browser-' + Date.now()); await fs.mkdir(output, { recursive: true });
  const dbCall = fn => { const db = new Db(rt.dbFile); try { return fn(new Repo(db), db); } finally { db.close(); } };
  const fixtureFile = path.join(rt.outputRoot, 'fixture.json');
  const fixture = cold ? JSON.parse(await fs.readFile(fixtureFile)) : dbCall(repo => {
    assert.equal(repo.allRoles(1).length, 0);
    const account = 'daily_durable_' + Date.now(), a = repo.findOrCreateAccount({ account, zoneId: 1 });
    const p = new Player(repo, repo.createRole({ accountId: a.id, zoneId: 1, name: '日常存档验收', lev: 180, career: 0, sex: 1, realm: 1, gold: 0 }));
    p.set('hero', { heroes: [createHero(105010, 1, 1, 1)], next_id: 2, max_num: 100, buy_count: 0 });
    p.set('formation', { pos: { 1: 1 } }); p.set('wallet', { res: {}, metadata: { keep: 'daily-wallet' } });
    p.set('bag', { items: [], next_id: 1000, metadata: { keep: 'daily-bag' } });
    p.set('recharge', { ...getRechargeSave(p), metadata: { keep: 'daily-paid' } });
    p.set('dailyTask', { day: new Date(Date.now() + 28800000).toISOString().slice(0, 10),
      tasks: Object.fromEntries(data.records('daily_task_data', 'daily_task').map(r => [r.task_id, { progress: r.value, status: r.task_id === 10 ? (queryAudit ? 0 : 1) : 2 }])),
      boxes: [], metadata: { keep: 'daily-claims' } });
    const tiers = data.records('welfare_data', '4');
    p.set('olGift', { loginTime: Math.floor(Date.now() / 1000), lastTick: Math.floor(Date.now() / 1000), onlineTime: tiers.reduce((n, r) => n + r.ol_time, 0), claimed: tiers.map(r => r.id), version: 2 });
    assert.ok(p.flush(true)); return { account, rid: p.rid };
  });
  const state = () => dbCall(repo => Object.fromEntries(['dailyTask', 'wallet', 'bag', 'recharge'].map(k => [k, repo.loadModule(fixture.rid, k, undefined)])));
  const record = key => dbCall((_repo, db) => db.get('SELECT data,updated_at FROM role_module WHERE rid=? AND module=?', fixture.rid, key));
  const write = value => dbCall((_repo, db) => db.run('UPDATE role_module SET data=?,updated_at=? WHERE rid=? AND module=?', value.data, value.updated_at, fixture.rid, 'dailyTask'));
  const report = { cold, passed: false, checks: [], errors: [], nativeErrors: [], resources: [], packets: [], requests: [] };
  const browser = await chromium.launch({ headless: true }); let page, candidate, injected;
  async function until(check, message, timeout = 120000) {
    const deadline = Date.now() + timeout;
    while (Date.now() < deadline) { if (await check()) return; await new Promise(resolve => setTimeout(resolve, 100)); }
    throw Error(message);
  }
  async function wait(start, cmd) { let row; await until(() => !!(row = report.packets.slice(start).find(r => r.cmd === cmd)), 'Missing ' + cmd); return row.data; }
  async function ask(cmd, args = {}) {
    const start = report.packets.length; await page.evaluate(({ cmd, args }) => NetMgr.gInst().sendMsg(cmd, args), { cmd, args }); return wait(start, cmd);
  }
  async function createPage() {
    const tab = await browser.newPage({ viewport: { width: 900, height: 1000 } }); tab.setDefaultTimeout(120000);
    tab.on('pageerror', e => report.errors.push(e.stack || String(e)));
    tab.on('requestfailed', r => report.resources.push(r.url())); tab.on('response', r => { if (r.status() >= 400) report.resources.push(r.url()); });
    tab.on('websocket', ws => {
      assert.equal(new URL(ws.url()).port, String(ports[1]));
      for (const [event, schemas, target] of [['framereceived', recv, report.packets], ['framesent', send, report.requests]]) ws.on(event, frame => {
        if (typeof frame.payload === 'string') return;
        const b = Buffer.from(frame.payload), cmd = b.readUInt16LE(4);
        if (schemas[cmd]) target.push({ cmd, data: decode(schemas[cmd], new ByteReader(b.subarray(6))) });
      });
    });
    await tab.goto(rt.origin + '/index.html'); await tab.waitForFunction(() => globalThis.LoginCtrl?.gLoginCtrl?.m_sltPoy);
    await tab.evaluate(account => LoginCtrl.gInst().startLogin(account), fixture.account);
    await tab.waitForFunction(() => !!LoginCtrl.gInst().m_curSelectServerData); return tab;
  }
  async function login() {
    page = await createPage(); await page.evaluate(() => LoginCtrl.gInst().connectServer());
    await page.waitForFunction(() => !!RoleCtrl.gInst().getRoleInfo() && AcvCtrl.gInst().taskDt?.length === 16);
    await page.evaluate(() => {
      globalThis.__dailyStateErrors = []; const n = NetMgr.gInst(), dispatch = n.dispatchEvent;
      n.dispatchEvent = function() { try { return dispatch.apply(this, arguments); } catch (e) { __dailyStateErrors.push(e.stack || String(e)); throw e; } };
    }); await page.waitForTimeout(3000);
  }
  async function disconnect() {
    if (!page) return; report.nativeErrors.push(...await page.evaluate(() => __dailyStateErrors));
    await page.close(); page = undefined;
    await until(async () => (await (await fetch(rt.origin + '/health')).json()).online === 0, 'Socket cleanup');
  }
  async function open() {
    await page.evaluate(() => { ViewMgr.gInst().closeExceptPointView({ [ViewConst.mainUpUi]: true }); AcvCtrl.gInst().openAcvAct(0); });
    await page.waitForFunction(() => ViewMgr.gInst().getViewByName(ViewConst.achieveActUi)?.m_pageGroup?.[0]?.itemCltn?.length === 16);
    await page.waitForTimeout(700);
  }
  async function click(kind, id) {
    const point = await page.evaluate(({ kind, id }) => {
      const v = ViewMgr.gInst().getViewByName(ViewConst.achieveActUi).m_pageGroup[0]; let button;
      if (kind === 'task') { v.itemList.validateNow(); button = v.itemList.getVirtualElementAt(v.itemCltn.source.findIndex(r => r.taskId === id)).cp3; assertVisible(); }
      else button = v.upGroup.getChildByName('boxGroup' + (id - 1));
      function assertVisible() { if (!button?.visible) throw Error('Original task button is not visible'); }
      const b = button.getTransformedBounds(button.stage), c = document.querySelector('canvas').getBoundingClientRect();
      return { x: c.left + (b.x + b.width / 2) * c.width / button.stage.stageWidth, y: c.top + (b.y + b.height / 2) * c.height / button.stage.stageHeight };
    }, { kind, id }); await page.mouse.click(point.x, point.y);
  }
  async function shot(name) { await page.waitForTimeout(800); await page.screenshot({ path: path.join(output, name + '.png') }); }
  async function claim(kind, id, success) {
    await open(); const cmd = kind === 'task' ? 30503 : 30504, args = kind === 'task' ? { task_id: id } : { index: id };
    const before = state(), start = report.packets.length, requests = report.requests.length;
    await click(kind, id); assert.equal((await wait(start, cmd)).res, success);
    assert.deepEqual(report.requests.slice(requests).find(r => r.cmd === cmd)?.data, args);
    if (!success) { assert.deepEqual(state(), before); assert.ok(!report.packets.slice(start).some(r => [17021, 12011].includes(r.cmd))); return; }
    const row = data.record('daily_task_data', kind === 'task' ? 'daily_task' : 'task_preview', id);
    const list = Object.values(row.award).map(d => ({ base_id: d.base_id, num: d.num })), popup = await wait(start, 17021);
    assert.deepEqual([...popup.list].sort((a, b) => a.base_id - b.base_id), [...list].sort((a, b) => a.base_id - b.base_id));
    await page.waitForFunction(list => { const v = ViewMgr.gInst().getViewByName(ViewConst.backpackGetAwardTipsUi); return v?.visible && v.index === list.length && v.itemList.every(i => i.visible); }, list);
    await page.waitForTimeout(1500); await shot(kind + '-' + id + '-complete-original-reward');
  }
  try {
    if (cold) { injected = record('dailyTask'); write({ ...injected, data: '{broken' }); }
    await login();
    if (queryAudit && !cold) {
      await ask(11102, { content: JSON.stringify({ music: true, sound: true, rfScale: 1 }) });
      const before = state(), original = record('dailyTask'); assert.equal(before.dailyTask.tasks['10'].status, 0);
      for (let i = 0; i < 8; i++) {
        const panel = await ask(30501); assert.equal(panel.task_list.find(r => r.task_id === 10).status, 1); assert.equal(panel.active, 100);
        assert.deepEqual(record('dailyTask'), original); assert.deepEqual(state(), before);
      }
      assert.equal((await ask(30503, { task_id: 999 })).res, 0); assert.equal((await ask(30504, { index: 99 })).res, 0);
      await open(); await shot('healthy-query-projects-ready-with-original-status-zero');
      await page.waitForTimeout(26000); assert.deepEqual(record('dailyTask'), original); assert.deepEqual(state(), before);
      report.checks.push('Original 30501 projects completed task10 as claimable while SQL status stays zero; eight queries, original panel, two refused requests and 26 real timer seconds leave the full daily/economic ledger exact');
    }
    if (cold) {
      assert.equal(record('dailyTask').data, '{broken'); assert.equal((await ask(30501)).active, 0);
      assert.equal((await ask(30503, { task_id: 10 })).res, 0); assert.equal((await ask(30504, { index: 1 })).res, 0);
      await open(); await shot('actual-cold-damaged-record-disabled'); assert.equal(record('dailyTask').data, '{broken');
      write(injected); injected = undefined; await ask(30501);
      assert.deepEqual(state(), fixture.state);
      assert.equal((await ask(30503, { task_id: 10 })).res, 0); assert.equal((await ask(30504, { index: 1 })).res, 0);
      await open(); await shot('actual-restart-repaired-claims');
      report.checks.push('True same-database restart preserves damaged raw SQL through login/query/claims, and repair restores exact claims, balances and metadata without duplicates');
    } else {
      await ask(11102, { content: JSON.stringify({ music: true, sound: true, rfScale: 1 }) }); const before = state(), original = record('dailyTask');
      injected = original; write({ ...original, data: '{broken' });
      await claim('task', 10, 0); await claim('box', 1, 0);
      const panel = await ask(30501); assert.equal(panel.active, 0); assert.ok(panel.task_list.every(r => r.status === 0));
      await open(); await shot('damaged-record-original-panel-disabled');
      report.checks.push('Two original mouse claim buttons refuse warm damaged SQL without awards or marker changes; query displays disabled original tasks and boxes');
      candidate = await createPage(); const start = report.packets.length; await candidate.evaluate(() => LoginCtrl.gInst().connectServer());
      assert.equal((await wait(start, 10006)).code, 0); await candidate.close(); candidate = undefined;
      // The original client can save preferences during initial entry. Snapshot
      // after takeover has actually dirtied daily state, before the tested refusal.
      const settings = record('systemSettings');
      await page.waitForTimeout(26000); assert.equal(record('dailyTask').data, '{broken');
      assert.equal((await ask(11102, { content: JSON.stringify({ dailyStateProbe: 1 }) })).res, 0);
      assert.deepEqual(record('systemSettings'), settings); assert.equal(record('dailyTask').data, '{broken');
      report.checks.push('Actual takeover saveAll, 26 real timer seconds and an unrelated settings transaction all preserve damaged SQL and pending state');
      await disconnect(); await new Promise(resolve => setTimeout(resolve, 12000)); assert.equal(record('dailyTask').data, '{broken');
      write(original); injected = undefined;
      await until(() => record('dailyTask').updated_at > original.updated_at, 'Offline pending did not retry after repair', 30000);
      assert.deepEqual(state(), before);
      report.checks.push('Real socket close and twelve offline seconds retain damage; restoring only the injected row permits exact offline pending retry');
      await login(); await ask(30501); await claim('task', 10, 1); await claim('box', 1, 1);
      const awarded = state(); assert.equal(awarded.wallet.res['-2'], (before.wallet.res['-2'] || 0) + 50000);
      assert.equal(awarded.wallet.res['-3'], (before.wallet.res['-3'] || 0) + 20);
      assert.deepEqual(awarded.recharge, before.recharge); assert.deepEqual(awarded.bag, before.bag);
      assert.equal(awarded.dailyTask.tasks['10'].status, 2); assert.deepEqual(awarded.dailyTask.boxes, [0]);
      assert.deepEqual(awarded.dailyTask.metadata, before.dailyTask.metadata);
      assert.equal((await ask(30503, { task_id: 10 })).res, 0); assert.equal((await ask(30504, { index: 1 })).res, 0);
      report.checks.push('Original mouse retries grant complete task10 and box1 awards exactly once: 50000 coins and 20 gold; item inventory, paid state and metadata remain exact');
      await disconnect(); await login(); await ask(30501); assert.deepEqual(state(), awarded); await open(); await shot('normal-reentry-exact-claims');
      await disconnect(); await fs.writeFile(fixtureFile, JSON.stringify({ ...fixture, state: state() }));
      report.checks.push('Normal relogin restores exact claimed tasks, boxes, wallet and metadata');
    }
    if (page) report.nativeErrors.push(...await page.evaluate(() => __dailyStateErrors));
    assert.deepEqual(report.errors, []); assert.deepEqual(report.nativeErrors, []); assert.deepEqual(report.resources, []); report.passed = true;
  } catch (error) { report.failure = error.stack || String(error); process.exitCode = 1; await page?.screenshot({ path: path.join(output, 'failure.png') }).catch(() => {}); }
  finally {
    if (injected) write(injected); await candidate?.close().catch(() => {});
    try { await fs.writeFile(path.join(output, 'report.json'), JSON.stringify(report, (_key, value) => typeof value === 'bigint' ? String(value) : value, 2)); }
    finally { await browser.close(); }
  }
  console.log(JSON.stringify({ output, passed: report.passed, checks: report.checks, failure: report.failure }));
}
main().catch(error => { console.error(error); process.exitCode = 1; });
