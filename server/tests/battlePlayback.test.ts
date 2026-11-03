/** Independently replay wire-format HP changes and compare them to server settlement. */
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { GameData } from '../src/data/configLoader.ts';
import { createHero } from '../src/game/modules/hero.ts';
import { makeBattleRecord } from '../src/game/services/battle.ts';
import { WORLD_DEPS } from '../tools/testEnv.ts';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const data = new GameData(path.join(root, 'data/config'));
const screenshotAllies = [105140, 205050, 405140, 105040, 105060, 105050];
const screenshotFoes = [105080, 105020, 105100, 305040, 305120, 305090];

function battle(allies: number[], foes: number[], level: number, foeLevel: number, immuneFixture = false, star = 5, weaponLev = 0, artifacts: number[] = [], transformed = false, foeArtifacts: number[] = [], tactics: number[][] = []): any {
  const heroes = allies.map((id, i) => createHero(id, i + 1, level, star));
  for (const h of heroes) if (weaponLev) h.weapon_list.push({ id: h.id + 100, pos: 1, lev: weaponLev,
    base_id: Number(data.record<any>('hero_weapon_data', 'base_info', h.base_id)?.weapon_id) });
  const modules: any = {
    tactics: { activated: Object.fromEntries(tactics.flat().map(id => [id, 1])),
      wear: Object.fromEntries(tactics.map((ids, i) => [i + 1, Object.fromEntries(ids.map((id, j) => [j + 1, id]))])), activeByColor: {}, bookTaken: {} },
    artifact: { owned: Object.fromEntries(artifacts.map(id => [id, 1])),
      equips: Object.fromEntries(artifacts.map((id, i) => [i + 1, { id, help_id: 0, lev: 100, star: transformed ? 7 : i % 6, change_lev: transformed ? 1 : 0 }])) },
    hero: { next_id: 100, heroes, max_num: 100, buy_count: 0 },
    formation: { pos: Object.fromEntries(heroes.map((h, i) => [i + 1, h.id])) },
  };
  const player: any = {
    row: { rid: 1, name: 'Playback', lev: level, zone_id: 1, vip_lev: 0 },
    rid: 1, name: 'Playback',
    get(mod: string, init: () => unknown) { return modules[mod] ??= init(); },
    readValidated(mod: string, validate: (value: unknown) => void) { validate(modules[mod]); return modules[mod]; },
    markDirty() {}, updateRole() {},
  };
  const deps: any = WORLD_DEPS(data);
  if (immuneFixture) {
    // Controlled fixture for an immune target: no real hero/config file is changed.
    const normal = Number(data.record<any>('hero_data', 'heroBase', allies[0])?.normal_skill);
    deps.data = {
      record(table: string, sheet: string, key: any) {
        const row: any = data.record(table, sheet, key);
        return table === 'skill_data' && Number(key) === normal
          ? { ...row, desc: '攻击敌方单体，对其造成1%物理伤害，并为其添加无敌状态' } : row;
      },
      sheet: data.sheet.bind(data), records: data.records.bind(data),
    };
  }
  deps.config.newbieProtection = { enabled: false };
  const world: any = { deps, log: { info() {}, warn() {}, error() {}, debug() {} } };
  const ctx: any = { world, session: { player, world, send() {}, reply() {} }, reply() {}, data: {} };
  const defenderModules: any = { artifact: { owned: Object.fromEntries(foeArtifacts.map(id => [id, 1])),
    equips: Object.fromEntries(foeArtifacts.map((id, i) => [i + 1, { id, help_id: 0, lev: 100, star: transformed ? 7 : i % 6, change_lev: transformed ? 1 : 0 }])) } };
  const foePlayer: any = { row: { lev: 160 }, get(key: string, init: () => any) { return defenderModules[key] ??= init(); },
    readValidated(key: string, validate: (value: unknown) => void) { validate(defenderModules[key]); return defenderModules[key]; }, markDirty() {} };
  return makeBattleRecord(ctx, player, {
    type: 3, stageId: 0, sceneId: 101,
    foes: foes.map((base_id, i) => ({ base_id, lev: foeLevel, star: 5, pos: i + 1 })),
    ...(artifacts.includes(13020020) ? { ourHp: { '1': 1 } } : {}),
    ...(foeArtifacts.length ? { foePlayer } : {}),
  });
}

