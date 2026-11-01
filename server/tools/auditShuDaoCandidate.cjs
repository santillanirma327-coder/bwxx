'use strict';
// Read exact collaborator snapshots into ignored isolation; never register them in production.
const fs = require('node:fs/promises'), path = require('node:path'), assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process'), { pathToFileURL } = require('node:url');
async function main() {
  const root = path.resolve(__dirname, '../..'), server = path.join(root, 'server');
  const ref = process.argv[2] ?? 'origin/dsh/merge-ours-20261028';
  assert.match(ref, /^[a-zA-Z0-9_./-]+$/); assert.ok(!ref.startsWith('-'));
  const git = args => execFileSync('git', args, { cwd: root, encoding: 'utf8', windowsHide: true });
  const revision = git(['rev-parse', '--verify', ref + '^{commit}']).trim();
  const output = path.join(server, 'data/runtime-verification/shudao-candidate-audit', 'audit-' + Date.now());
  await fs.mkdir(output, { recursive: true });
  const listFile = path.join(output, 'activityList.ts');
  for (const [source, target] of [['server/src/game/services/activityList.ts', listFile], ['server/src/game/modules/activity/shuDao.ts', path.join(output, 'shuDao.ts')]]) {
    const code = git(['show', revision + ':' + source]).replace(/(from\s+['"])(\.[^'"]+)(['"])/g,
      (_, a, b, c) => a + pathToFileURL(b === '../../services/activityList.ts' ? listFile : path.resolve(root, path.dirname(source), b)).href + c);
    await fs.writeFile(target, code);
  }
  const load = file => import(pathToFileURL(path.join(server, file)).href);
  const { ShuDaoModule } = await import(pathToFileURL(path.join(output, 'shuDao.ts')).href);
  const { Db } = await load('src/db/db.ts'), { Repo } = await load('src/db/repo.ts'), { Player } = await load('src/game/player.ts');
  const { GameData } = await load('src/data/configLoader.ts'), { WORLD_DEPS } = await load('tools/testEnv.ts');
  const data = new GameData(path.join(server, 'data/config')), handlers = new Map(), findings = [];
  new ShuDaoModule().register({ on: (cmd, fn) => { assert.ok(Number.isInteger(cmd) && !handlers.has(cmd)); handlers.set(cmd, fn); } });
  let serial = 0;
  function fixture() {
    const dbFile = path.join(output, 'case-' + ++serial + '.db'), db = new Db(dbFile), repo = new Repo(db);
    const account = repo.findOrCreateAccount({ account: 'shudao-audit', zoneId: 1 });
    const p = new Player(repo, repo.createRole({ accountId: account.id, zoneId: 1, name: 'ShuAudit', lev: 220, career: 1, sex: 1, realm: 1, gold: 0 }));
    p.set('bag', { next_id: 1001, items: [{ id: 1000, base_id: 1000660, num: 100, bind: 1 }] });
    p.set('wallet', { res: { '-3': 10000 } }); p.flush(true);
    let now = 1793520000;
    const packets = [], world = { deps: { ...WORLD_DEPS(data), repo }, now: () => now,
      log: { info() {}, warn() {}, error() {} }, invalidateRank() {}, broadcast() {}, modules: [] };
    const session = { player: p, world, send: (cmd, value) => packets.push({ cmd, value: structuredClone(value) }) };
    const call = (cmd, args = {}) => { packets.length = 0; assert.ok(handlers.has(cmd)); handlers.get(cmd)({ world, session, cmd, data: args, reply: session.send }); return packets.find(packet => packet.cmd === cmd)?.value; };
    const core = () => Object.fromEntries(['bag', 'wallet', 'shudao'].map(k => [k, repo.loadModule(p.rid, k, null)]));
    const raw = () => db.get('SELECT data,updated_at FROM role_module WHERE rid=? AND module=?', p.rid, 'shudao') ?? null;
    return { dbFile, db, repo, p, packets, session, call, core, raw, advance: seconds => { now += seconds; } };
  }
  const cases = async fn => { const f = fixture(); try { await fn(f); } finally { f.db.close(); } };
  const panel = f => f.call(19221, { activity_id: 3501 });
  const activate = f => { const p = panel(f), id = p.option_list.find(o => o.option_left > 0).id;
    assert.equal(f.call(19223, { selected_wish: [{ pos: 0, id }] }).res, 1);
    assert.equal(f.call(19223, { selected_wish: [1, 2, 3, 4].map(pos => ({ pos, id })) }).res, 1); return p; };
  const failureAfterSql = f => { let writes = 0; const save = f.repo.saveModule.bind(f.repo);
    f.repo.saveModule = (...args) => { save(...args); if (++writes === 1) throw Error('shudao-audit-after-first-sql'); };
    const flushed = f.p.flush(true); assert.equal(flushed, false); return { flushed, writes }; };
  const freshConnectionRead = f => { const db = new Db(f.dbFile); try { const repo = new Repo(db); return Object.fromEntries(['bag', 'wallet', 'shudao'].map(k => [k, repo.loadModule(f.p.rid, k, null)])); } finally { db.close(); } };
  await cases(f => {
    const before = { dirty: f.p.dirtyCount, raw: f.raw() }, response = panel(f);
    assert.equal(before.dirty, 0); assert.ok(f.p.dirtyCount > 0); assert.equal(response.status, 1); assert.equal(f.raw(), null);
    findings.push({ case: 'panel-creates-pending-default', before, after: { dirty: f.p.dirtyCount, raw: f.raw() }, uid: response.unique_id });
    f.p.flush(true); const old = f.raw();
    const stats = f.call(19226, { layer_lower: 1, layer_upper: 27 });
    const cachedLayers = Object.keys(f.p.read('shudao').periods[String(response.unique_id)].layers);
    assert.equal(f.p.dirtyCount, 0); assert.ok(cachedLayers.length > 1); f.p.flush(true); assert.deepEqual(f.raw(), old);
    findings.push({ case: 'stats-mutates-clean-cache-with-unmarked-layer-defaults', rows: stats.stats_list.length, cachedLayers, durableLayers: Object.keys(f.core().shudao.periods[String(response.unique_id)].layers), dirty: f.p.dirtyCount });
  });
  await cases(f => {
    panel(f); f.p.flush(true); const before = f.core(), id = panel(f).option_list.find(o => o.option_left > 0).id;
    const ack = f.call(19223, { selected_wish: [{ pos: 0, id }] }); assert.equal(ack.res, 1); assert.deepEqual(f.core(), before);
    const failure = failureAfterSql(f); assert.deepEqual(freshConnectionRead(f), before);
    findings.push({ case: 'wish-ack-before-save-and-lost-after-sql-failure', ack: { res: ack.res, selected_wish: ack.selected_wish }, ...failure, cold: freshConnectionRead(f).shudao });
  });
  await cases(f => {
    panel(f); f.p.flush(true); const before = f.core(), ack = f.call(19227, { num: 1 });
    assert.equal(ack.res, 1); assert.deepEqual(f.core(), before); assert.equal(f.p.read('wallet').res['-3'], 9800);
    assert.equal(f.p.read('bag').items.find(i => i.base_id === 1000660).num, 101);
    const failure = failureAfterSql(f); assert.deepEqual(freshConnectionRead(f), before);
    findings.push({ case: 'buy-cost-reward-marker-success-before-save', ack, ...failure, packetOrder: f.packets.map(p => p.cmd), durableGold: before.wallet.res['-3'], cachedGold: f.p.read('wallet').res['-3'], coldGold: freshConnectionRead(f).wallet.res['-3'] });
  });
  await cases(f => {
    const p = activate(f); f.p.flush(true); const before = f.core(), cell = p.treasure_list.find(c => ![8, 11, 26, 29].includes(c.index)).index;
    const ack = f.call(19224, { index: cell }); assert.equal(ack.res, 1); assert.deepEqual(f.core(), before);
    const failure = failureAfterSql(f); assert.deepEqual(freshConnectionRead(f), before);
    findings.push({ case: 'dig-cost-reward-progress-success-before-save', ack, ...failure, packetOrder: f.packets.map(p => p.cmd), cold: freshConnectionRead(f).shudao });
  });
  await cases(f => {
    panel(f); f.p.flush(true); f.db.run('UPDATE role_module SET data=? WHERE rid=? AND module=?', '{broken', f.p.rid, 'shudao');
    const old = f.raw(); f.session.player = new Player(f.repo, f.p.row); const reply = panel(f); f.session.player.flush(true);
    assert.equal(reply.status, 1); assert.notEqual(f.raw().data, old.data);
    findings.push({ case: 'query-replaces-unreadable-existing-shudao', before: old, after: f.raw() });
  });
  await cases(f => {
    const start = activate(f); f.p.flush(true); const progress = f.core().shudao;
    f.advance(7 * 86400); const next = panel(f);
    assert.equal(next.unique_id, start.unique_id); assert.equal(next.start_time - start.start_time, 7 * 86400);
    assert.ok(next.final_id > 0); assert.ok(next.selected_wish.every(w => w.id > 0)); assert.deepEqual(f.p.read('shudao').periods[String(start.unique_id)].layers, progress.periods[String(start.unique_id)].layers);
    findings.push({ case: 'new-week-display-reuses-same-template-progress', uid: start.unique_id, oldWindow: [start.start_time, start.end_time], newWindow: [next.start_time, next.end_time], final: next.final_id, wishes: next.selected_wish, storageKeys: Object.keys(progress.periods) });
  });
  await cases(f => {
    const p = panel(f), id = p.option_list.find(o => o.option_left > 0).id;
    const ack = f.call(19223, { selected_wish: [1, 1, 1, 1].map(pos => ({ pos, id })) });
    assert.equal(ack.res, 1); assert.deepEqual(ack.selected_wish.map(w => w.pos), [1, 2, 3, 4]);
    findings.push({ case: 'repeated-wish-position-accepted-and-reinterpreted', sentPositions: [1, 1, 1, 1], reply: ack.selected_wish });
  });
  const report = { revision, baseline: git(['rev-parse', 'HEAD']).trim(), output,
    dependencyAdaptation: 'Exact shuDao.ts and activityList.ts snapshots; only local dependency URLs rewritten, all shared runtime imports use main', findings, passed: true };
  await fs.writeFile(path.join(output, 'report.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify({ revision, output, passed: true, cases: serial, findings: findings.map(f => f.case) }));
}
main().catch(error => { console.error(error); process.exitCode = 1; });
