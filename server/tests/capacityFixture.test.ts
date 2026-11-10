import assert from 'node:assert/strict';
import { test } from 'node:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { seedCultivatedFixture, verifyCultivatedPersistence, assertCultivatedLogin, readCultivatedGuildPowers, cultivatedTrialProgress, cultivatedHardTowerProgress, cultivatedCountryHistory } from '../tools/capacityFixture.mjs';

for (const rankType of [21, 22, 23, 24]) test(`country ${rankType} fixture verifies exact country history and rejects a different country or changed record`, async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bwxx-fixture-'));
  t.after(() => {
    assert.equal(path.dirname(dir), path.resolve(os.tmpdir())); assert.match(path.basename(dir), /^bwxx-fixture-/);
    fs.rmSync(dir, {recursive: true, force: true});
  });
  const fixture = await seedCultivatedFixture(dir, 3, JSON.parse(fs.readFileSync('config.json', 'utf8')), {rankType});
  assert.equal(fixture.historyCount, 1001); assert.deepEqual(fixture.country, {syntheticProgress: true, rankType, minimum: 1, maximum: 3});
  assert.equal(Object.keys(cultivatedCountryHistory(600, rankType))[0], String((rankType + 87) * 10000 + 600));
  assert.throws(() => cultivatedCountryHistory(0, rankType)); assert.throws(() => cultivatedCountryHistory(601, rankType)); assert.throws(() => cultivatedCountryHistory(1, 20));
  const db = new DatabaseSync(path.join(dir, 'game.db'));
  try {
    const roles = db.prepare('SELECT rid FROM role ORDER BY rid').all().map((row, i) => ({rid: row.rid, index: i + 1}));
    assert.equal(verifyCultivatedPersistence(db, roles, {rankType}).countryVerified, 3);
    const row = db.prepare("SELECT data FROM role_module WHERE rid=? AND module='dungeon'").get(roles[0].rid), original = JSON.parse(String(row!.data));
    const id = (rankType + 87) * 10000 + 1, save = structuredClone(original); save.his[id].count = 2;
    const update = db.prepare("UPDATE role_module SET data=? WHERE rid=? AND module='dungeon'"); update.run(JSON.stringify(save), roles[0].rid);
    assert.throws(() => verifyCultivatedPersistence(db, roles, {rankType}));
    delete save.his[id]; Object.assign(save.his, cultivatedCountryHistory(1, rankType === 24 ? 21 : rankType + 1)); update.run(JSON.stringify(save), roles[0].rid);
    assert.throws(() => verifyCultivatedPersistence(db, roles, {rankType}));
    update.run(JSON.stringify(original), roles[0].rid); assert.equal(verifyCultivatedPersistence(db, roles, {rankType}).countryVerified, 3);
  } finally {db.close();}
});

test('cultivated fixture refuses occupied directories before touching existing files', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bwxx-fixture-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const existing = path.join(dir, 'game.db'); fs.writeFileSync(existing, 'do not modify');
  await assert.rejects(seedCultivatedFixture(dir, 1, {}), /empty isolated/);
  assert.equal(fs.readFileSync(existing, 'utf8'), 'do not modify');
  assert.deepEqual(fs.readdirSync(dir), ['game.db']);
});

