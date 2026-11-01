'use strict';
// Execute only isolated snapshots of an explicit collaborator revision; never register candidates in the server.
const fs = require('node:fs/promises'), path = require('node:path'), assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
async function main() {
  const root = path.resolve(__dirname, '../..'), server = path.join(root, 'server');
  const ref = process.argv[2] ?? 'origin/dsh/merge-ours-20261028';
  assert.match(ref, /^[a-zA-Z0-9_./-]+$/);
  assert.ok(!ref.startsWith('-'));
  const git = args => execFileSync('git', args, { cwd: root, encoding: 'utf8', windowsHide: true });
  const revision = git(['rev-parse', '--verify', ref + '^{commit}']).trim();
  const output = path.join(server, 'data/runtime-verification/cross-candidate-audit', 'audit-' + Date.now());
  await fs.mkdir(output, { recursive: true });
  const { pathToFileURL } = require('node:url');
  // This additional collaborator export is absent on main. Copy its exact body,
  // rather than replacing main's combat calculations with the old branch file.
  const fighting = git(['show', revision + ':server/src/game/services/fighting.ts']);
  const predicate = fighting.match(/export function isRealHero[\s\S]*?\n}/)?.[0];
  assert.ok(predicate);
  const predicateFile = path.join(output, 'candidateHeroPredicate.ts');
  await fs.writeFile(predicateFile, predicate + '\n');
  for (const name of ['warlords', 'kfLol']) {
    const source = 'server/src/game/modules/' + name + '.ts';
    const code = git(['show', revision + ':' + source]).replace(/(from\s+['"])(\.[^'"]+)(['"])/g,
      (_, before, target, after) => before + pathToFileURL(target === '../services/fighting.ts' ? predicateFile : path.resolve(root, path.dirname(source), target)).href + after);
    await fs.writeFile(path.join(output, name + '.ts'), code);
  }
  const load = file => import(pathToFileURL(path.join(server, file)).href);
  const { WarlordsModule } = await import(pathToFileURL(path.join(output, 'warlords.ts')).href);
  const { KfLolModule } = await import(pathToFileURL(path.join(output, 'kfLol.ts')).href);
  const { Db } = await load('src/db/db.ts'), { Repo } = await load('src/db/repo.ts'), { Player } = await load('src/game/player.ts');
  const { GameData } = await load('src/data/configLoader.ts'), { createHero } = await load('src/game/modules/hero.ts');
  const { WORLD_DEPS } = await load('tools/testEnv.ts'), { loadConfig } = await load('src/core/config.ts');
  const data = new GameData(path.join(server, 'data/config')), now = 1793520000;
  let serial = 0;
  function fixture(Module) {
    const dbFile = path.join(output, 'case-' + ++serial + '.db'), db = new Db(dbFile), repo = new Repo(db);
    const a = repo.findOrCreateAccount({ account: 'isolated-cross-audit', zoneId: 1 });
    const create = name => new Player(repo, repo.createRole({ accountId: a.id, zoneId: 1, name, lev: 200, career: 1, sex: 1, realm: 1, gold: 0 }));
    const p = create('Audit'), rival = create('Rival');
    for (const actor of [p, rival]) {
      actor.set('hero', { heroes: [createHero(105010, 1, 100, 6)], next_id: 2, max_num: 100, buy_count: 0 });
      actor.set('formation', { pos: { 1: 1 } }); actor.set('wallet', { res: { '-3': 1000 } }); actor.flush(true);
    }
    const packets = [], handlers = new Map(); let online = false;
    const world = { deps: { ...WORLD_DEPS(data), repo, config: loadConfig() }, now: () => now,
      log: { info() {}, warn() {}, error() {} }, rankEntries: () => [{ player: rival, fc: 2000 }, { player: p, fc: 1000 }],
      getOnline: rid => online && rid === rival.rid ? { player: rival } : undefined,
      invalidateRank() {}, forEachOnline() {}, broadcast() {}, modules: [] };
    const session = { player: p, world, send: (cmd, value) => packets.push({ cmd, value: structuredClone(value) }) };
    p.world = world; rival.world = world;
    new Module().register({ on: (cmd, fn) => { assert.ok(Number.isInteger(cmd) && !handlers.has(cmd)); handlers.set(cmd, fn); } });
    const call = (cmd, args = {}) => { packets.length = 0; assert.ok(handlers.has(cmd)); handlers.get(cmd)({ world, session, cmd, data: args, reply: session.send }); return packets.find(packet => packet.cmd === cmd)?.value; };
    return { dbFile, db, repo, p, rival, world, packets, call, online() { online = true; } };
  }
  const findings = [];
  {
    const f = fixture(WarlordsModule); try {
      const before = { dirty: f.p.dirtyCount, global: f.repo.getGlobal('warlordsKf') ?? null };
      const reply = f.call(14276);
      findings.push({ case: 'cross-rank-query-writes', before, after: { dirty: f.p.dirtyCount, global: f.repo.getGlobal('warlordsKf') }, rows: reply.top_list.length });
      assert.ok(f.p.dirtyCount > before.dirty && f.repo.getGlobal('warlordsKf'));
      f.p.flush(true);
      const old = f.repo.loadModule(f.p.rid, 'warlordsKf', null);
      const ack = f.call(14283, { list: [{ pos: 1, id: 1 }] });
      const candidate = structuredClone(f.p.read('warlordsKf'));
      f.p.flush(true);
      const cold = new Player(f.repo, f.p.row).read('warlordsKf');
      assert.equal(ack.res, 1); assert.notDeepEqual(candidate.emb, old.emb); assert.deepEqual(cold.emb, old.emb);
      findings.push({ case: 'cross-formation-lost-after-flush', ack, cached: candidate.emb, durable: cold.emb, modules: f.repo.listModules(f.p.rid) });
    } finally { f.db.close(); }
  }
  {
    const f = fixture(WarlordsModule); try {
      f.call(14276); f.p.flush(true);
      const before = { wallet: f.repo.loadModule(f.p.rid, 'wallet', null), global: f.repo.getGlobal('warlordsKf') };
      const ack = f.call(14277, { pos: 1 }), cache = structuredClone(f.p.read('wallet'));
      let writes = 0; const save = f.repo.saveModule.bind(f.repo);
      f.repo.saveModule = (...args) => { save(...args); if (++writes === 1) throw Error('audit-partial-sql'); };
      const flushed = f.p.flush(true);
      const after = { wallet: f.repo.loadModule(f.p.rid, 'wallet', null), global: f.repo.getGlobal('warlordsKf') };
      assert.equal(ack.res, 1); assert.equal(flushed, false); assert.deepEqual(after.wallet, before.wallet); assert.notEqual(after.global, before.global); assert.notDeepEqual(cache, before.wallet);
      findings.push({ case: 'worship-global-escapes-player-rollback', ack, writes, flushed, before, after, cachedWallet: cache });
    } finally { f.db.close(); }
  }
  {
    const f = fixture(WarlordsModule); try {
      f.online(); let error = '';
      try { f.call(14277, { pos: 1 }); } catch (e) { error = String(e); }
      findings.push({ case: 'online-worship-target-missing-namespace', error, undefinedCache: f.rival.peek(undefined) ?? null, dirty: f.rival.dirtyCount });
      assert.ok(f.rival.peek(undefined) || error);
    } finally { f.db.close(); }
  }
  {
    const f = fixture(WarlordsModule); try {
      f.repo.setGlobal('warlordsKf', '{broken'); const reply = f.call(14271), raw = f.repo.getGlobal('warlordsKf');
      assert.notEqual(raw, '{broken'); findings.push({ case: 'status-replaces-corrupt-global', reply, replacedWith: raw });
    } finally { f.db.close(); }
  }
  {
    const f = fixture(KfLolModule); try {
      const before = f.p.dirtyCount, panel = f.call(14301, { sys_type: 1 });
      const queryDirtyDelta = f.p.dirtyCount - before;
      assert.ok(queryDirtyDelta > 0); f.p.flush(true);
      const wallet = f.repo.loadModule(f.p.rid, 'wallet', null), save = f.repo.loadModule(f.p.rid, 'kfLol', null);
      const ack = f.call(14313, { sys_type: 1 }), pending = structuredClone(f.p.read('wallet'));
      assert.equal(ack.res, 1); assert.deepEqual(f.repo.loadModule(f.p.rid, 'wallet', null), wallet);
      assert.equal(save.leftCount, 8); assert.equal(f.p.read('kfLol').leftCount, 7);
      findings.push({ case: 'lol-buy-success-before-sql', queryDirtyDelta, free: panel.free_count, ack, wallet, pending, countBefore: save.leftCount, countAfter: f.p.read('kfLol').leftCount });
    } finally { f.db.close(); }
  }
  {
    const f = fixture(KfLolModule); try {
      f.call(14310); f.p.flush(true);
      const args = { list: [{ type: 1, pos_list: [{ pos: 1, id: 999999 }, { pos: 1, id: 1 }, { pos: 2, id: 1 }] }] };
      const ack = f.call(14311, args), cached = structuredClone(f.p.read('kfLol').embattle);
      assert.equal(ack.res, 1); assert.deepEqual(cached, args.list);
      findings.push({ case: 'lol-formation-accepts-unowned-and-duplicate-hero-and-position', ack, cached, ownedHeroIds: [1] });
    } finally { f.db.close(); }
  }
  const report = { revision, baseline: git(['rev-parse', 'HEAD']).trim(), output, dependencyAdaptation: 'Only isRealHero copied verbatim from the same revision; all other imports use current main', findings, passed: true };
  await fs.writeFile(path.join(output, 'report.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify({ revision, output, passed: true, findings: findings.map(f => f.case) }));
}
main().catch(error => { console.error(error); process.exitCode = 1; });
