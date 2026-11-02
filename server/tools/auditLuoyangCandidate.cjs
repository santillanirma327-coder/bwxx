'use strict';
// Inspect exact candidate code in isolated SQLite, never in the live registry.
const fs = require('node:fs/promises'), path = require('node:path'), assert = require('node:assert/strict');
const {execFileSync} = require('node:child_process'), {pathToFileURL} = require('node:url'), {createHash} = require('node:crypto');
async function main() {
  const root = path.resolve(__dirname, '../..'), server = path.join(root, 'server');
  const ref = process.argv[2] ?? 'origin/dsh/merge-ours-20261028';
  assert.match(ref, /^[a-zA-Z0-9_./-]+$/); assert.ok(!ref.startsWith('-'));
  const git = args => execFileSync('git', args, {cwd: root, encoding: 'utf8', windowsHide: true});
  const revision = git(['rev-parse', '--verify', ref + '^{commit}']).trim(), baseline = git(['rev-parse', 'HEAD']).trim();
  const output = path.join(server, 'data/runtime-verification/luoyang-candidate-audit', 'audit-' + Date.now()); await fs.mkdir(output, {recursive: true});
  const listFile = path.join(output, 'activityList.ts'), sourceFiles = [];
  for (const [source, target] of [['server/src/game/services/activityList.ts', listFile], ['server/src/game/modules/luoyang.ts', path.join(output, 'luoyang.ts')]]) {
    const original = git(['show', revision + ':' + source]);
    const resolve = dependency => pathToFileURL(dependency === '../services/activityList.ts' ? listFile : path.resolve(root, path.dirname(source), dependency)).href;
    const code = original.replace(/(from\s+['"])(\.[^'"]+)(['"])/g, (_m, a, b, c) => a + resolve(b) + c)
      .replace(/(import\s*\(\s*['"])(\.[^'"]+)(['"]\s*\))/g, (_m, a, b, c) => a + resolve(b) + c);
    await fs.writeFile(target, code); sourceFiles.push({source, sha256: createHash('sha256').update(original).digest('hex')});
  }
  const load = file => import(pathToFileURL(path.join(server, file)).href);
  const candidate = await import(pathToFileURL(path.join(output, 'luoyang.ts')).href);
  const {activityRows} = await import(pathToFileURL(listFile).href);
  const {Db} = await load('src/db/db.ts'), {Repo} = await load('src/db/repo.ts'), {Player} = await load('src/game/player.ts');
  const {GameData} = await load('src/data/configLoader.ts'), {WORLD_DEPS} = await load('tools/testEnv.ts');
  const {encodeFrame} = await load('src/net/codec.ts'), {createModules} = await load('src/game/modules/index.ts');
  const data = new GameData(path.join(server, 'data/config')), schemas = JSON.parse(await fs.readFile(path.join(server, 'data/protocol/recv.json'), 'utf8'));
  const sends = JSON.parse(await fs.readFile(path.join(server, 'data/protocol/send.json'), 'utf8'));
  const handlers = new Map(), production = new Map(), findings = [], verified = [], observations = [];
  for (const module of createModules()) module.register({on: (cmd, fn) => {assert.ok(!production.has(cmd)); production.set(cmd, fn);}});
  new candidate.LuoyangModule().register({on: (cmd, fn) => {assert.ok(!handlers.has(cmd)); handlers.set(cmd, fn);}});
  // Preserve and complete the original dynamic getter, rather than forcing its fallback.
  await load('src/game/modules/rgman.ts'); await new Promise(resolve => setImmediate(resolve));
  const rows = data.records('luoyang_data', 'luoyang_basic').sort((a, b) => a.gift_id - b.gift_id), first = rows[0];
  const products = data.records('charge_data', 'product').filter(row => Number(row.type) === 19);
  assert.equal(rows.length, 16); assert.equal(products.length, 16);
  for (const row of rows) {const product = products.find(product => Number(product.id) === Number(row.charge_id)); assert.ok(product); assert.equal(Number(row.price), Number(product.price)); assert.equal(Number(product.gift) + Number(product.gold), 0); assert.ok(candidate.luoyangItems(row).length <= 4);}
  verified.push({case: 'sixteen-real-skus-match-prices-and-have-no-fallback-gold', products: products.map(row => row.id)});
  assert.deepEqual([...handlers.keys()], [19074]); assert.ok(sends[19074]); assert.ok(!sends[19075]); assert.ok(!production.has(19074)); assert.ok(production.has(19002));
  verified.push({case: 'one-real-query-without-overriding-global-list-or-registering-push', registered: [...handlers.keys()]});
  const mentions = git(['grep', '-n', 'deliverLuoyangGift', revision, '--', 'server/src']).trim().split('\n');
  const externalCalls = mentions.filter(line => !line.includes(':server/src/game/modules/luoyang.ts:') && !/^\s*(?:\*|\/\/|\/\*)/.test(line.match(/^[^:]+:[^:]+:\d+:(.*)$/)?.[1] ?? ''));
  assert.deepEqual(externalCalls, []);
  findings.push({case: 'exported-fulfillment-helper-has-no-runtime-caller-in-candidate', mentions, externalCalls});
  let serial = 0;
  function fixture(lev = 150) {
    const dbFile = path.join(output, 'case-' + ++serial + '.db'), db = new Db(dbFile), repo = new Repo(db);
    const a = repo.findOrCreateAccount({account: 'luoyang-audit', zoneId: 1});
    let p = new Player(repo, repo.createRole({accountId: a.id, zoneId: 1, name: '商队审查', lev, career: 0, sex: 1, realm: 1, gold: 0})), now = 1793592000;
    p.set('wallet', {res: {}}); p.set('bag', {items: [], next_id: 1000}); p.flush(true);
    const packets = [], world = {deps: {...WORLD_DEPS(data), repo}, now: () => now, log: {info() {}, warn() {}, error() {}}, getOnline() {}, forEachOnline() {}, broadcast() {return 0;}, invalidateRank() {}, modules: []};
    const session = {player: p, world, send(cmd, value) {encodeFrame(cmd, schemas[cmd], value, {fillDefaults: false}); packets.push({cmd, value: structuredClone(value)});}};
    const ctx = () => ({world, session, cmd: 19074, data: {}, reply: session.send});
    const core = () => Object.fromEntries(['luoyang', 'wallet', 'bag'].map(key => [key, repo.loadModule(p.rid, key, null)]));
    return {db, repo, dbFile, get p() {return p;}, packets, ctx, core,
      query() {packets.length = 0; handlers.get(19074)(ctx()); return packets.find(packet => packet.cmd === 19074).value;},
      deliver(id = Number(first.charge_id)) {packets.length = 0; const result = candidate.deliverLuoyangGift(ctx(), p, id); return {result, reply: packets.find(packet => packet.cmd === 19075)?.value};},
      cold() {p = new Player(repo, repo.getRole(p.rid)); session.player = p;}, advance(n) {now += n;}};
  }
  async function scenario(action, lev) {const f = fixture(lev); try {await action(f);} finally {f.db.close();}}
  await scenario(f => {const before = f.p.dirtyCount, panel = f.query(); assert.ok(f.p.dirtyCount > before); assert.equal(f.repo.loadModule(f.p.rid, 'luoyang', null), null); assert.ok(panel.list.length <= 3 && panel.list.every(row => row.items.length <= 4)); findings.push({case: 'query-creates-pending-caravan-and-domain-defaults', dirtyBefore: before, dirtyAfter: f.p.dirtyCount, offered: panel.list.map(row => row.charge_id)});});
  await scenario(f => {f.p.set('luoyang', {bought: {}}); f.p.flush(true); f.db.run('UPDATE role_module SET data=? WHERE rid=? AND module=?', '{broken', f.p.rid, 'luoyang'); f.cold(); f.query(); assert.equal(f.p.flush(true), true); const after = f.repo.loadModule(f.p.rid, 'luoyang', null); assert.deepEqual(after, {bought: {}}); findings.push({case: 'cold-query-replaces-corrupt-ledger', original: '{broken', after});});
  await scenario(f => {
    f.p.set('luoyang', {bought: {}}); f.p.flush(true); const before = f.core(), delivered = f.deliver(); assert.equal(delivered.reply.res, 1); assert.deepEqual(f.core(), before);
    const pending = structuredClone(f.p.read('luoyang')); assert.equal(pending.bought[first.charge_id], 1);
    const save = f.repo.saveModule.bind(f.repo); let writes = 0; f.repo.saveModule = (...args) => {save(...args); if (++writes === 1) throw Error('luoyang-after-first-sql');}; assert.equal(f.p.flush(true), false);
    const db = new Db(f.dbFile); let reopened; try {const repo = new Repo(db); reopened = Object.fromEntries(['luoyang', 'wallet', 'bag'].map(key => [key, repo.loadModule(f.p.rid, key, null)]));} finally {db.close();}
    assert.deepEqual(reopened, before); findings.push({case: 'helper-success-precedes-durable-reward-and-limit', product: first.charge_id, delivered, pending, writes, reopened});
  });
  await scenario(f => {const panel = f.query(), row = rows.find(row => Number(row.condition?.lev) >= 80); assert.ok(row); assert.ok(!panel.list.some(item => item.charge_id === row.charge_id)); assert.equal(candidate.luoyangRowOpen(row, f.p, 0, 0), false); const result = f.deliver(row.charge_id); assert.equal(result.reply.res, 1); findings.push({case: 'direct-helper-does-not-check-display-qualification', level: f.p.lev, hiddenSku: row.charge_id, condition: row.condition, reply: result.reply});}, 1);
  await scenario(f => {f.p.set('luoyang', {bought: {}}); f.p.flush(true); f.db.run('UPDATE role_module SET data=? WHERE rid=? AND module=?', '{broken', f.p.rid, 'luoyang'); assert.equal(f.deliver().reply.res, 1); assert.equal(f.p.flush(true), true); const after = f.repo.loadModule(f.p.rid, 'luoyang', null); assert.equal(after.bought[first.charge_id], 1); findings.push({case: 'helper-normal-cache-overwrites-bad-durable-ledger', original: '{broken', after});});
  await scenario(f => {
    f.p.set('luoyang', []); f.p.flush(true); f.cold(); assert.equal(f.deliver().reply.res, 1); assert.equal(f.p.flush(true), true); assert.deepEqual(f.repo.loadModule(f.p.rid, 'luoyang', null), []); const once = f.core();
    f.cold(); const second = f.deliver(); assert.equal(second.reply.res, 1); assert.notDeepEqual(f.p.read('bag'), once.bag); findings.push({case: 'array-ledger-forgets-purchased-count-and-allows-helper-repeat', product: first.charge_id, limit: candidate.luoyangLimit(first), storedLedger: [], second: second.reply});
  });
  await scenario(f => {f.p.set('luoyang', {bought: {[first.charge_id]: candidate.luoyangLimit(first)}}); f.p.flush(true); const before = f.core(), result = f.deliver(); assert.equal(result.reply.res, 0); assert.deepEqual(result.result, {items: [], assets: []}); assert.deepEqual(f.core(), before); verified.push({case: 'valid-full-limit-refuses-helper-reward', result}); observations.push({case: 'caller-must-handle-limit-refusal-before-payment', returnsEmptyNonNullInsteadOfThrowing: true});});
  await scenario(f => {const panel = f.query(), offered = rows.find(row => row.charge_id === panel.list[0]?.charge_id); assert.ok(offered); observations.push({case: 'window-rounds-original-duration-to-full-days', configuredSeconds: Number(offered.time), displayedSeconds: panel.end_time - panel.start_time}); f.p.set('luoyang', {bought: {[offered.charge_id]: 1}}); f.p.flush(true); const before = f.query(); f.advance(86400); const after = f.query(); assert.ok(after.end_time > before.end_time); assert.deepEqual(after.list.map(row => row.buy_times), before.list.map(row => row.buy_times)); observations.push({case: 'new-display-window-keeps-lifetime-purchases', beforeEnd: before.end_time, afterEnd: after.end_time, bought: after.list.map(row => row.buy_times)});});
  await scenario(f => {const prior = process.env.TZ; try {process.env.TZ = 'UTC'; const utc = f.query().end_time; process.env.TZ = 'Asia/Shanghai'; const shanghai = f.query().end_time; assert.notEqual(utc, shanghai); findings.push({case: 'same-game-clock-host-timezone-changes-window', utc, shanghai});} finally {if (prior === undefined) delete process.env.TZ; else process.env.TZ = prior;}});
  await scenario(f => {const panel = f.query(), offered = rows.find(row => row.charge_id === panel.list[0]?.charge_id); assert.ok(offered); assert.equal(Number(offered.time), 43200); assert.equal(panel.end_time - panel.start_time, 86400); observations.push({case: 'twelve-hour-original-offer-displays-twenty-four-hour-window', product: offered.charge_id, configuredSeconds: Number(offered.time), displayedSeconds: panel.end_time - panel.start_time});}, 30);
  const report = {revision, baseline, sourceFiles, dependencies: 'static and dynamic import URLs only; isolated candidate activity registry, other dependencies from main', databases: serial, findings, verified, observations,
    config: rows.map(row => ({gift_id: row.gift_id, charge_id: row.charge_id, price: row.price, limit: row.limit, condition: row.condition, time: row.time}))};
  await fs.writeFile(path.join(output, 'report.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify({output, revision, findings: findings.length, verified: verified.length, observations: observations.length, databases: serial}));
}
main().catch(error => {console.error(error); process.exitCode = 1;});