test('trial capacity fixture verifies exact independent persisted progress and rejects changed trial fields', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bwxx-fixture-'));
  t.after(() => {
    assert.equal(path.dirname(dir), path.resolve(os.tmpdir())); assert.match(path.basename(dir), /^bwxx-fixture-/);
    fs.rmSync(dir, {recursive: true, force: true});
  });
  const config = JSON.parse(fs.readFileSync('config.json', 'utf8')), fixture = await seedCultivatedFixture(dir, 12, config, {rankType: 5});
  assert.deepEqual(fixture.trial, {syntheticProgress: true, minimum: 1, maximum: 12});
  assert.deepEqual(cultivatedTrialProgress(12), {best: 12, start: 2, next: 2, status: 1, passed: []});
  assert.throws(() => cultivatedTrialProgress(0)); assert.throws(() => cultivatedTrialProgress(1001));
  const db = new DatabaseSync(path.join(dir, 'game.db'));
  try {
    const roles = db.prepare('SELECT rid FROM role ORDER BY rid').all().map((row, i) => ({rid: row.rid, index: i + 1}));
    assert.equal(verifyCultivatedPersistence(db, roles, {rankType: 5}).trialVerified, 12);
    const row = db.prepare("SELECT data FROM role_module WHERE rid=? AND module='dungeon'").get(roles[0].rid), save = JSON.parse(String(row!.data));
    save.trial.best++; db.prepare("UPDATE role_module SET data=? WHERE rid=? AND module='dungeon'").run(JSON.stringify(save), roles[0].rid);
    assert.throws(() => verifyCultivatedPersistence(db, roles, {rankType: 5}));
    assert.equal(verifyCultivatedPersistence(db, roles.slice(1), {rankType: 5}).trialVerified, 11);
  } finally {db.close();}
});

test('hard-tower fixture verifies complete real-schema progress and quota data without changing default fixtures', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bwxx-fixture-'));
  t.after(() => {
    assert.equal(path.dirname(dir), path.resolve(os.tmpdir())); assert.match(path.basename(dir), /^bwxx-fixture-/);
    fs.rmSync(dir, {recursive: true, force: true});
  });
  const fixture = await seedCultivatedFixture(dir, 3, JSON.parse(fs.readFileSync('config.json', 'utf8')), {rankType: 25});
  assert.deepEqual(fixture.hardTower, {syntheticProgress: true, minimum: 1, maximum: 3});
  assert.deepEqual(cultivatedHardTowerProgress(3), {hard_pass: 3, day: '', free_used: 0, buy: 0, buy_used: 0, draws: [], emb: {}});
  assert.throws(() => cultivatedHardTowerProgress(0)); assert.throws(() => cultivatedHardTowerProgress(1001));
  const db = new DatabaseSync(path.join(dir, 'game.db'));
  try {
    const roles = db.prepare('SELECT rid FROM role ORDER BY rid').all().map((row, i) => ({rid: row.rid, index: i + 1}));
    assert.equal(verifyCultivatedPersistence(db, roles, {rankType: 25}).hardTowerVerified, 3);
    const row = db.prepare("SELECT data FROM role_module WHERE rid=? AND module='rgman'").get(roles[0].rid), save = JSON.parse(String(row!.data));
    save.buy_used = 1; db.prepare("UPDATE role_module SET data=? WHERE rid=? AND module='rgman'").run(JSON.stringify(save), roles[0].rid);
    assert.throws(() => verifyCultivatedPersistence(db, roles, {rankType: 25}));
    assert.equal(verifyCultivatedPersistence(db, roles.slice(1), {rankType: 25}).hardTowerVerified, 2);
  } finally {db.close();}
});

test('cultivated fixture persists independent real-schema rosters and verifies corruption', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bwxx-fixture-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const config = JSON.parse(fs.readFileSync('config.json', 'utf8'));
  const source = structuredClone(config), fixture = await seedCultivatedFixture(dir, 2, config);
  assert.deepEqual(config, source); assert.equal(fixture.synthetic, true);
  const db = new DatabaseSync(path.join(dir, 'game.db'));
  try {
    const roles = db.prepare('SELECT rid,lev FROM role ORDER BY rid').all();
    assert.equal(roles.length, 2); assert.ok(roles.every(r => r.lev === 220));
    assert.equal(verifyCultivatedPersistence(db, roles).verified, 2);
    const row = db.prepare('SELECT data FROM role_module WHERE rid=? AND module=?').get(roles[0].rid, 'hero');
    const save = JSON.parse(String(row!.data)); save.heroes[0].lev = 1;
    db.prepare('UPDATE role_module SET data=? WHERE rid=? AND module=?').run(JSON.stringify(save), roles[0].rid, 'hero');
    assert.throws(() => verifyCultivatedPersistence(db, roles));
    assert.equal(verifyCultivatedPersistence(db, [roles[1]]).verified, 1);
  } finally { db.close(); }
});

