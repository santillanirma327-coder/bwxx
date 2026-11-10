// Synthetic load fixtures; never import into the production startup path.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { GUILD_POST, postToClient } from '../src/game/services/guildState.ts';

export function cultivatedTrialProgress(index) {
  assert.ok(Number.isInteger(index) && index > 0 && index <= 1000);
  const start = Math.max(1, index - 10);
  return {best: index, start, next: start, status: 1, passed: []};
}

export function cultivatedHardTowerProgress(index) {
  assert.ok(Number.isInteger(index) && index > 0 && index <= 1000);
  return {hard_pass: index, day: '', free_used: 0, buy: 0, buy_used: 0, draws: [], emb: {}};
}

export function cultivatedCountryHistory(index, rankType) {
  assert.ok(Number.isInteger(index) && index > 0 && index <= 600);
  assert.ok([21, 22, 23, 24].includes(rankType));
  const id = (rankType + 87) * 10000 + index;
  return {[id]: {dungeon_id: id, count: 1, first_time: 1700000000, is_pass_award: 1}};
}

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
  const country = [21, 22, 23, 24].includes(rankType);
  assert.ok(!country || count <= 600, 'country fixture supports configured floors 1..600');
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
  const guildRoles = [], guildGroups = [];
  try {
    db.tx(() => {
      for (let i = 1; i <= count; i++) {
        const account = repo.findOrCreateAccount({ account: 'capacity_' + i, zoneId: config.zoneId ?? 1 });
        const name = '高养成' + String(i).padStart(4, '0');
        const initial = buildInitialSave({ config: { ...config, starter }, data }, { name, career: 1, sex: 1 });
        const role = repo.createRole({ accountId: account.id, zoneId: config.zoneId ?? 1, name, career: 1, sex: 1, realm: 1, lev: initial.lev, gold: initial.gold });
        if (rankType === 6) guildRoles.push(role);
        for (const hero of initial.modules.hero.heroes) hero.stage = 6;
        initial.modules.formation.pos = Object.fromEntries(Array.from({ length: 6 }, (_, n) => [n + 1, n + 1]));
        initial.modules.dungeon = { his: Object.fromEntries(historyIds.map(id => [id, { dungeon_id: id, count: 1, first_time: 1700000000, is_pass_award: 1 }])),
          todayPass: {}, day: '', buyCount: {}, firstAward: [], endlessAward: [], trial: { best: 0, start: 1, next: 1, status: 1, passed: [] } };
        if (rankType === 5) initial.modules.dungeon.trial = cultivatedTrialProgress(i);
        if (country) {
          const history = cultivatedCountryHistory(i, rankType);
          assert.ok(data.record('dungeon_data', 'baseConfig', Object.keys(history)[0]), 'fixture country stage must exist in the real configuration');
          Object.assign(initial.modules.dungeon.his, history);
        }
        if (rankType === 25) {
          assert.ok(data.record('hard_tower_data', '2', i), 'fixture hard stage must exist in the real configuration');
          initial.modules.rgman = cultivatedHardTowerProgress(i);
        }
        if (rankType === 26) initial.modules.yanshan = cultivatedYanshanSave(i);
        for (const [key, value] of Object.entries(initial.modules)) repo.saveModule(role.rid, key, value);
      }
      if (rankType === 6) for (let offset = 0; offset < guildRoles.length; offset += 10) {
        const members = guildRoles.slice(offset, offset + 10), leader = members[0], id = 8000000 + offset / 10;
        const name = '合成军团' + String(offset / 10 + 1).padStart(4, '0'), now = Math.floor(Date.now() / 1000);
        repo.saveGuild({id, name, lev: 1, exp: 0, board: '', banner: '', flagId: 1, joinType: 0, joinLev: 18, leaderId: leader.rid, createTime: now,
          members: Object.fromEntries(members.map((role, i) => [role.rid, {rid: role.rid, post: i === 0 ? GUILD_POST.leader : GUILD_POST.member, value: 0, dailyValue: 0, enterTime: now, lastLogin: now}])),
          applies: [], skills: {}, logs: []});
        for (const member of members) repo.updateRoleFields(member.rid, {guild_id: id, guild_name: name,
          guild_job: postToClient(member.rid === leader.rid ? GUILD_POST.leader : GUILD_POST.member)});
        guildGroups.push({id, name, leaderRid: leader.rid, leaderName: leader.name, members: members.map(role => role.rid)});
      }
    });
    return { kind: 'cultivated', synthetic: true, roles: count, heroCount: 88, deployed: 6, heroLevel: 150, heroStar: 10, heroStage: 6, roleLevel: 220, historyCount: historyIds.length + (country ? 1 : 0),
      ...(country ? {country: {syntheticProgress: true, rankType, minimum: 1, maximum: count}} : {}),
      ...(rankType === 5 ? { trial: { syntheticProgress: true, minimum: 1, maximum: count } } : {}),
      ...(rankType === 25 ? { hardTower: { syntheticProgress: true, minimum: 1, maximum: count } } : {}),
      ...(rankType === 26 ? { yanshan: { difficulties: [0, 1, 2], stars: [3, 6, 9] } } : {}),
      ...(rankType === 6 ? { guild: { syntheticMembership: true, groupSize: 10, groups: guildGroups } } : {}),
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
  const country = [21, 22, 23, 24].includes(rankType), historyCount = country ? 1001 : 1000;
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
    const dungeon = JSON.parse(get.get(rid, 'dungeon').data);
    assert.equal(Object.keys(dungeon.his).length, historyCount);
    if (country) assert.deepEqual(Object.fromEntries(Object.entries(dungeon.his).filter(([id]) => Number(id) >= 1080000 && Number(id) < 1120000)), cultivatedCountryHistory(index, rankType));
    if (rankType === 5) assert.deepEqual(JSON.parse(get.get(rid, 'dungeon').data).trial, cultivatedTrialProgress(index));
    if (rankType === 25) assert.deepEqual(JSON.parse(get.get(rid, 'rgman').data), cultivatedHardTowerProgress(index));
    if (rankType === 26) assert.deepEqual(JSON.parse(get.get(rid, 'yanshan').data), cultivatedYanshanSave(index));
    if (rankType === 10) {
      assert.equal(quick.scores[String(rid)], 1);
      assert.deepEqual(JSON.parse(get.get(rid, 'quickActivity').data), { start: quick.term.start, times: 1, claimed: [] });
    }
    if (rankType === 6) {
      assert.ok(Number.isInteger(index) && index > 0);
      const row = db.prepare('SELECT guild_id,zone_id,guild_name,guild_job FROM role WHERE rid=?').get(rid);
      assert.equal(row.guild_id, 8000000 + Math.floor((index - 1) / 10)); assert.equal(row.zone_id, zoneId);
      assert.equal(row.guild_name, '合成军团' + String(Math.floor((index - 1) / 10) + 1).padStart(4, '0'));
      assert.equal(row.guild_job, postToClient((index - 1) % 10 === 0 ? GUILD_POST.leader : GUILD_POST.member));
    }
  }
  if (rankType === 6) {
    const sorted = roles.toSorted((a, b) => a.index - b.index), guilds = db.prepare('SELECT * FROM guild ORDER BY guild_id').all();
    assert.equal(guilds.length, Math.ceil(roles.length / 10));
    for (let i = 0; i < guilds.length; i++) {
      const members = sorted.slice(i * 10, i * 10 + 10), guild = guilds[i], saved = JSON.parse(guild.members);
      assert.equal(guild.guild_id, 8000000 + i); assert.equal(guild.leader_id, members[0].rid);
      assert.deepEqual(Object.keys(saved).map(Number).sort((a, b) => a - b), members.map(role => Number(role.rid)).sort((a, b) => a - b));
      for (const [j, member] of members.entries()) {
        assert.equal(saved[String(member.rid)].rid, Number(member.rid));
        assert.equal(saved[String(member.rid)].post, j === 0 ? GUILD_POST.leader : GUILD_POST.member);
      }
    }
  }
  return { verified: roles.length, heroCount: 88, deployed: 6, historyCount,
    ...(country ? {countryVerified: roles.length, rankType} : {}),
    ...(rankType === 5 ? { trialVerified: roles.length } : {}),
    ...(rankType === 25 ? { hardTowerVerified: roles.length } : {}),
    ...(rankType === 10 ? { quickVerified: roles.length, quickTermStart: quick.term.start } : {}),
    ...(rankType === 6 ? { guildVerified: roles.length, guildCount: Math.ceil(roles.length / 10) } : {}),
    ...(rankType === 26 ? { yanshanVerified: roles.length } : {}) };
}

