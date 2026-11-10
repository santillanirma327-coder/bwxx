import assert from 'node:assert/strict';
import { test } from 'node:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { seedCultivatedFixture, verifyCultivatedPersistence, assertCultivatedLogin } from '../tools/capacityFixture.mjs';

test('cultivated fixture refuses occupied directories before touching existing files', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bwxx-fixture-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const existing = path.join(dir, 'game.db'); fs.writeFileSync(existing, 'do not modify');
  await assert.rejects(seedCultivatedFixture(dir, 1, {}), /empty isolated/);
  assert.equal(fs.readFileSync(existing, 'utf8'), 'do not modify');
  assert.deepEqual(fs.readdirSync(dir), ['game.db']);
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