test('cultivated login validation rejects truncated or downgraded protocol rosters', () => {
  const heroes = Array.from({ length: 88 }, () => ({ lev: 150, star: 10 }));
  const client = { latest: new Map([[20000, { list: heroes }]]) };
  assert.doesNotThrow(() => assertCultivatedLogin(client));
  heroes[0].lev = 1; assert.throws(() => assertCultivatedLogin(client), /levels/);
  heroes.pop(); assert.throws(() => assertCultivatedLogin(client), /roster/);
});

test('flame-path capacity fixture verifies exact persisted progress and rejects score corruption', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bwxx-fixture-'));
  t.after(() => {
    assert.equal(path.dirname(dir), path.resolve(os.tmpdir())); assert.match(path.basename(dir), /^bwxx-fixture-/);
    fs.rmSync(dir, {recursive: true, force: true});
  });
  const config = JSON.parse(fs.readFileSync('config.json', 'utf8'));
  const fixture = await seedCultivatedFixture(dir, 3, config, {rankType: 26});
  assert.deepEqual(fixture.yanshan, {difficulties: [0, 1, 2], stars: [3, 6, 9]});
  const db = new DatabaseSync(path.join(dir, 'game.db'));
  try {
    const roles = db.prepare('SELECT rid FROM role ORDER BY rid').all().map((row, index) => ({rid: row.rid, index: index + 1}));
    assert.equal(verifyCultivatedPersistence(db, roles, {rankType: 26}).yanshanVerified, 3);
    const row = db.prepare("SELECT data FROM role_module WHERE rid=? AND module='yanshan'").get(roles[0].rid);
    const save = JSON.parse(String(row!.data)); save.rounds['0'].stars['1'] = 2;
    db.prepare("UPDATE role_module SET data=? WHERE rid=? AND module='yanshan'").run(JSON.stringify(save), roles[0].rid);
    assert.throws(() => verifyCultivatedPersistence(db, roles, {rankType: 26}));
    assert.equal(verifyCultivatedPersistence(db, roles.slice(1), {rankType: 26}).yanshanVerified, 2);
  } finally {db.close();}
});

test('quick capacity verification requires matching real participation and global scores in the actual zone', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bwxx-fixture-'));
  t.after(() => {
    assert.equal(path.dirname(dir), path.resolve(os.tmpdir())); assert.match(path.basename(dir), /^bwxx-fixture-/);
    fs.rmSync(dir, {recursive: true, force: true});
  });
  const config = {...JSON.parse(fs.readFileSync('config.json', 'utf8')), zoneId: 2};
  await seedCultivatedFixture(dir, 2, config);
  const [{Db}, {Repo}, {World}, {Player}, {GameData}, {WORLD_DEPS}, {recordQuickBattle}] = await Promise.all([
    import('../src/db/db.ts'), import('../src/db/repo.ts'), import('../src/game/world.ts'), import('../src/game/player.ts'),
    import('../src/data/configLoader.ts'), import('../tools/testEnv.ts'), import('../src/game/services/quickActivity.ts'),
  ]);
  const live = new Db(path.join(dir, 'game.db')), repo = new Repo(live), world = new World({...WORLD_DEPS(new GameData('data/config')), repo} as never);
  world.deps.config.zoneId = 2; world.deps.config.openTime = 0; world.now = () => Date.parse('2026-10-23T12:00:00+08:00') / 1000;
  try {
    for (const row of repo.allRoles(2)) {
      const player = new Player(repo, row, world.now); player.commitMutation(() => recordQuickBattle(world, player));
    }
  } finally {world.stop(); live.close();}
  const db = new DatabaseSync(path.join(dir, 'game.db'));
  try {
    const roles = db.prepare('SELECT rid FROM role ORDER BY rid').all();
    assert.equal(verifyCultivatedPersistence(db, roles, {rankType: 10, zoneId: 2}).quickVerified, 2);
    assert.throws(() => verifyCultivatedPersistence(db, roles, {rankType: 10}), /season must exist/);
    const row = db.prepare("SELECT data FROM role_module WHERE rid=? AND module='quickActivity'").get(roles[0].rid);
    const original = String(row!.data), save = JSON.parse(original); save.times = 2;
    db.prepare("UPDATE role_module SET data=? WHERE rid=? AND module='quickActivity'").run(JSON.stringify(save), roles[0].rid);
    assert.throws(() => verifyCultivatedPersistence(db, roles, {rankType: 10, zoneId: 2}));
    db.prepare("UPDATE role_module SET data=? WHERE rid=? AND module='quickActivity'").run(original, roles[0].rid);
    const seasonRow = db.prepare('SELECT v FROM global_kv WHERE k=?').get('quickActivity:season:2');
    const season = JSON.parse(String(seasonRow!.v)); season.scores[String(roles[0].rid)] = 2;
    db.prepare('UPDATE global_kv SET v=? WHERE k=?').run(JSON.stringify(season), 'quickActivity:season:2');
    assert.throws(() => verifyCultivatedPersistence(db, roles, {rankType: 10, zoneId: 2}));
  } finally {db.close();}
});