/** Independent SQL-only oracle after shutdown; the adapter has no write methods. */
export async function readCultivatedGuildPowers(db, zoneId = 1) {
  const [{Repo}, {Player}, {GameData}, {computeFightCapacity}, {previewPlayer}] = await Promise.all([
    import('../src/db/repo.ts'), import('../src/game/player.ts'), import('../src/data/configLoader.ts'),
    import('../src/game/modules/role.ts'), import('../src/game/services/previewPlayer.ts'),
  ]);
  const repo = new Repo({get: (sql, ...args) => db.prepare(sql).get(...args), all: (sql, ...args) => db.prepare(sql).all(...args)});
  const data = new GameData('data/config'), roles = new Map(repo.allRoles(zoneId).map(row => [row.rid, row]));
  return repo.allGuilds().flatMap(guild => {
    if (!roles.has(guild.leader_id)) return [];
    const members = Object.keys(JSON.parse(guild.members)).map(Number).map(rid => roles.get(rid)).filter(row => row?.guild_id === guild.guild_id);
    const power = members.reduce((sum, row) => sum + computeFightCapacity(previewPlayer(new Player(repo, row)), data), 0);
    assert.ok(Number.isSafeInteger(power) && power > 0);
    return [{id: guild.guild_id, power, leaderRid: guild.leader_id, members: members.length}];
  }).sort((a, b) => b.power - a.power || a.id - b.id).map((row, i) => ({...row, rank: i + 1}));
}
