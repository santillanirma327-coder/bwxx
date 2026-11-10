// Synthetic load fixtures; never import into the production startup path.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

export function cultivatedYanshanScore(index) {
  assert.ok(Number.isInteger(index) && index > 0 && index <= 1000);
  return { difficulty: (index - 1) % 3, stars: ((index - 1) % 3 + 1) * 3 };
}

function cultivatedYanshanSave(index) {
  const { difficulty, stars } = cultivatedYanshanScore(index);
  return { difficulty, rounds: { [difficulty]: { cond: {},
    stars: Object.fromEntries(Array.from({ length: 10 }, (_, i) => [i + 1, Math.max(0, Math.min(3, stars - i * 3))])),
    passed: {}, firstGot: {}, starClaimed: [], passClaimed: 0 } }, teams: [], perfect: 0, notice: 0, needReset: 0, opened: 1 };
}

export async function seedCultivatedFixture(output, count, config, { rankType = 2 } = {}) {
  const dbFile = path.join(output, 'game.db');
  assert.ok(Number.isInteger(count) && count > 0 && count <= 1000);
  assert.ok(fs.existsSync(output) && fs.readdirSync(output).length === 0, 'fixture requires an empty isolated output directory');
  const [{ Db }, { Repo }, { GameData }, { buildInitialSave }] = await Promise.all([
    import('../src/db/db.ts'), import('../src/db/repo.ts'), import('../src/data/configLoader.ts'),
    import('../src/game/modules/initialSave.ts'),
  ]);
  const data = new GameData('data/config');
  const ids = [105010, 205010, 305010, 405010, 105020, 205020];
  for (const id of ids) assert.ok(data.record('hero_data', 'heroBase', id), 'missing configured fixture hero');
  const historyIds = Object.keys(data.sheet('dungeon_data', 'baseConfig')).map(Number).filter(Number.isSafeInteger).sort((a, b) => a - b).slice(0, 1000);
  assert.equal(historyIds.length, 1000, 'fixture requires 1000 real configured dungeon ids');
  const starter = { ...config.starter, level: 220, heroes: Array.from({ length: 88 }, (_, i) => ({ base_id: ids[i % ids.length], lev: 150, star: 10 })) };
  const db = new Db(dbFile), repo = new Repo(db);
  try {
    db.tx(() => {
      for (let i = 1; i <= count; i++) {
        const account = repo.findOrCreateAccount({ account: 'capacity_' + i, zoneId: config.zoneId ?? 1 });
        const name = '高养成' + String(i).padStart(4, '0');
        const initial = buildInitialSave({ config: { ...config, starter }, data }, { name, career: 1, sex: 1 });
        const role = repo.createRole({ accountId: account.id, zoneId: config.zoneId ?? 1, name, career: 1, sex: 1, realm: 1, lev: initial.lev, gold: initial.gold });
        for (const hero of initial.modules.hero.heroes) hero.stage = 6;
        initial.modules.formation.pos = Object.fromEntries(Array.from({ length: 6 }, (_, n) => [n + 1, n + 1]));
        initial.modules.dungeon = { his: Object.fromEntries(historyIds.map(id => [id, { dungeon_id: id, count: 1, first_time: 1700000000, is_pass_award: 1 }])),
          todayPass: {}, day: '', buyCount: {}, firstAward: [], endlessAward: [], trial: { best: 0, start: 1, next: 1, status: 1, passed: [] } };
        if (rankType === 26) initial.modules.yanshan = cultivatedYanshanSave(i);
        for (const [key, value] of Object.entries(initial.modules)) repo.saveModule(role.rid, key, value);
      }
    });
    return { kind: 'cultivated', synthetic: true, roles: count, heroCount: 88, deployed: 6, heroLevel: 150, heroStar: 10, heroStage: 6, roleLevel: 220, historyCount: historyIds.length,
      ...(rankType === 26 ? { yanshan: { difficulties: [0, 1, 2], stars: [3, 6, 9] } } : {}),
      description: 'All roles are seeded before the first start; not a simulation of earning upgrades. Actual login, battle and persistence use unchanged server handlers.' };
  } finally { db.close(); }
}

export function assertCultivatedLogin(client) {
  const heroes = client.latest.get(20000)?.list;
  assert.equal(heroes?.length, 88, 'cultivated roster must arrive through the real protocol');
  assert.ok(heroes.every(h => Number(h.lev) === 150 && Number(h.star) === 10), 'cultivated levels must survive real login');
}

export function verifyCultivatedPersistence(db, roles, { rankType = 2, zoneId = 1 } = {}) {
  const get = db.prepare('SELECT data FROM role_module WHERE rid=? AND module=?');
  let quick;
  if (rankType === 10) {
    const row = db.prepare('SELECT v FROM global_kv WHERE k=?').get('quickActivity:season:' + zoneId);
    assert.ok(row, 'actual quick season must exist'); quick = JSON.parse(row.v);
    assert.equal(quick.term.local, true); assert.ok(Number.isSafeInteger(quick.term.start)); assert.equal(quick.settled, false);
    assert.equal(Object.keys(quick.scores).length, roles.length);
  }
  for (const { rid, index } of roles) {
    const heroes = JSON.parse(get.get(rid, 'hero').data).heroes;
    assert.equal(heroes.length, 88);
    assert.ok(heroes.every(h => h.lev === 150 && h.star === 10 && h.stage === 6));
    assert.deepEqual(JSON.parse(get.get(rid, 'formation').data).pos, { 1: 1, 2: 2, 3: 3, 4: 4, 5: 5, 6: 6 });
    assert.equal(Object.keys(JSON.parse(get.get(rid, 'dungeon').data).his).length, 1000);
    if (rankType === 26) assert.deepEqual(JSON.parse(get.get(rid, 'yanshan').data), cultivatedYanshanSave(index));
    if (rankType === 10) {
      assert.equal(quick.scores[String(rid)], 1);
      assert.deepEqual(JSON.parse(get.get(rid, 'quickActivity').data), { start: quick.term.start, times: 1, claimed: [] });
    }
  }
  return { verified: roles.length, heroCount: 88, deployed: 6, historyCount: 1000,
    ...(rankType === 10 ? { quickVerified: roles.length, quickTermStart: quick.term.start } : {}),
    ...(rankType === 26 ? { yanshanVerified: roles.length } : {}) };
}
