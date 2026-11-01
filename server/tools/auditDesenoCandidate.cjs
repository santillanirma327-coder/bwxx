'use strict';
// Inspect an exact isolated candidate. This script does not install or register it in the game server.
const fs = require('node:fs/promises'), path = require('node:path'), assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process'), { pathToFileURL } = require('node:url');
async function main() {
  const root = path.resolve(__dirname, '../..'), server = path.join(root, 'server'), ref = process.argv[2] ?? 'origin/dsh/merge-ours-20261028';
  assert.match(ref, /^[a-zA-Z0-9_./-]+$/); assert.ok(!ref.startsWith('-'));
  const git = args => execFileSync('git', args, { cwd: root, encoding: 'utf8', windowsHide: true });
  const revision = git(['rev-parse', '--verify', ref + '^{commit}']).trim();
  const output = path.join(server, 'data/runtime-verification/deseno-candidate-audit', 'audit-' + Date.now()); await fs.mkdir(output, { recursive: true });
  const parserFile = path.join(output, 'candidateRules.ts'), listFile = path.join(output, 'activityList.ts');
  const swing = git(['show', revision + ':server/src/game/modules/swingGift.ts']);
  const functions = ['splitDepth0', 'parseRules'].map(name => { const found = swing.match(new RegExp('(?:export )?function ' + name + '[\\s\\S]*?\\n}'))?.[0]; assert.ok(found); return found; });
  await fs.writeFile(parserFile, functions.join('\n\n') + '\n');
  for (const [source, target] of [['server/src/game/services/activityList.ts', listFile], ['server/src/game/modules/activity/deseno.ts', path.join(output, 'deseno.ts')]]) {
    const code = git(['show', revision + ':' + source]).replace(/(from\s+['"])(\.[^'"]+)(['"])/g, (_, a, b, c) =>
      a + pathToFileURL(b === '../../services/activityList.ts' ? listFile : b === '../swingGift.ts' ? parserFile : path.resolve(root, path.dirname(source), b)).href + c);
    await fs.writeFile(target, code);
  }
  const load = file => import(pathToFileURL(path.join(server, file)).href);
  const { DesenoActivityModule } = await import(pathToFileURL(path.join(output, 'deseno.ts')).href);
  const { Db } = await load('src/db/db.ts'), { Repo } = await load('src/db/repo.ts'), { Player } = await load('src/game/player.ts');
  const { GameData } = await load('src/data/configLoader.ts'), { WORLD_DEPS } = await load('tools/testEnv.ts');
  const { TravelModule } = await load('src/game/modules/travel.ts'), { QuickActivityModule } = await load('src/game/modules/activity/quick.ts');
  const { recordQuickBattle } = await load('src/game/services/quickActivity.ts'), { createHero } = await load('src/game/modules/hero.ts');
  const { RES_ATTR } = await load('src/game/services/attrs.ts');
  const data = new GameData(path.join(server, 'data/config')), candidate = new DesenoActivityModule(), findings = [], verified = [];
  const handlers = new Map(); candidate.register({ on: (cmd, fn) => { assert.ok(Number.isInteger(cmd) && !handlers.has(cmd)); handlers.set(cmd, fn); } });
  let serial = 0;
  function fixture() {
    const dbFile = path.join(output, 'case-' + ++serial + '.db'), db = new Db(dbFile), repo = new Repo(db), account = repo.findOrCreateAccount({ account: 'deseno-audit', zoneId: 1 });
    const p = new Player(repo, repo.createRole({ accountId: account.id, zoneId: 1, name: 'DesenoAudit', lev: 220, career: 1, sex: 1, realm: 1, gold: 0 }));
    p.set('wallet', { res: { [RES_ATTR.gold]: 10000, [RES_ATTR.travel]: 22000, [RES_ATTR.every_day_charge]: 100 } });
    p.set('bag', { next_id: 1001, items: [{ id: 1000, base_id: 53, num: 1000, bind: 1 }] });
    p.set('hero', { heroes: [createHero(105020, 1, 100, 5), createHero(201010, 2, 1, 1)], next_id: 3, max_num: 100, buy_count: 0 }); p.flush(true);
    const packets = [], world = { deps: { ...WORLD_DEPS(data), repo }, now: () => 1793551200,
      log: { info() {}, warn() {}, error() {} }, getOnline: () => undefined, forEachOnline() {}, invalidateRank() {}, modules: [] };
    const session = { player: p, world, send: (cmd, value) => packets.push({ cmd, value: structuredClone(value) }) };
    const invoke = (map, cmd, args = {}) => { packets.length = 0; assert.ok(map.has(cmd)); map.get(cmd)({ world, session, cmd, data: args }); return packets.find(v => v.cmd === cmd)?.value; };
    const call = (cmd, args) => invoke(handlers, cmd, args);
    const core = () => Object.fromEntries(['bag', 'wallet', 'deseno'].map(k => [k, repo.loadModule(p.rid, k, null)]));
    const raw = () => db.get('SELECT data,updated_at FROM role_module WHERE rid=? AND module=?', p.rid, 'deseno') ?? null;
    return { db, dbFile, repo, p, world, session, packets, invoke, call, core, raw };
  }
  const cases = async fn => { const f = fixture(); try { await fn(f); } finally { f.db.close(); } };
  const failSql = f => { let writes = 0; const save = f.repo.saveModule.bind(f.repo); f.repo.saveModule = (...args) => { save(...args); if (++writes === 1) throw Error('deseno-audit-after-first-sql'); }; assert.equal(f.p.flush(true), false); return writes; };
  const newConnectionRead = f => { const db = new Db(f.dbFile); try { const repo = new Repo(db); return Object.fromEntries(['bag', 'wallet', 'deseno'].map(k => [k, repo.loadModule(f.p.rid, k, null)])); } finally { db.close(); } };
  await cases(f => {
    const main = new Map(); new QuickActivityModule().register({ on: (cmd, fn) => main.set(cmd, fn) });
    const overlaps = [...handlers.keys()].filter(cmd => main.has(cmd)); assert.deepEqual(overlaps, []);
    f.p.commitMutation(() => recordQuickBattle(f.world, f.p));
    const original = f.invoke(main, 19043, { activity_id: 1301 }); assert.equal(original.times, 1);
    verified.push({ case: 'candidate-correctly-excludes-existing-quick-protocols', overlaps, mainCount: original.times, durableCounter: f.repo.loadModule(f.p.rid, 'quickActivity', null) });
  });
  await cases(f => {
    f.p.set('travel', { events: [{ id: 1, base_id: 100001, rare_id: 1, cond_ids: [1, 6], hero_ids: [], accept_time: 0, finish_time: 0, done: false }], seq: 2, freeUsed: 0, lastRefresh: 0, finished: [], day: '2026-11-02' }); f.p.flush(true);
    const main = new Map(); new TravelModule().register({ on: (cmd, fn) => main.set(cmd, fn) });
    const ack = f.invoke(main, 30202, { id: 1, hero_id_list: [{ id: 1 }, { id: 2 }] }); assert.equal(ack.res, 1);
    const panel = f.call(19046, { activity_id: 1401 }); assert.equal(panel.times, 0);
    const durable = f.repo.loadModule(f.p.rid, 'travel', null); assert.ok(durable.events[0].finish_time > durable.events[0].accept_time); assert.equal(durable.accepted, undefined);
    findings.push({ case: 'actual-main-travel-dispatch-not-counted', dispatchRes: ack.res, candidateTimes: panel.times, durableDispatch: durable.events[0], candidateFieldPresent: Object.hasOwn(durable, 'accepted') });
  });
  await cases(f => {
    // Seed the existing progress/count fields to isolate lazy SQL loading from gameplay rule questions.
    f.p.set('adv', { bestLayer: 12 }); f.p.set('welfare', { giftBought: { 41: 2 } }); f.p.flush(true);
    f.session.player = new Player(f.repo, f.p.row);
    const cold = f.call(19068, { activity_id: 2401 }), coldGift = f.call(19026);
    f.session.player.read('adv'); f.session.player.read('welfare');
    const warm = f.call(19068, { activity_id: 2401 }), warmGift = f.call(19026);
    assert.equal(cold.times, 0); assert.equal(warm.times, 12); assert.equal(coldGift.buy_list.find(r => r.shop_id === 41).num, 0); assert.equal(warmGift.buy_list.find(r => r.shop_id === 41).num, 2);
    findings.push({ case: 'durable-adv-and-gift-counts-require-warm-cache', seededFields: { bestLayer: 12, gift41: 2 }, cold: { times: cold.times, bought: 0 }, warm: { times: warm.times, bought: 2 } });
  });
  await cases(f => {
    const before = f.p.dirtyCount, reply = f.call(19024, { activity_id: 7 }); assert.ok(reply.buy_list); assert.ok(f.p.dirtyCount > before); assert.equal(f.raw(), null);
    findings.push({ case: 'exchange-panel-creates-default', dirtyBefore: before, dirtyAfter: f.p.dirtyCount });
  });
  await cases(f => {
    const before = f.p.dirtyCount, ack = f.call(19025, { activity_id: 7, shop_id: 999999, num: 1 }); assert.equal(ack.res, 0); assert.ok(f.p.dirtyCount > before); assert.equal(f.raw(), null);
    findings.push({ case: 'rejected-exchange-creates-pending-default', ack, dirtyBefore: before, dirtyAfter: f.p.dirtyCount });
  });
  await cases(f => {
    f.call(19024, { activity_id: 7 }); f.p.flush(true); const before = f.core(), ack = f.call(19025, { activity_id: 7, shop_id: 100001, num: 1 });
    assert.equal(ack.res, 1); assert.deepEqual(f.core(), before); const writes = failSql(f); assert.deepEqual(newConnectionRead(f), before);
    findings.push({ case: 'exchange-success-before-material-reward-and-marker-save', ack, writes, packetOrder: f.packets.map(p => p.cmd) });
  });
  await cases(f => {
    f.call(19028, { activity_id: 6 }); f.p.flush(true); const before = f.core(), ack = f.call(19030, { activity_id: 6, task_id: 100001 });
    assert.equal(ack.res, 1); assert.deepEqual(f.core(), before); const writes = failSql(f); assert.deepEqual(newConnectionRead(f), before);
    findings.push({ case: 'charge-claim-success-before-reward-and-marker-save', ack, writes, packetOrder: f.packets.map(p => p.cmd) });
  });
  await cases(f => {
    f.repo.saveModule(f.p.rid, 'deseno', { bought: {}, accClaimed: {}, tierClaimed: {}, times: {} });
    f.db.run('UPDATE role_module SET data=? WHERE rid=? AND module=?', '{broken', f.p.rid, 'deseno');
    const old = f.raw(); f.session.player = new Player(f.repo, f.p.row); f.call(19024, { activity_id: 7 }); assert.equal(f.session.player.flush(true), true); assert.notEqual(f.raw().data, old.data);
    findings.push({ case: 'query-overwrites-unreadable-existing-deseno', before: old, after: f.raw() });
  });
  const report = { revision, baseline: git(['rev-parse', 'HEAD']).trim(), output, dependencyAdaptation: 'Exact deseno/activityList snapshots, exact splitDepth0/parseRules extracted from the same candidate swingGift; only imports rewritten, other dependencies use main', cases: serial, findings, verified, passed: true };
  await fs.writeFile(path.join(output, 'report.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify({ revision, output, passed: true, cases: serial, findings: findings.map(f => f.case), verified: verified.map(v => v.case) }));
}
main().catch(error => { console.error(error); process.exitCode = 1; });