function verify(rec: any, label: string) {
  const units = new Map<string, { hp: number; max: number; shield: number; deathSkill?: boolean }>();
  const damage = new Map<string, number>();
  const healing = new Map<string, number>();
  const artifactIds = new Set<string>(rec.role_list.flatMap((r: any) => (r.ga_list ?? []).map((a: any) => `ga:${r.group}:${a.id}`)));
  rec.role_list.forEach((role: any, i: number) => role.hero_list.forEach((h: any) => {
    units.set(`${i + 1}:${h.id}`, { hp: h.hp, max: h.hp_max, shield: 0 });
  }));
  function apply(group: number, id: number, effects: any[], caster: string) {
    for (const eff of effects) {
      if (![2, 3, 5, 26, 27, 31, 41, 44, 14, 13, 39].includes(eff.key)) continue;
      const u = units.get(`${group}:${id}`);
      assert.ok(u, `${label}: effect targets missing actor ${group}:${id}`);
      assert.ok(Number.isFinite(eff.val), `${label}: invalid HP effect`);
      if (eff.key === 14) { u.deathSkill = true; continue; }
      if (eff.key === 39 || eff.key === 13) {
        healing.set(caster, (healing.get(caster) ?? 0) + Math.max(0, eff.val - u.hp));
        u.hp = eff.val; continue;
      }
      if (eff.key === 44) {
        u.shield = Math.max(0, Math.min(u.max, u.shield + eff.val));
        continue;
      }
      let delta = eff.val;
      if (delta < 0 && eff.key !== 31 && eff.key !== 41) {
        const absorbed = Math.min(u.shield, -delta);
        u.shield -= absorbed; delta += absorbed;
      }
      if (delta < 0) damage.set(caster, (damage.get(caster) ?? 0) - delta);
      if (eff.val > 0) healing.set(caster, (healing.get(caster) ?? 0) + eff.val);
      u.hp = Math.max(0, Math.min(u.max, u.hp + delta));
    }
  }
  for (const round of rec.round_list) {
    const actions = [...round.skill_action_list, ...round.buff_action_list].sort((a, b) => a.order - b.order);
    assert.deepEqual(actions.map(a => a.order), actions.map((_, i) => i + 1), `${label}: discontinuous playback`);
    for (const action of actions) {
      const caster = action.skill_play_list?.[0];
      const actor = caster?.self_type === 2 ? undefined : caster ? units.get(`${caster.self_group}:${caster.self_id}`) : undefined;
      if (caster?.self_type === 2) assert.ok(artifactIds.has(`ga:${caster.self_group}:${caster.self_id}`), `${label}: missing artifact actor`);
      else if (caster?.skill_id) assert.ok(actor && (actor.hp > 0 || actor.deathSkill), `${label}: dead actor scheduled in round ${round.round}`);
      for (const p of action.skill_play_list ?? []) {
        assert.ok(units.has(`${p.target_group}:${p.target_id}`), `${label}: missing playback target`);
        const caster = `${p.self_type === 2 ? 'ga:' : ''}${p.self_group}:${p.self_id}`;
        apply(p.self_group, p.self_id, p.self_change_effs, caster);
        apply(p.target_group, p.target_id, p.target_change_effs, caster);
      }
      for (const p of action.buff_play_list ?? []) apply(p.target_group, p.target_id, p.target_change_effs, `${p.caster_group}:${p.caster_id}`);
      if (caster?.skill_id && actor?.deathSkill) actor.deathSkill = false;
    }
  }
  for (const [id, hp] of Object.entries(rec.our_hp_left)) {
    assert.equal(units.get(`1:${id}`)?.hp, hp, `${label}: client HP differs from settlement for hero ${id}`);
  }
  for (const [id, hp] of Object.entries(rec.foe_hp_left)) assert.equal(units.get(`2:${id}`)?.hp, hp, `${label}: defender HP differs for ${id}`);
  for (const stat of rec.hero_stat) {
    if (!stat.id) continue;
    const key = `${stat.group}:${stat.id}`;
    assert.equal(damage.get(key) ?? 0, stat.total_dmg, `${label}: damage statistics differ from playback for ${key}`);
    assert.equal(healing.get(key) ?? 0, stat.total_heal, `${label}: healing statistics differ from playback for ${key}`);
  }
  for (const stat of rec.ga_stat ?? []) {
    const key = `ga:${stat.group}:${stat.id}`;
    assert.equal(damage.get(key) ?? 0, stat.total_dmg, `${label}: artifact damage differs for ${key}`);
    assert.equal(healing.get(key) ?? 0, stat.total_heal, `${label}: artifact healing differs for ${key}`);
  }
  if (rec.result === 1) assert.ok([...units.entries()].filter(([id]) => id.startsWith('2:')).every(([, u]) => u.hp === 0), `${label}: victory while client still shows living enemies`);
}

let count = 0;
for (const level of [60, 100, 160, 200]) for (const foeLevel of [40, 80, 120, 180, 240]) {
  for (const allies of [screenshotAllies, [305020, 305130, 205040, 405040, 105050, 205030]]) {
    verify(battle(allies, screenshotFoes, level, foeLevel), `${allies[0]} level ${level}/${foeLevel}`);
    count++;
  }
}
console.log(`PASS: ${count} battles replay to server HP settlement with continuous actions`);
for (const star of [6, 9, 10]) for (const allies of [screenshotAllies, [105010, 105020, 105030, 105040, 205040, 105100],
  [305020, 305090, 405080, 405120, 205090, 105090]]) {
  verify(battle(allies, screenshotFoes, 160, 180, false, star), `star talents ${allies[0]} star ${star}`);
}
console.log('PASS: nine high-star team battles replay talents, kills, extra attacks and post-action effects');
const immune = battle([205050, 105010], [105080], 100, 200, true);
assert.ok(immune.round_list.flatMap((r: any) => r.skill_action_list).flatMap((a: any) => a.skill_play_list)
  .some((p: any) => p.target_change_effs.some((e: any) => [2, 3].includes(e.key) && e.val === 0)), 'Immune fixture must exercise zero HP loss');