test('guild capacity fixture verifies real membership and computes a SQL-only exact power oracle', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bwxx-fixture-'));
  t.after(() => {
    assert.equal(path.dirname(dir), path.resolve(os.tmpdir())); assert.match(path.basename(dir), /^bwxx-fixture-/);
    fs.rmSync(dir, {recursive: true, force: true});
  });
  const config = JSON.parse(fs.readFileSync('config.json', 'utf8')), fixture = await seedCultivatedFixture(dir, 11, config, {rankType: 6});
  assert.deepEqual(fixture.guild.groups.map(group => group.members.length), [10, 1]);
  const db = new DatabaseSync(path.join(dir, 'game.db'));
  try {
    const roles = db.prepare('SELECT rid FROM role ORDER BY rid').all().map((row, i) => ({rid: row.rid, index: i + 1}));
    assert.equal(verifyCultivatedPersistence(db, roles, {rankType: 6}).guildVerified, 11);
    const oracle = await readCultivatedGuildPowers(db); assert.equal(oracle.length, 2);
    assert.ok(oracle.every(group => group.power > 0)); assert.equal(oracle[0].power, oracle[1].power * 10);
    const before = db.prepare('SELECT * FROM role_module ORDER BY rid,module').all(); await readCultivatedGuildPowers(db);
    assert.deepEqual(db.prepare('SELECT * FROM role_module ORDER BY rid,module').all(), before);
    db.prepare('UPDATE role SET guild_id=0 WHERE rid=?').run(roles[0].rid);
    assert.throws(() => verifyCultivatedPersistence(db, roles, {rankType: 6}));
    db.prepare('UPDATE role SET guild_id=? WHERE rid=?').run(8000000, roles[0].rid);
    db.prepare('UPDATE role SET guild_job=10 WHERE rid=?').run(roles[0].rid);
    assert.throws(() => verifyCultivatedPersistence(db, roles, {rankType: 6}));
    db.prepare('UPDATE role SET guild_job=100 WHERE rid=?').run(roles[0].rid);
    const guild = db.prepare('SELECT members FROM guild WHERE guild_id=?').get(8000000), members = JSON.parse(String(guild!.members));
    members[String(roles[0].rid)].post = 1; db.prepare('UPDATE guild SET members=? WHERE guild_id=?').run(JSON.stringify(members), 8000000);
    assert.throws(() => verifyCultivatedPersistence(db, roles, {rankType: 6}));
    members[String(roles[0].rid)].post = 2;
    delete members[String(roles[1].rid)]; db.prepare('UPDATE guild SET members=? WHERE guild_id=?').run(JSON.stringify(members), 8000000);
    assert.throws(() => verifyCultivatedPersistence(db, roles, {rankType: 6}));
  } finally {db.close();}
});
