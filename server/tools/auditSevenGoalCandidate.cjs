'use strict';
// Snapshot candidate source into ignored isolation. Never register it in production.
const fs = require('node:fs/promises'), path = require('node:path'), assert = require('node:assert/strict');
const {execFileSync} = require('node:child_process');
const {pathToFileURL} = require('node:url');
const {createHash} = require('node:crypto');

async function main() {
  const root = path.resolve(__dirname, '../..'), server = path.join(root, 'server');
  const ref = process.argv[2] ?? 'origin/dsh/merge-ours-20261028';
  assert.match(ref, /^[a-zA-Z0-9_./-]+$/); assert.ok(!ref.startsWith('-'));
  const git = args => execFileSync('git', args, {cwd: root, encoding: 'utf8', windowsHide: true});
  const revision = git(['rev-parse', '--verify', ref + '^{commit}']).trim();
  const baseline = git(['rev-parse', 'HEAD']).trim();
  const output = path.join(server, 'data/runtime-verification/seven-goal-candidate-audit', 'audit-' + Date.now());
  await fs.mkdir(output, {recursive: true});
  const sourcePath = 'server/src/game/modules/sevenGoal.ts';
  const original = git(['show', revision + ':' + sourcePath]);
  const snapshot = original.replace(/(from\s+['"])(\.[^'"]+)(['"])/g,
    (_match, before, target, after) => before + pathToFileURL(path.resolve(root, path.dirname(sourcePath), target)).href + after);
  const snapshotFile = path.join(output, 'sevenGoal.ts');
  await fs.writeFile(snapshotFile, snapshot);
  const load = file => import(pathToFileURL(path.join(server, file)).href);
  const {SevenGoalModule} = await import(pathToFileURL(snapshotFile).href);
  const {Db} = await load('src/db/db.ts'), {Repo} = await load('src/db/repo.ts'), {Player} = await load('src/game/player.ts');
  const {GameData} = await load('src/data/configLoader.ts'), {WORLD_DEPS} = await load('tools/testEnv.ts');
  const {encodeFrame} = await load('src/net/codec.ts');
  const {RecruitModule} = await load('src/game/modules/recruit.ts');
  const {SevenLoginModule} = await load('src/game/modules/sevenLogin.ts');
  const {addItem} = await load('src/game/services/item.ts');
  const {createModules} = await load('src/game/modules/index.ts');
  const data = new GameData(path.join(server, 'data/config'));
  const schemas = JSON.parse(await fs.readFile(path.join(server, 'data/protocol/recv.json'), 'utf8'));
  const sends = JSON.parse(await fs.readFile(path.join(server, 'data/protocol/send.json'), 'utf8'));
  const handlers = new Map(), findings = [], verified = [], observations = [];
  new SevenGoalModule().register({on: (cmd, fn) => { assert.ok(!handlers.has(cmd)); handlers.set(cmd, fn); }});
  let serial = 0;
  function fixture() {
    const dbFile = path.join(output, 'case-' + ++serial + '.db'), db = new Db(dbFile), repo = new Repo(db);
    const a = repo.findOrCreateAccount({account: 'seven-goal-audit', zoneId: 1});
    const row = repo.createRole({accountId: a.id, zoneId: 1, name: '七日目标审查', lev: 150, career: 0, sex: 1, realm: 1, gold: 0});
    let now = 1793592000;
    db.run('UPDATE role SET created_at=? WHERE rid=?', now - 10 * 86400, row.rid);
    let p = new Player(repo, repo.getRole(row.rid));
    p.set('hero', {heroes: [], next_id: 1, max_num: 100, buy_count: 0});
    p.set('wallet', {res: {'-3': 100000}}); p.set('bag', {items: [], next_id: 1000}); p.flush(true);
    const packets = [], world = {deps: {...WORLD_DEPS(data), repo}, now: () => now,
      log: {info() {}, warn() {}, error() {}}, getOnline: () => undefined, forEachOnline() {}, broadcast() {return 0;}, invalidateRank() {}, modules: []};
    const session = {player: p, world, send(cmd, value) {
      encodeFrame(cmd, schemas[cmd], value, {fillDefaults: false});
      packets.push({cmd, value: structuredClone(value)});
    }};
    const invoke = (map, cmd, args = {}) => {
      packets.length = 0; assert.ok(map.has(cmd));
      map.get(cmd)({world, session, cmd, data: args, reply: (c, value) => session.send(c, value)});
      return packets.find(packet => packet.cmd === cmd)?.value;
    };
    const core = () => Object.fromEntries(['sevenGoal', 'wallet', 'bag'].map(key => [key, repo.loadModule(p.rid, key, null)]));
    return {db, repo, dbFile, get p() {return p;}, world, session, packets, invoke, core,
      call: (cmd, args) => invoke(handlers, cmd, args),
      now: () => now, setNow: value => {now = value;},
      cold() {p = new Player(repo, repo.getRole(p.rid)); session.player = p;},
    };
  }
  async function scenario(action) {const f = fixture(); try {await action(f);} finally {f.db.close();}}
  const task = (panel, id) => panel.day_list.flatMap(day => day.task_list).find(row => row.task_id === id);
  const freshRead = f => {const db = new Db(f.dbFile); try {const repo = new Repo(db); return Object.fromEntries(['sevenGoal', 'wallet', 'bag'].map(key => [key, repo.loadModule(f.p.rid, key, null)]));} finally {db.close();}};
  const failPendingSave = f => {
    let writes = 0; const save = f.repo.saveModule.bind(f.repo);
    f.repo.saveModule = (...args) => {save(...args); if (++writes === 1) throw Error('seven-goal-after-first-sql');};
    assert.equal(f.p.flush(true), false); return writes;
  };
  const tasks = data.records('seven_day_goal_data', '2');
  const boxes = data.records('seven_day_goal_data', '4').sort((a, b) => a.id - b.id);

  const registered = [...handlers.keys()].sort((a, b) => a - b), production = new Map();
  for (const module of createModules()) module.register({on: (cmd, fn) => {assert.ok(!production.has(cmd)); production.set(cmd, fn);}});
  assert.deepEqual(registered, [30901, 30904, 30905, 30906]);
  for (const cmd of registered) {assert.ok(sends[cmd]); assert.ok(!production.has(cmd));}
  assert.ok(!sends[30902] && !sends[30903]);
  verified.push({case: 'four-real-unregistered-requests-and-no-push-only-registration', registered});

  await scenario(f => {
    const before = f.p.dirtyCount, absent = f.repo.loadModule(f.p.rid, 'sevenGoal', null);
    const panel = f.call(30901);
    assert.equal(absent, null); assert.ok(f.p.dirtyCount > before); assert.equal(f.repo.loadModule(f.p.rid, 'sevenGoal', null), null);
    assert.equal(panel.day_list.flatMap(day => day.task_list).length, tasks.length);
    findings.push({case: 'panel-creates-pending-goal-and-progress', dirtyBefore: before, dirtyAfter: f.p.dirtyCount, tasks: tasks.length, sqlStillMissing: true});
  });
  await scenario(f => {
    const result = f.call(30906, {gift_id: 999999});
    assert.equal(result.res, 0); assert.ok(f.p.peek('sevenGoal')); assert.ok(f.p.dirtyCount > 0);
    findings.push({case: 'unknown-gift-rejection-leaves-default-goal', reply: result, dirty: f.p.dirtyCount});
  });
  await scenario(f => {
    f.p.set('sevenGoal', {tasks: {}, treasure: [], gifts: {}}); f.p.flush(true);
    f.db.run('UPDATE role_module SET data=? WHERE rid=? AND module=?', '{broken', f.p.rid, 'sevenGoal');
    f.cold(); f.call(30901); assert.equal(f.p.flush(true), true);
    const after = f.db.get('SELECT data FROM role_module WHERE rid=? AND module=?', f.p.rid, 'sevenGoal').data;
    assert.notEqual(after, '{broken'); assert.ok(JSON.parse(after).tasks);
    findings.push({case: 'cold-panel-overwrites-bad-goal-json', original: '{broken', newLength: after.length});
  });

  for (const action of ['task', 'treasure', 'gift']) await scenario(f => {
    f.call(30901); f.p.flush(true);
    let cmd, args;
    if (action === 'task') {
      assert.equal(data.record('seven_day_goal_data', '2', 1).task_type, 30);
      cmd = 30904; args = {task_id: 1};
    } else if (action === 'treasure') {
      // Seed completed history only to isolate durability; do not claim twenty tasks were actually played.
      f.p.set('sevenGoal', {tasks: Object.fromEntries(tasks.slice(0, boxes[0].num).map(row => [row.task_id, {progress: row.client_value, status: 2}])), treasure: [], gifts: {}});
      f.p.flush(true); cmd = 30905; args = {treasure_id: boxes[0].id};
    } else {
      const gift = data.records('seven_day_goal_data', '3').find(row => Object.values(row.current_price).some(cost => Number(cost?.num) > 0));
      assert.ok(gift, 'original paid gift must exist'); cmd = 30906; args = {gift_id: gift.gift_id};
    }
    const before = f.core(), reply = f.call(cmd, args), atAck = f.core();
    assert.equal(reply.res, 1); assert.deepEqual(atAck, before);
    assert.ok(f.packets.some(packet => packet.cmd === 17021));
    const pending = structuredClone(f.p.read('sevenGoal'));
    assert.notDeepEqual(pending, before.sevenGoal);
    const memoryAtAck = Object.fromEntries(['sevenGoal', 'wallet', 'bag'].map(key => [key, structuredClone(f.p.read(key))]));
    assert.notDeepEqual({wallet: memoryAtAck.wallet, bag: memoryAtAck.bag}, {wallet: before.wallet, bag: before.bag});
    const rewardPackets = structuredClone(f.packets.filter(packet => packet.cmd === 17021));
    const writesBeforeFault = failPendingSave(f); assert.ok(writesBeforeFault > 0);
    const reopened = freshRead(f); assert.deepEqual(reopened, before);
    findings.push({case: action + '-success-precedes-durable-reward-and-marker', cmd, args, reply, rewardPackets,
      sqlAtAck: atAck, pending, memoryAtAck, writesBeforeFault, reopenedAfterPartialWriteFailure: reopened});
  });
  const normalTask = tasks.find(row => row.task_type === 20), trialTask = tasks.find(row => row.task_type === 21);
  assert.ok(normalTask && trialTask);
  await scenario(f => {
    f.p.set('dungeon', {his: {'1011200': {count: 1}}, trial: {best: 0}}); f.p.flush(true); f.cold();
    const cold = f.call(30901), coldNormal = task(cold, normalTask.task_id), coldTrial = task(cold, trialTask.task_id);
    assert.equal(coldNormal.progress, 0); f.p.read('dungeon');
    const warm = f.call(30901), warmNormal = task(warm, normalTask.task_id), warmTrial = task(warm, trialTask.task_id);
    assert.equal(warmNormal.progress, Math.min(1200, normalTask.client_value));
    assert.equal(warmTrial.progress, Math.min(1200, trialTask.client_value)); assert.ok(warmTrial.progress > 0);
    assert.equal(Number(trialTask.pre_id || 0), 0); assert.equal(warmTrial.status, 1);
    const wrongClaim = f.call(30904, {task_id: trialTask.task_id}); assert.equal(wrongClaim.res, 1);
    assert.equal(f.p.read('dungeon').trial.best, 0);
    findings.push({case: 'normal-tower-progress-cold-missing-and-misreported-as-trial', seededNormal: 1200, seededTrial: 0,
      normalTask: normalTask.task_id, trialTask: trialTask.task_id, coldNormal, coldTrial, warmNormal, warmTrial, wrongClaim});
  });
  await scenario(f => {
    f.p.set('dungeon', {his: {}, trial: {best: 50}}); f.p.flush(true);
    const actual = task(f.call(30901), trialTask.task_id); assert.equal(actual.progress, 0);
    findings.push({case: 'independent-trial-progress-is-ignored', seededNormal: 0, seededTrial: 50, candidate: actual});
  });
  await scenario(f => {
    const travelTask = tasks.find(row => row.task_type === 34), treasureTask = tasks.find(row => row.task_type === 39);
    assert.ok(travelTask && treasureTask);
    f.p.set('travel', {finished: [1, 2, 3, 4]}); f.p.set('treasure', {accDraw: 12}); f.p.flush(true); f.cold();
    const cold = f.call(30901), coldTravel = task(cold, travelTask.task_id), coldTreasure = task(cold, treasureTask.task_id);
    assert.equal(coldTravel.progress, 0); assert.equal(coldTreasure.progress, 0);
    f.p.read('travel'); f.p.read('treasure'); const warm = f.call(30901);
    const warmTravel = task(warm, travelTask.task_id), warmTreasure = task(warm, treasureTask.task_id);
    assert.equal(warmTravel.progress, Math.min(4, travelTask.client_value));
    assert.equal(warmTreasure.progress, Math.min(12, treasureTask.client_value));
    findings.push({case: 'persisted-travel-and-treasure-progress-depends-on-warm-cache', coldTravel, coldTreasure, warmTravel, warmTreasure});
  });
  await scenario(f => {
    f.p.set('recruit', {warFreeAt: f.now(), famousFreeAt: f.now(), pityCount: 0, warFirst: 1});
    addItem(f.p, 1000070, 10); f.p.flush(true);
    const main = new Map(); new RecruitModule().register({on: (cmd, fn) => main.set(cmd, fn)});
    const reply = f.invoke(main, 30402, {type: 1, times: 10}); assert.equal(reply.res, 1);
    assert.equal(f.p.read('hero').heroes.length, 10);
    assert.equal(f.p.read('bag').items.filter(item => item.base_id === 1000070).reduce((n, item) => n + item.num, 0), 0);
    const warTask = tasks.find(row => row.task_type === 26 && row.target === 1); assert.ok(warTask);
    const goal = task(f.call(30901), warTask.task_id); assert.equal(goal.progress, 0);
    const recharge = f.repo.loadModule(f.p.rid, 'recharge', null);
    assert.equal(recharge?.vip_cum?.recruitWar, undefined);
    findings.push({case: 'actual-main-ten-war-recruits-do-not-advance-candidate-counter', actualHeroes: 10, consumedTokens: 10,
      taskId: warTask.task_id, candidate: goal, durableRecruitWarPresent: Object.hasOwn(recharge?.vip_cum ?? {}, 'recruitWar')});
  });
  await scenario(f => {
    const prior = process.env.TZ;
    try {
      process.env.TZ = 'UTC'; const utc = f.call(30901).end_time;
      process.env.TZ = 'Asia/Shanghai'; const shanghai = f.call(30901).end_time;
      assert.notEqual(utc, shanghai);
      findings.push({case: 'same-game-clock-host-timezone-changes-window-end', now: f.now(), utc, shanghai, delta: shanghai - utc});
    } finally {if (prior === undefined) delete process.env.TZ; else process.env.TZ = prior;}
  });
  await scenario(f => {
    const born = Date.parse('2026-11-01T23:50:00+08:00') / 1000;
    f.db.run('UPDATE role SET created_at=? WHERE rid=?', born, f.p.rid); f.cold();
    f.setNow(Date.parse('2026-11-02T00:05:00+08:00') / 1000);
    const main = new Map(); new SevenLoginModule().register({on: (cmd, fn) => main.set(cmd, fn)});
    const classic = f.invoke(main, 30801).day, candidate = f.call(30901).day;
    assert.equal(classic, 2); assert.equal(candidate, 1);
    observations.push({case: 'cross-midnight-day-contract-needs-explicit-alignment', born, now: f.now(), currentClassicDay: classic, candidateGoalDay: candidate});
  });
  await scenario(f => {
    f.p.set('sevenGoal', {tasks: {'1': {progress: 1, status: 2}}, treasure: [], gifts: {'1': 1}}); f.p.flush(true);
    const before = f.call(30901); f.p.flush(true); f.setNow(f.now() + 7 * 86400);
    const after = f.call(30901);
    assert.ok(after.end_time > before.end_time); assert.equal(after.finish_num, before.finish_num);
    assert.equal(task(after, 1).status, 2); assert.deepEqual(after.day_list[0].gift_list, before.day_list[0].gift_list);
    observations.push({case: 'rolling-display-window-keeps-lifetime-claims-and-gift-history', before: {end: before.end_time, finish: before.finish_num},
      after: {end: after.end_time, finish: after.finish_num}, task1: task(after, 1), giftHistoryRetained: true});
  });
  await scenario(f => {
    f.p.set('sevenGoal', {tasks: Object.fromEntries(tasks.map(row => [row.task_id, {progress: row.client_value, status: 2}])), treasure: [], gifts: {}}); f.p.flush(true);
    const result = f.call(30905, {treasure_id: boxes[1].id}); assert.equal(result.res, 0); assert.deepEqual(f.p.read('sevenGoal').treasure, []);
    verified.push({case: 'existing-prefix-treasure-rule-refuses-skipping-first-box', reply: result});
  });
  assert.equal(tasks.length, 98); assert.equal(boxes.at(-1).num, 100);
  observations.push({case: 'original-config-highest-box-exceeds-total-task-count', tasks: tasks.length, thresholds: boxes.map(box => box.num)});
  const report = {revision, baseline, sourcePath, sourceSha256: createHash('sha256').update(original).digest('hex'),
    dependencies: 'only relative import URLs rewritten; all dependencies use current main', databases: serial, findings, verified, observations};
  await fs.writeFile(path.join(output, 'report.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify({output, revision, findings: findings.length, verified: verified.length, observations: observations.length, databases: serial}));
}
main().catch(error => {console.error(error); process.exitCode = 1;});