verify(immune, 'immune target');
console.log('PASS: immune target receives zero playback damage, matching server settlement and statistics');
for (const weaponLev of [99, 100]) {
  const rec = battle([305040, 305140, 405130, 105060, 105050, 305030],
    [305040, 305070, 105060, 305020, 405080, 105010], 100, 100, false, 10, weaponLev);
  const opening = rec.round_list[0].buff_action_list.flatMap((a: any) => a.buff_play_list)
    .filter((b: any) => b.buff_id === 1512 && b.action_type === 1);
  assert.equal(opening.length, weaponLev === 100 ? 6 : 0);
  verify(rec, `shield and DOT star 10 weapon ${weaponLev}`);
}
console.log('PASS: shields absorb direct hits and preserve balance during indirect HP loss across multiple rounds');
for (const allies of [[506010, 506020, 305050, 305140, 105130, 105010],
  [105140, 205100, 405030, 305030, 305160, 305100]]) {
  verify(battle(allies, [305030, 506010, 506020, 405040, 105060, 305140], 100, 150, false, 10, 25),
    `weapon followups and demon mechanics ${allies[0]}`);
}
console.log('PASS: exclusive weapon followups, gender branches, demon shields and sleep replay consistently');
for (const allies of [[105160, 105020, 105030, 105040, 205150, 205080],
  [405150, 405030, 305060, 405120, 405040, 405010]]) {
  verify(battle(allies, [305030, 506010, 506020, 405040, 105060, 305140], 100, 150, false, 10, 25),
    `ally events and death mechanics ${allies[0]}`);
}
console.log('PASS: ally critical events, death skills and resurrection replay to settlement');
for (const artifacts of [[13020010, 13020020, 13030010, 13030020, 13040030, 13040060], [13040040, 13020020, 13040030, 13040060],
  [13040020, 13040050, 13040070, 13020020], [13040010, 13040020, 13040050, 13040070]]) {
  const rec = battle(screenshotAllies, screenshotFoes, 160, 180, false, 10, 0, artifacts);
  assert.equal(rec.role_list[0].ga_list.length, artifacts.length);
  assert.ok(rec.round_list.some((r: any) => r.skill_action_list.some((a: any) => a.skill_play_list.some((p: any) => p.self_type === 2))));
  verify(rec, `artifact namespace and HP ${artifacts[0]}`);
}
console.log('PASS: artifact damage, healing and independent actor statistics replay to settlement');
for (const artifacts of [[13040030,13040040,13040060,13040020], [13040010,13040050,13040070]]) {
  const rec = battle(screenshotAllies, screenshotFoes, 160, 180, false, 10, 0, artifacts, true);
  assert.ok(rec.role_list[0].ga_list.every((a: any) => a.change_lev === 1));
  verify(rec, `seven-star transformed artifact HP ${artifacts[0]}`);
}
console.log('PASS: seven transformed artifacts independently replay HP, shields and statistics');
for (const transformed of [false, true]) for (const ids of [[13020010,13020020,13030010,13030020,13040030,13040060],
  [13040010,13040020,13040040,13040050,13040070,13020020]]) {
  verify(battle(screenshotAllies, screenshotFoes, 160, 180, false, 10, 25, ids, transformed, ids), `dual-side artifacts transformed=${transformed} first=${ids[0]}`);
}
console.log('PASS: dual-side ordinary/transformed artifacts replay both HP ledgers and independent statistics');
for (const rows of [
  [[105070,8000102,8000210,8000207],[105020,8000213,8000108,8000320],[105060,8000311,8000309,8000307],
    [105050,8000106,8000212,8000302],[405080,8000306,8000316,8000317],[105010,8000313,8000315,8000314]],
  [[105060,8000206,8000211,8000310],[105050,8000308,8000212,8000106],[105020,8000321,8000322,8000319],
    [105010,8000303,8000305,8000304],[105060,8000110,8000113,8000209],[105070,8000201,8000301,8000102]],
  [[105010,8000101,8000104,8000112],[105060,8000202,8000111,8000205],[305020,8000103,8000318,8000307],
    [105010,8000105,8000114,8000312],[105020,8000109,8000208,8000214],[105060,8000107,8000203,8000204]],
]) for (const enemyLevel of [100,180]) {
  const rec = battle(rows.map(row => row[0]), screenshotFoes, 160, enemyLevel, false, 10, 25,
    [13040030,13040060], true, [13040010,13040020,13040040,13020010], rows.map(row => row.slice(1)));
  verify(rec, `tactics mixed ledger ${rows[0][1]} enemyLevel=${enemyLevel}`);
}
console.log('PASS: all fifty tactics across six mixed battles preserve native HP, shields, continuous orders and statistics');
