// Original tavern mouse draws, authoritative cursor protection, signed IDs and true restart.
'use strict';
const assert = require('node:assert/strict'), fs = require('node:fs/promises'), path = require('node:path');
const { chromium, settings } = require('./browserRuntime.cjs');
async function main() {
  const rt = settings(), cold = process.argv.includes('--cold'), MAX_ID = 0x7fffffff;
  assert.equal(rt.origin, 'http://127.0.0.1:20900'); assert.equal(process.env.WS_PORT, '20901');
  assert.ok(rt.dbFile.split(path.sep).includes('hero-sequence-state'));
  const { Db } = await import('../src/db/db.ts'), { Repo } = await import('../src/db/repo.ts');
  const { Player } = await import('../src/game/player.ts'), { createHero } = await import('../src/game/modules/hero.ts');
  const { RES_ATTR } = await import('../src/game/services/attrs.ts'), { decode, ByteReader } = await import('../src/net/codec.ts');
  const recv = JSON.parse(await fs.readFile(path.join(__dirname, '../data/protocol/recv.json')));
  const send = JSON.parse(await fs.readFile(path.join(__dirname, '../data/protocol/send.json')));
  const output = path.join(rt.outputRoot, 'hero-sequence-browser-' + Date.now()), fixtureFile = path.join(rt.outputRoot, 'fixture.json');
  await fs.mkdir(output, { recursive: true });
  const dbCall = action => { const db = new Db(rt.dbFile); try { return action(new Repo(db), db); } finally { db.close(); } };
  const saved = cold ? JSON.parse(await fs.readFile(fixtureFile, 'utf8')) : undefined;
  const roles = saved?.roles ?? dbCall(repo => {
    assert.equal(repo.allRoles(1).length, 0);
    return ['legacy', 'boundary', 'collision'].map((kind, i) => {
      const account = 'hero_seq_' + Date.now() + '_' + i, a = repo.findOrCreateAccount({ account, zoneId: 1 });
      const p = new Player(repo, repo.createRole({ accountId: a.id, zoneId: 1, name: '序号验证' + i, lev: 180, career: 0, sex: 1, realm: 1, gold: 0 }));
      p.set('hero', { heroes: [createHero(105010, 1, 100, 6)], next_id: kind === 'legacy' ? '2' : kind === 'boundary' ? MAX_ID - 9 : 1,
        max_num: 100, buy_count: 0, metadata: { keep: kind } });
      p.set('formation', { pos: { '1': 1 } });
      p.set('recruit', { warFreeAt: Math.floor(Date.now() / 1000) + 86400, famousFreeAt: Math.floor(Date.now() / 1000) + 86400, pityCount: 0, warFirst: 1 });
      p.set('wallet', { res: { [RES_ATTR.gold]: 1000, [RES_ATTR.call_score]: 0, [RES_ATTR.call_score_max]: 1000 }, metadata: { keep: kind } });
      p.set('bag', { items: [{ id: 1000, base_id: 1000070, num: 30, bind: 0 }], next_id: 1001 });
      assert.ok(p.flush(true)); return { account, rid: p.rid, kind };
    });
  });
  const state = role => dbCall(repo => Object.fromEntries(['hero', 'bag', 'wallet', 'recruit'].map(k => [k, repo.loadModule(role.rid, k, undefined)])));
  const row = role => dbCall((_repo, db) => db.get('SELECT data,updated_at FROM role_module WHERE rid=? AND module=?', role.rid, 'hero'));
  const write = (role, value) => dbCall((_repo, db) => db.run('UPDATE role_module SET data=?,updated_at=? WHERE rid=? AND module=?', value.data, value.updated_at, role.rid, 'hero'));
  const report = { cold, passed: false, checks: [], errors: [], resources: [], nativeErrors: [], packets: [], requests: [] };
  const browser = await chromium.launch({ headless: true, args: ['--disable-background-timer-throttling', '--disable-renderer-backgrounding'] });
  let page, injected;
  async function until(fn, message) { const end = Date.now() + 120000; while (Date.now() < end) { if (await fn()) return; await new Promise(r => setTimeout(r, 100)); } throw Error(message); }
  async function wait(start, cmd) { let packet; await until(() => !!(packet = report.packets.slice(start).find(p => p.cmd === cmd)), 'Missing response ' + cmd); return packet.data; }
  async function ask(cmd, args = {}) { const start = report.packets.length; await page.evaluate(({ cmd, args }) => NetMgr.gInst().sendMsg(cmd, args), { cmd, args }); return wait(start, cmd); }
  async function disconnect() {
    if (!page) return;
    report.nativeErrors.push(...await page.evaluate(() => globalThis.__sequenceErrors ?? []).catch(() => []));
    await page.close(); page = undefined; await until(async () => !(await (await fetch(rt.origin + '/health')).json()).online, 'Socket cleanup');
  }
  async function login(role) {
    await disconnect(); page = await browser.newPage({ viewport: { width: 900, height: 1000 } }); page.setDefaultTimeout(120000);
    page.on('pageerror', e => report.errors.push(String(e))); page.on('requestfailed', r => report.resources.push(r.url()));
    page.on('response', r => { if (r.status() >= 400) report.resources.push(r.url()); });
    page.on('websocket', ws => {
      assert.equal(new URL(ws.url()).port, '20901');
      for (const [event, schemas, target] of [['framereceived', recv, report.packets], ['framesent', send, report.requests]]) ws.on(event, f => {
        if (typeof f.payload === 'string') return;
        const b = Buffer.from(f.payload), cmd = b.readUInt16LE(4);
        if (schemas[cmd]) target.push({ cmd, data: decode(schemas[cmd], new ByteReader(b.subarray(6))) });
      });
    });
    await page.goto(rt.origin + '/index.html'); await page.waitForFunction(() => globalThis.LoginCtrl?.gLoginCtrl?.m_sltPoy);
    await page.evaluate(a => LoginCtrl.gInst().startLogin(a), role.account); await page.waitForFunction(() => !!LoginCtrl.gInst().m_curSelectServerData);
    const start = report.packets.length; await page.evaluate(() => LoginCtrl.gInst().connectServer()); assert.equal((await wait(start, 10006)).code, 1);
    await page.waitForFunction(() => !!RoleCtrl.gInst().getRoleInfo() && HangupCtrl.gInst().m_curStageId > 0);
    await page.evaluate(() => {
      globalThis.__sequenceErrors = []; const net = NetMgr.gInst(), original = net.dispatchEvent;
      net.dispatchEvent = function () { try { return original.apply(this, arguments); } catch (e) { __sequenceErrors.push(e.stack || String(e)); throw e; } };
    });
    await page.waitForTimeout(2500); await ask(11102, { content: JSON.stringify({ music: true, sound: true, rfScale: 1 }) });
  }
  async function tavern() {
    await page.evaluate(() => { RecruitCtrl.gInst().closeRecruitView(); ViewMgr.gInst().closeExceptPointView({ [ViewConst.mainUpUi]: true });
      RecruitCtrl.gInst().tiaoGuoEff = true; RecruitCtrl.gInst().showRecruitView(); });
    await page.waitForFunction(() => ViewMgr.gInst().getViewByName(ViewConst.recruitUi)?.tenBtn1?.stage);
    await page.waitForTimeout(1000);
  }
  async function draw(expected) {
    await tavern(); const start = report.packets.length, sent = report.requests.length;
    const point = await page.evaluate(() => {
      const button = ViewMgr.gInst().getViewByName(ViewConst.recruitUi).tenBtn1, stage = button.stage;
      const b = button.getTransformedBounds(stage), canvas = document.querySelector('canvas').getBoundingClientRect();
      const x = b.x + b.width / 2, y = b.y + b.height / 2; let hit = stage.$hitTest(x, y);
      while (hit && hit !== button) hit = hit.parent; if (hit !== button) throw Error('Original ten-draw button obscured');
      return { x: canvas.left + x * canvas.width / stage.stageWidth, y: canvas.top + y * canvas.height / stage.stageHeight };
    });
    await page.mouse.click(point.x, point.y); const reply = await wait(start, 30402);
    assert.equal(reply.res, expected); assert.deepEqual(report.requests.slice(sent).find(p => p.cmd === 30402)?.data, { type: 1, times: 10 });
    if (expected) {
      await page.waitForFunction(() => ViewMgr.gInst().getViewByName(ViewConst.recruitEffectUi)?.confirmBtn?.stage);
      await page.waitForTimeout(3500);
    } else await page.waitForTimeout(1000);
    return reply;
  }
  async function shot(name) { await page.screenshot({ path: path.join(output, name + '.png') }); }
  try {
    if (cold) {
      for (const role of roles) {
        await login(role); assert.deepEqual(state(role), saved.states[role.rid]);
        const list = await ask(20000); assert.deepEqual(list.list.map(h => h.id), state(role).hero.heroes.map(h => h.id));
        const before = state(role); await draw(role.kind === 'legacy' ? 1 : 0);
        if (role.kind === 'legacy') {
          assert.equal(state(role).hero.next_id, before.hero.next_id + 10); assert.equal(state(role).hero.heroes.length, before.hero.heroes.length + 10);
          assert.equal(state(role).bag.items[0].num, before.bag.items[0].num - 10);
        } else assert.deepEqual(state(role), before);
        await shot('cold-' + role.kind + '-original-draw');
      }
      report.checks.push('Genuine stopped-server same-DB restart preserves all three exact states and signed IDs; original mouse draw continues numeric legacy sequence and refuses exhausted/colliding sequences without payment');
    } else {
      const legacy = roles[0]; await login(legacy); const before = state(legacy); assert.equal(before.hero.next_id, '2');
      await draw(1); const after = state(legacy);
      assert.deepEqual(after.hero.heroes.map(h => h.id), Array.from({ length: 11 }, (_, i) => i + 1)); assert.equal(after.hero.next_id, 12);
      assert.equal(after.bag.items[0].num, before.bag.items[0].num - 10); assert.deepEqual(after.hero.metadata, before.hero.metadata);
      await shot('legacy-numeric-string-original-ten-draw');
      report.checks.push('Original tavern mouse ten-draw consumes exactly ten tickets, allocates IDs2..11 and normalizes string cursor only on successful durable commit');
      const original = row(legacy), bad = JSON.parse(original.data); bad.next_id = 1; injected = { role: legacy, original };
      write(legacy, { ...original, data: JSON.stringify(bad) }); const damaged = state(legacy);
      await draw(0); assert.deepEqual(state(legacy), damaged);
      await ask(11102, { content: JSON.stringify({ music: false, sound: true, rfScale: 1 }) }); assert.equal(row(legacy).data, JSON.stringify(bad));
      await shot('warm-sql-collision-original-refusal'); await disconnect(); assert.equal(row(legacy).data, JSON.stringify(bad)); write(legacy, original); injected = undefined;
      report.checks.push('Actual SQL collision behind healthy online cache refuses original paid draw and survives unrelated settings commit and owning-socket cleanup without overwriting evidence');
      const boundary = roles[1]; await login(boundary); const edgeBefore = state(boundary); await draw(1);
      const edge = state(boundary); assert.equal(edge.hero.next_id, MAX_ID + 1); assert.equal(edge.hero.heroes.at(-1).id, MAX_ID);
      assert.equal(edge.bag.items[0].num, edgeBefore.bag.items[0].num - 10);
      assert.deepEqual((await ask(20000)).list.map(h => h.id), edge.hero.heroes.map(h => h.id)); await draw(0); assert.deepEqual(state(boundary), edge);
      await shot('signed-int32-last-batch-then-exhausted'); report.checks.push('Original last ten signed-int32 hero IDs reach2147483647 exactly; next draw refuses and preserves all tickets, score, history and cursor2147483648');
      const collision = roles[2]; await login(collision); const old = state(collision); await draw(0); assert.deepEqual(state(collision), old);
      await shot('legacy-collision-readable-but-not-recruited'); report.checks.push('Existing colliding legacy cursor remains readable/login-compatible while actual mouse recruitment refuses before spending');
      await disconnect(); await fs.writeFile(fixtureFile, JSON.stringify({ roles, states: Object.fromEntries(roles.map(role => [role.rid, state(role)])) }));
    }
    await disconnect(); assert.deepEqual(report.errors, []); assert.deepEqual(report.resources, []); assert.deepEqual(report.nativeErrors, []); report.passed = true;
  } catch (error) { report.failure = error.stack; process.exitCode = 1; await page?.screenshot({ path: path.join(output, 'failure.png') }).catch(() => {}); }
  finally {
    await disconnect().catch(() => {}); if (injected) write(injected.role, injected.original);
    await fs.writeFile(path.join(output, 'report.json'), JSON.stringify(report, (_key, value) => typeof value === 'bigint' ? String(value) : value, 2)); await browser.close();
  }
  console.log(JSON.stringify({ output, passed: report.passed, checks: report.checks, failure: report.failure }));
}
main().catch(error => { console.error(error); process.exitCode = 1; });
