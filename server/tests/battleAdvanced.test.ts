import assert from 'node:assert/strict';
import { test } from 'node:test';
import { GameData } from '../src/data/configLoader.ts';
import { enemyUnitsFromBriefs, makeBattleRecord, parseSkillForTest } from '../src/game/services/battle.ts';
import { createHero } from '../src/game/modules/hero.ts';
import { WORLD_DEPS } from '../tools/testEnv.ts';
import { battleTalentsOf } from '../src/game/services/battleTalents.ts';
import { heroAttrs, teamTalentAuraOf } from '../src/game/services/fighting.ts';
import { weaponTalentDesc, weaponTalentAttrs } from '../src/game/services/weaponTalents.ts';

const data = new GameData('data/config');
function fight(description: string, enemyCount = 2, opts: { normal?: string; hero?: number; stage?: number; foeAnger?: number; foeSkill?: string;
  allies?: number; enemyBase?: number; heroSpeed?: number; heroPos?: number; enemyHp?: number; initialBonus?: number;
  foeShield?: number; foeInvincible?: boolean; star?: number; wake?: number; initialHp?: number;
  foeBuffs?: number[]; foeStar?: number; weaponLev?: number; weaponId?: number } = {}) {
  const baseId = opts.hero ?? 105060;
  const base = data.record<any>('hero_data', 'heroBase', baseId)!;
  const adapter: any = Object.create(data);
  adapter.record = (table: string, sheet: string, key: any) => {
    const row = data.record<any>(table, sheet, key);
    if (table === 'skill_data' && sheet === 'skillData') {
      if (+key === +base.anger_skill) return { ...row, desc: description };
      if (+key === +base.normal_skill && opts.normal) return { ...row, desc: opts.normal };
      if (+key === +(opts.enemyBase ?? 403010) * 10 + 2 && opts.foeSkill) return { ...row, desc: opts.foeSkill };
    }
    if (table === 'hero_data' && sheet === 'heroBase' && row) return {
      ...row, attr: { ...row.attr, '11': String(+key === baseId ? 10000000 : opts.enemyHp ?? 10000000),
        '13': '1000', '33': String(+key === baseId ? opts.heroSpeed ?? 200 : 100),
        ...(opts.initialBonus !== undefined && +key === baseId ? { '83': String(opts.initialBonus) } : {}) },
    };
    return row;
  };
  const heroes = [createHero(baseId, 10, 1, opts.star ?? 5)]; heroes[0].stage = opts.stage ?? 5;
  heroes[0].wake_lev = opts.wake ?? 0;
  if (opts.weaponLev !== undefined) heroes[0].weapon_list.push({ id: 100, pos: 1, lev: opts.weaponLev,
    base_id: opts.weaponId ?? Number(data.record<any>('hero_weapon_data', 'base_info', baseId)?.weapon_id) });
  const pos: Record<string, number> = { [String(opts.heroPos ?? 1)]: 10 };
  for (let i = 0; i < (opts.allies ?? 0); i++) {
    heroes.push(createHero(baseId, 11 + i, 1, 5)); heroes.at(-1)!.stage = 4; pos[String(i + 2)] = 11 + i;
  }
  const modules: any = { hero: { heroes, next_id: 20, max_num: 100, buy_count: 0 }, formation: { pos } };
  const player: any = { rid: 1, name: 'Advanced', row: { rid: 1, lev: 150, gold: 0 },
    get(key: string, init: () => any) { return modules[key] ??= init(); },
    readValidated(key: string, validate: (value: unknown) => void) { validate(modules[key]); return modules[key]; }, markDirty() {} };
  const deps: any = WORLD_DEPS(adapter); deps.config.newbieProtection = { enabled: false };
  deps.config.battle = { damageScale: 1, critRateBase: 0 };
  const ctx: any = { world: { deps }, session: { player, world: { deps }, send() {} } };
  const foes = Array.from({ length: enemyCount }, (_, i) => ({ base_id: opts.enemyBase ?? 403010, lev: 1, star: opts.foeStar ?? 3, pos: i + 1, anger: opts.foeAnger ?? 2 }));
  const foeUnits = opts.foeShield === undefined && !opts.foeInvincible && !opts.foeBuffs
    ? undefined : enemyUnitsFromBriefs(ctx, foes, heroes.length, 10000000, 1000);
  for (const u of foeUnits ?? []) {
    u.shield = opts.foeShield ?? 0; u.invincible = opts.foeInvincible ?? false;
    for (const bid of opts.foeBuffs ?? []) u.buffs.set(bid, { left: 20, src: u, autoId: 900 + bid, duration: 20 });
  }
  const rec: any = makeBattleRecord(ctx, player, { type: 1, stageId: 0, sceneId: 0, foes, foeUnits,
    ...(opts.initialHp !== undefined ? { ourHp: { '10': opts.initialHp } } : {}) });
  const rounds = rec.round_list;
  const skills = (round = 1) => rounds[round - 1].skill_action_list.flatMap((a: any) => a.skill_play_list.map((p: any) => ({ ...p, order: a.order })));
  const buffs = (round = 1) => rounds[round - 1].buff_action_list.flatMap((a: any) => a.buff_play_list.map((p: any) => ({ ...p, order: a.order })));
  return { rec, skills, buffs, base };
}
const type = (p: any) => Number(data.record<any>('skill_buff_data', 'buffData', p.buff_id)?.eff_type);

test('exclusive weapon milestone requires the correct equipped weapon and level 25', () => {
  const hero = createHero(105030, 1, 1, 5);
  const wid = Number(data.record<any>('hero_weapon_data', 'base_info', hero.base_id)?.weapon_id);
  for (const [base_id, lev, active] of [[wid, 24, false], [wid, 25, true], [wid + 10, 100, false]] as const) {
    hero.weapon_list = [{ id: 100, pos: 1, base_id, lev }];
    assert.equal(!!weaponTalentDesc(data, hero), active);
    assert.equal(battleTalentsOf(data, hero).actionAnger, active ? 1 : 0);
  }
});

test('exclusive weapon static effects and deployed crit aura use their real attribute IDs', () => {
  const equipped = (base_id: number, lev = 25) => ({ base_id, weapon_list: [{ base_id:
    Number(data.record<any>('hero_weapon_data', 'base_info', base_id)?.weapon_id), lev }] });
  assert.deepEqual(weaponTalentAttrs(data, equipped(105050)), { '99': 2500 });
  assert.deepEqual(weaponTalentAttrs(data, equipped(105090)), { '98': 2500 });
  assert.deepEqual(weaponTalentAttrs(data, equipped(205040)), { '85': 5000 });
  assert.equal(teamTalentAuraOf(data, [equipped(105020), equipped(105040)]).flat['77'], 5000);
  assert.equal(teamTalentAuraOf(data, [equipped(105020, 24)]).flat['77'] ?? 0, 0);
});

test('weapon action anger is granted after the real action, not after an extra attack', () => {
  const f = fight('攻击敌方单体，对其造成100%物理伤害', 2, { hero: 105030, star: 9, weaponLev: 25 });
  const own = f.skills().filter((p: any) => p.self_id === 10 && p.self_group === 1);
  assert.equal(own.filter((p: any) => p.skill_id === 1050301).length, 1);
  assert.equal(own.filter((p: any) => p.skill_id === 0).flatMap((p: any) => p.target_change_effs)
    .filter((e: any) => e.key === 4).reduce((n: number, e: any) => n + e.val, 0), 1);
});

test('Huang Yueying weapon gifts other allies anger and Fa Zheng checks round-end anger separately', () => {
  const f = fight('攻击敌方单体，对其造成100%物理伤害', 1, { hero: 205060, allies: 1, weaponLev: 25 });
  assert.ok(f.skills().some((p: any) => p.self_id === 10 && p.target_id === 11 && p.skill_id === 0 &&
    p.target_change_effs.some((e: any) => e.key === 4 && e.val === 1)));
  for (const id of [205150, 506010]) {
    const hero = { base_id: id, weapon_list: [{ base_id: Number(data.record<any>('hero_weapon_data', 'base_info', id)?.weapon_id), lev: 25 }] };
    assert.deepEqual(battleTalentsOf(data, hero).roundAngerBelow, { below: 6, add: 2 });
    assert.equal(battleTalentsOf(data, hero).skillAnger, 2);
  }
});

test('weapon probabilities replace the skill chance and Cao Pi loses exactly one target', () => {
  const base = data.record<any>('hero_data', 'heroBase', 105110)!;
  const desc = data.record<any>('skill_data', 'skillData', base.anger_skill)!.desc;
  const ordinary = fight(desc, 6, { hero: 105110 });
  const weapon = fight(desc, 6, { hero: 105110, weaponLev: 25 });
  const targets = (f: any) => f.skills().filter((p: any) => p.self_id === 10 && p.skill_id === base.anger_skill && p.target_group === 2).length;
  assert.equal(targets(weapon), targets(ordinary) - 1);
  const h = { base_id: 205110, weapon_list: [{ base_id: 11205110, lev: 25 }] };
  assert.deepEqual(battleTalentsOf(data, h).statusChance, { name: '眩晕', chance: 65, additive: false });
});

test('Sun Luban female fallback grants two real shields and awakening splits extra male HP loss', () => {
  const base = data.record<any>('hero_data', 'heroBase', 305140)!;
  const desc = data.record<any>('skill_data', 'skillData', base.anger_skill)!.desc;
  const f = fight(desc, 2, { hero: 305140, star: 10, allies: 1, enemyBase: 305030 });
  const shields = f.buffs().filter((p: any) => p.buff_id === 1513 && p.action_type === 1);
  assert.equal(shields.length, 2);
  for (const shield of shields) {
    const hero = f.rec.role_list[0].hero_list.find((h: any) => h.id === shield.target_id);
    assert.equal(shield.target_change_effs[0].val, Math.round(hero.hp_max * 0.21));
  }
  const t = battleTalentsOf(data, { base_id: 305140, star: 10, stage: 5, wake_lev: 1 });
  assert.equal(t.maleSkillHpPct, 10); assert.equal(t.maleHpCountBonusPct, 10);
  assert.equal(t.femaleCleanseCount, 2);
});

test('Deng Ai weapon adds a trait-free normal hit for male fallback only', () => {
  const desc = data.record<any>('skill_data', 'skillData', 1051402)!.desc;
  const f = fight(desc, 1, { hero: 105140, weaponLev: 25 });
  const extra = f.skills().find((p: any) => p.self_id === 10 && p.skill_id === 1051401);
  assert.ok(extra); assert.deepEqual(extra.self_change_effs, []);
  const hpMax = f.rec.role_list[1].hero_list[0].hp_max;
  assert.equal(extra.target_change_effs.find((e: any) => e.key === 2 || e.key === 3).val, -Math.round(hpMax * 0.36));
  const female = fight(desc, 1, { hero: 105140, weaponLev: 25, enemyBase: 305030 });
  assert.equal(female.skills().filter((p: any) => p.self_id === 10 && p.skill_id === 1051401).length, 0);
  assert.ok(female.skills().some((p: any) => p.skill_id === 0 && p.target_id === 10 && p.target_change_effs.some((e: any) => e.key === 4 && e.val === 2)));
});

test('Cao Zhi weapon kill skill does not recurse, spend anger or trigger skill traits', () => {
  const f = fight('攻击敌方单体，对其造成100%法术伤害', 6, { hero: 105130, weaponLev: 25, enemyHp: 100 });
  const own = f.skills().filter((p: any) => p.self_id === 10 && p.self_group === 1 && p.skill_id === 1051302);
  assert.equal(new Set(own.map((p: any) => p.order)).size, 2);
  assert.equal(own.filter((p: any) => p.order !== own[0].order).length, 2);
  assert.ok(own.filter((p: any) => p.order !== own[0].order).every((p: any) => p.self_change_effs.every((e: any) => !e.val)));
});

test('demon Lu Bu refunds real skill spend in first three rounds and casts a percentage-ranked shield', () => {
  const f = fight('攻击敌方单体，对其造成1%物理伤害', 1, { hero: 506020, star: 9, weaponLev: 25, allies: 2 });
  const shield = f.buffs().filter((p: any) => p.buff_id === 308 && p.action_type === 1);
  assert.equal(shield.length, 2);
  assert.ok(f.buffs().some((p: any) => p.buff_id === 1514 && p.target_change_effs.some((e: any) => e.key === 44 && e.val > 0)));
  for (let r = 1; r <= 3; r++) assert.ok(f.skills(r).some((p: any) => p.skill_id === 0 && p.target_id === 10 &&
    p.target_change_effs.some((e: any) => e.key === 4 && e.val === 4)));
  assert.equal(f.skills(4).some((p: any) => p.skill_id === 0 && p.target_id === 10 &&
    p.target_change_effs.some((e: any) => e.key === 4 && e.val === 4)), false);
});

test('demon Zhang Fei damages sleeping skipped turns and breaking sleep deals separate HP loss', () => {
  const desc = '攻击敌方全体，对其造成1%物理伤害，并有100%概率为其添加沉睡状态，持续1回合';
  const skip = fight(desc, 1, { hero: 506010, star: 10 });
  const tick = skip.buffs().find((p: any) => p.buff_id === 10901 && p.action_type === 2 && p.target_change_effs.some((e: any) => e.val < 0));
  assert.ok(tick);
  assert.equal(tick.target_change_effs.find((e: any) => e.key === 27).val, -Math.round(skip.rec.role_list[0].hero_list[0].atk * 1.6));
  const broken = fight(desc, 1, { hero: 506010, star: 9, allies: 3 });
  assert.ok(broken.buffs().some((p: any) => p.buff_id === 10901 && p.action_type === 0));
  assert.ok(broken.skills().some((p: any) => p.skill_id === 0 && p.target_group === 2 &&
    p.target_change_effs.some((e: any) => e.key === 5 && e.val === -Math.round(broken.rec.role_list[1].hero_list[0].hp_max * 0.15))));
});

test('Hua Tuo weapon scales healing by recipient missing HP and Sun Luban gifts highest attack on females', () => {
  const desc = '治疗己方全体，为其恢复90%攻击的生命';
  const ordinary = fight(desc, 1, { hero: 405030, initialHp: 1000000 });
  const weapon = fight(desc, 1, { hero: 405030, initialHp: 1000000, weaponLev: 25 });
  const heal = (f: any) => f.skills().find((p: any) => p.self_id === 10 && p.skill_id === 4050302).target_change_effs[0].val;
  assert.ok(heal(weapon) > heal(ordinary) * 1.4);
  const female = fight('攻击敌方全体，对其造成100%物理伤害', 1, { hero: 305140, enemyBase: 305030, weaponLev: 25 });
  assert.ok(female.skills().some((p: any) => p.skill_id === 0 && p.target_id === 10 && p.target_change_effs.some((e: any) => e.key === 4 && e.val === 2)));
});

test('deployed talent auras add real attack, damage and mitigation without changing the source attributes', () => {
  const h = createHero(101010, 1, 1, 1);
  const base = data.record<any>('hero_data', 'heroBase', h.base_id)!;
  const aura = teamTalentAuraOf(data, [createHero(205050, 2, 1, 10), createHero(205060, 3, 1, 6)]);
  assert.equal(aura.dmgPer, 2000); assert.equal(aura.flat['22'], 2000); assert.equal(aura.flat['23'], 2000);
  const before = heroAttrs(data, h, base); const after = heroAttrs(data, { ...h, teamAura: aura }, base);
  assert.equal(after.get(13), Math.ceil(before.get(13)! * 1.2));
  assert.equal(after.get(22), 2000); assert.equal(after.get(23), 2000);
  assert.deepEqual(heroAttrs(data, h, base), before);
});

test('awakening uses the empowered talent attributes rather than the ordinary talent row', () => {
  const h = createHero(105010, 1, 1, 9);
  const base = data.record<any>('hero_data', 'heroBase', h.base_id)!;
  const ordinary = heroAttrs(data, h, base); const awake = heroAttrs(data, { ...h, wake_lev: 1 }, base);
  assert.equal(ordinary.get(98), 3000); assert.equal(awake.get(98), 4800);
  assert.ok(awake.get(13)! > ordinary.get(13)!); assert.ok(awake.get(11)! > ordinary.get(11)!);
});

test('career-selective auras apply attack and damage to output/control, HP and mitigation to tanks/supports', () => {
  const aura = teamTalentAuraOf(data, [createHero(105150, 2, 1, 10)]);
  for (const id of [105010, 105040, 105050, 105060]) {
    const h = createHero(id, 1, 1, 1); const base = data.record<any>('hero_data', 'heroBase', id)!;
    const before = heroAttrs(data, h, base); const after = heroAttrs(data, { ...h, teamAura: aura }, base);
    if (base.career <= 2) {
      assert.equal(after.get(13), Math.ceil(before.get(13)! * 1.2)); assert.equal(after.get(11), before.get(11));
      assert.equal(after.get(22), 2000); assert.equal(after.get(23), 800);
    } else {
      assert.equal(after.get(11), Math.ceil(before.get(11)! * 1.2)); assert.equal(after.get(13), before.get(13));
      assert.equal(after.get(22) ?? 0, 0); assert.equal(after.get(23), 2800);
    }
  }
});

test('Sun Jian opening invincibility lasts the entire first round and expires before round two', () => {
  for (const heroSpeed of [50, 200]) {
    const f = fight('攻击敌方单体，对其造成100%物理伤害', 2, { hero: 305040, star: 9, heroSpeed });
    const add = f.buffs().find((p: any) => p.buff_id === 10201 && p.action_type === 1);
    const clear = f.buffs().find((p: any) => p.buff_id === 10201 && p.action_type === 0);
    assert.ok(add && clear); assert.ok(add.order < clear.order);
    const attacks = f.skills().filter((p: any) => p.self_group === 2 && p.skill_id > 0);
    assert.ok(attacks.length === 2 && attacks.every((p: any) => p.target_change_effs.some((e: any) => [2,3].includes(e.key) && e.val === 0)));
    assert.ok(attacks.every((p: any) => p.order < clear.order));
    assert.ok(f.skills(2).some((p: any) => p.self_group === 2 && p.target_change_effs.some((e: any) => [2,3].includes(e.key) && e.val < 0)));
  }
});

test('burn-dependent talents increase only damage to burning targets and use awakening upgrade', () => {
  const desc = '攻击敌方单体，对其造成100%物理伤害';
  const direct = (f: any) => -f.skills().find((p: any) => p.self_group === 1 && p.skill_id > 0)
    .target_change_effs.find((e: any) => [2,3].includes(e.key)).val;
  const off = fight(desc, 1, { hero: 305070, star: 6 });
  const on = fight(desc, 1, { hero: 305070, star: 6, foeBuffs: [801] });
  assert.ok(Math.abs(direct(on) / direct(off) - 1.5) < 0.002);
  assert.equal(battleTalentsOf(data, { base_id: 305070, star: 10, stage: 5, wake_lev: 1 }).burnSkillCritPct, 80);
  // Six stars grant two initial anger on their own; suppress it to exercise a normal attack.
  const normal = fight(desc, 1, { hero: 305100, star: 6, stage: 0, initialBonus: -2, foeBuffs: [801] });
  const plain = fight(desc, 1, { hero: 305100, star: 6, stage: 0, initialBonus: -2 });
  assert.equal(normal.skills().find((p: any) => p.self_group === 1 && p.skill_id > 0).skill_id, 3051001);
  assert.ok(direct(normal) > direct(plain) * 1.79);
});

test('missing HP talents scale damage with lost ten-percent steps rather than permanently stacking', () => {
  const desc = '攻击敌方单体，对其造成100%物理伤害';
  const full = fight(desc, 1, { hero: 205080, star: 6 });
  const half = fight(desc, 1, { hero: 205080, star: 6, initialHp: 5000000 });
  const damage = (f: any) => -f.skills().find((p: any) => p.self_group === 1 && p.skill_id > 0)
    .target_change_effs.find((e: any) => [2,3].includes(e.key)).val;
  const h = full.rec.role_list[0].hero_list[0];
  const steps = Math.floor((1 - 5000000 / h.hp_max) * 10);
  assert.ok(Math.abs(damage(half) / damage(full) - (1 + steps * 0.05)) < 0.002);
});

test('Fa Zheng tenth-star anger-based HP loss is independent of direct damage and capped', () => {
  for (const [wake, base, factor] of [[0,2,1],[1,3,1.5]]) {
    for (const anger of [2, 30]) {
      const f = fight('攻击敌方单体，对其造成100%法术伤害', 1, { hero: 205150, star: 10, wake, foeAnger: anger });
      const hit = f.skills().find((p: any) => p.self_group === 1 && p.skill_id === 2051502);
      const follow = f.skills().find((p: any) => p.self_group === 1 && p.skill_id === 0 &&
        p.target_change_effs.some((e: any) => e.key === 5 && e.val < 0));
      assert.ok(follow.order > hit.order);
      const extra = follow.target_change_effs.find((e: any) => e.key === 5);
      assert.equal(extra.val, -Math.round(f.rec.role_list[1].hero_list[0].hp_max * Math.min(15, base + factor * anger) / 100));
    }
  }
});

test('Sun Luban male-specific critical and HP loss do not apply to female fallback', () => {
  const desc = '攻击敌方单体，对其造成100%物理伤害';
  const male = fight(desc, 1, { hero: 305140, star: 9, enemyBase: 403010 });
  const female = fight(desc, 1, { hero: 305140, star: 9, enemyBase: 304020 });
  const hit = (f: any) => f.skills().find((p: any) => p.self_group === 1 && p.skill_id > 0);
  assert.ok(hit(male).target_change_effs.some((e: any) => e.key === 3 && e.val < 0));
  assert.ok(male.skills().some((p: any) => p.self_group === 1 && p.target_change_effs.some((e: any) => e.key === 5 && e.val < 0)));
  assert.ok(!female.skills().some((p: any) => p.self_group === 1 && p.target_change_effs.some((e: any) => e.key === 5 && e.val < 0)));
});

test('Xiahou Dun reflects only direct HP damage at the unlocked rate and attributes it to the defender', () => {
  for (const [star, pct] of [[5, 0], [6, 50], [10, 80]]) {
    const f = fight('攻击敌方单体，对其造成100%物理伤害', 1, { hero: 105060, star, heroSpeed: 50 });
    const hit = f.skills().find((p: any) => p.self_group === 2 && p.target_group === 1);
    const direct = -hit.target_change_effs.find((e: any) => e.key === 2 || e.key === 3).val;
    const reflect = f.skills().find((p: any) => p.self_group === 1 && p.skill_id === 0 && p.target_group === 2 &&
      p.target_change_effs.some((e: any) => e.key === 5 && e.val < 0));
    if (!pct) assert.equal(reflect, undefined);
    else {
      assert.ok(reflect.order > hit.order);
      assert.equal(reflect.target_change_effs[0].val, -Math.round(direct * pct / 100));
    }
  }
});

test('Xun Yu converts direct damage to healing and Dong Zhuo retaliates against normal-attack anger', () => {
  const f = fight('攻击敌方单体，对其造成100%物理伤害', 1, { hero: 105050, star: 6, heroSpeed: 50 });
  const hit = f.skills().find((p: any) => p.self_group === 2 && p.target_group === 1);
  const loss = -hit.target_change_effs.find((e: any) => e.key === 2 || e.key === 3).val;
  const heal = f.skills().find((p: any) => p.self_group === 1 && p.skill_id === 0 && p.target_change_effs.some((e: any) => e.key === 5 && e.val > 0));
  assert.ok(heal.order > hit.order); assert.equal(heal.target_change_effs[0].val, Math.round(loss * 0.16));
  const dong = fight('攻击敌方单体，对其造成100%物理伤害', 1, { hero: 405040, star: 10, heroSpeed: 50 });
  const reduce = dong.skills().find((p: any) => p.self_group === 1 && p.skill_id === 0 && p.target_group === 2);
  assert.ok(reduce.target_change_effs.some((e: any) => e.key === 4 && e.val === -2));
});

test('Da Qiao adds a real persistent heal whose ticks happen at the target turn', () => {
  const f = fight(data.record<any>('skill_data', 'skillData', 3050302)!.desc, 1,
    { hero: 305030, star: 6, heroSpeed: 50 });
  const add = f.buffs().find((p: any) => type(p) === 4 && p.action_type === 1);
  assert.ok(add); assert.equal(add.buff_id, 401); assert.equal(add.duration, 2);
  const tick = f.buffs(2).find((p: any) => p.auto_id === add.auto_id && p.action_type === 2);
  assert.ok(tick.target_change_effs.some((e: any) => e.key === 5 && e.val > 0));
  assert.ok(tick.order < f.skills(2).find((p: any) => p.self_group === 1 && p.skill_id > 0).order);
});

test('star talents use the unlocked detailed rows and upgrade rather than sum replacement effects', () => {
  const t = (base_id: number, star: number) => battleTalentsOf(data, { base_id, star, stage: 5 });
  assert.equal(t(105010, 5).killAnger, 0); assert.equal(t(105010, 6).killAnger, 2);
  assert.equal(t(105010, 9).actionAnger, 0); assert.equal(t(105010, 10).actionAnger, 2);
  assert.equal(t(105020, 6).freeSkillChance, 40); assert.equal(t(105020, 10).freeSkillChance, 64);
  assert.equal(t(105040, 6).invincibleAllyRounds, 2);
});

test('Sima Yi gains kill anger per direct kill and action anger only after a real action', () => {
  const desc = '攻击敌方全体，对其造成10000%物理伤害';
  const low = fight(desc, 2, { hero: 105010, star: 5, enemyHp: 1 });
  const high = fight(desc, 2, { hero: 105010, star: 10, enemyHp: 1 });
  assert.equal(low.rec.hero_stat.find((s: any) => s.id === 10 && s.group === 1).add_anger, 0);
  assert.equal(high.rec.hero_stat.find((s: any) => s.id === 10 && s.group === 1).add_anger, 6);
  const post = high.skills().find((s: any) => s.skill_id === 0 && s.self_id === 10);
  assert.ok(post.order > high.skills().find((s: any) => s.skill_id === high.base.anger_skill).order);
  assert.equal(post.target_change_effs.find((e: any) => e.key === 4).val, 6);
});

test('Zhang Liao ninth star adds one normal attack without basic anger or repeated action anger', () => {
  const desc = data.record<any>('skill_data', 'skillData', 1050302)!.desc;
  const low = fight(desc, 2, { hero: 105030, star: 8 }); const high = fight(desc, 2, { hero: 105030, star: 9 });
  const attacks = (f: any) => f.skills().filter((p: any) => p.self_group === 1 && p.skill_id > 0);
  assert.equal(attacks(high).length, attacks(low).length + 1);
  const extra = attacks(high).find((p: any) => p.skill_id === high.base.normal_skill);
  assert.ok(extra); assert.equal(extra.self_change_effs.some((e: any) => e.key === 9), false);
});

test('Cao Cao free-skill talent retains anger and records only the actual spend', () => {
  const f = fight(data.record<any>('skill_data', 'skillData', 1050202)!.desc, 1, { hero: 105020, star: 10 });
  const skills = f.rec.round_list.flatMap((r: any) => r.skill_action_list).flatMap((a: any) => a.skill_play_list)
    .filter((s: any) => s.self_id === 10 && s.skill_id === f.base.anger_skill);
  const spends = skills.flatMap((s: any) => s.self_change_effs).filter((e: any) => e.key === 9).map((e: any) => e.val);
  assert.ok(spends.includes(0) && spends.includes(-4));
  assert.ok(spends.every((n: number) => n === 0 || n === -4));
});

test('Ma Chao star shield upgrades duration and reduction using detailed talent configuration', () => {
  const desc = data.record<any>('skill_data', 'skillData', 2050402)!.desc;
  const six = fight(desc, 1, { hero: 205040, star: 6 }); const ten = fight(desc, 1, { hero: 205040, star: 10 });
  assert.ok(six.buffs().some((b: any) => b.buff_id === 304 && b.duration === 2 && b.action_type === 1));
  assert.ok(ten.buffs().some((b: any) => b.buff_id === 305 && b.duration === 2 && b.action_type === 1));
});

test('healer skill talents grant post-action anger and Zhang He protects the lowest ally', () => {
  const healer = fight(data.record<any>('skill_data', 'skillData', 1050502)!.desc, 1, { hero: 105050, star: 9 });
  assert.ok(healer.skills().some((p: any) => p.skill_id === 0 && p.target_change_effs.some((e: any) => e.key === 4 && e.val === 1)));
  const shield = fight(data.record<any>('skill_data', 'skillData', 1050402)!.desc, 2, { hero: 105040, star: 6, allies: 1 });
  assert.ok(shield.buffs().some((b: any) => b.buff_id === 702 && b.target_id === 11 && b.duration === 2));
});

test('Dian Wei first-round crit and Deng Ai tenth-star invincibility penetration are active', () => {
  const desc = '攻击敌方单体，对其造成100%物理伤害';
  const crit = fight(desc, 1, { hero: 105090, star: 6 });
  assert.ok(crit.skills().filter((p: any) => p.self_group === 1 && p.target_group === 2)
    .every((p: any) => p.target_change_effs.some((e: any) => e.key === 3 && e.val < 0)));
  const blocked = fight(desc, 1, { hero: 105140, star: 9, foeInvincible: true });
  const hit = fight(desc, 1, { hero: 105140, star: 10, foeInvincible: true });
  const damage = (f: any) => f.skills().find((p: any) => p.self_group === 1 && p.target_group === 2).target_change_effs[0].val;
  assert.ok(damage(blocked) === 0); assert.ok(damage(hit) < 0);
});

test('late stun consumes the next target turn and clears before the following turn', () => {
  const f = fight('攻击敌方单体，对其造成100%物理伤害，并有100%概率为其添加眩晕状态，持续1回合', 1,
    { heroSpeed: 50 });
  assert.ok(f.skills().find((p: any) => p.self_group === 2).skill_id > 0);
  assert.equal(f.skills(2).find((p: any) => p.self_group === 2).skill_id, 0);
  const clear = f.buffs(3).find((p: any) => type(p) === 1 && p.action_type === 0);
  const recovered = f.skills(3).find((p: any) => p.self_group === 2);
  assert.ok(clear && recovered.skill_id > 0 && clear.order < recovered.order);
});

test('burn ticks at target turns, including the application turn only if still pending', () => {
  const desc = '攻击敌方单体，对其造成100%物理伤害，并有100%概率为其添加燃烧状态，持续2回合';
  const early = fight(desc, 1); const late = fight(desc, 1, { heroSpeed: 50 });
  const ticks = (f: any, round: number) => f.buffs(round).filter((p: any) => type(p) === 8 && p.action_type === 2);
  assert.equal(ticks(early, 1).length, 1); assert.equal(ticks(late, 1).length, 0);
  assert.equal(ticks(late, 2).length, 1); assert.equal(ticks(late, 3).length, 1);
  assert.ok(ticks(early, 1)[0].order < early.skills().find((p: any) => p.self_group === 2).order);
  assert.ok(ticks(late, 2)[0].order < late.skills(2).find((p: any) => p.self_group === 2).order);
});

test('one-turn damage reduction protects allies until the next caster turn', () => {
  const desc = data.record<any>('skill_data', 'skillData', 2050402)!.desc;
  const f = fight(desc, 1, { hero: 205040, allies: 1 });
  const adds = f.buffs().filter((p: any) => type(p) === 3 && p.action_type === 1);
  assert.equal(adds.length, 2);
  assert.equal(f.buffs().some((p: any) => type(p) === 3 && p.action_type === 0), false);
  const clear = f.buffs(2).filter((p: any) => type(p) === 3 && p.action_type === 0);
  assert.equal(clear.length, 2);
  assert.ok(clear.every((p: any) => p.order < f.skills(2)[0].order));
  assert.equal(parseSkillForTest(data.record<any>('skill_data', 'skillData', 4050402)!.desc).allyDmgCut!.pct, 30);
});

test('Fa Zheng shield bonus is a separate indirect hit, excluded from drain damage', () => {
  const plain = '攻击敌方单体，对其造成100%物理伤害，其中30%比例会吸收为生命';
  const bonus = plain + '，如果目标具有屏障或吸收护盾状态，则会对其额外造成110%攻击的间接伤害';
  const base = fight(plain, 1, { foeShield: 500, heroSpeed: 50 });
  const extra = fight(bonus, 1, { foeShield: 500, heroSpeed: 50 });
  const hit = (f: any) => f.skills().find((p: any) => p.self_group === 1 && p.target_group === 2);
  assert.equal(hit(base).target_change_effs[0].val, hit(extra).target_change_effs[0].val);
  const indirect = extra.skills().find((p: any) => p.self_group === 1 && p.skill_id === 0 &&
    p.target_change_effs.some((e: any) => e.key === 5 && e.val < 0));
  assert.ok(indirect.order > hit(extra).order);
  assert.equal(indirect.target_change_effs.find((e: any) => e.key === 5).val,
    -Math.round(extra.rec.role_list[0].hero_list[0].atk * 1.1));
  const heal = (f: any) => f.skills().find((p: any) => p.self_group === 1 && p.target_group === 1);
  assert.deepEqual(heal(base).target_change_effs, heal(extra).target_change_effs);
});

test('team elimination ends the action queue without empty attacks, healing or extra anger', () => {
  const f = fight('攻击敌方全体，对其造成10000%物理伤害，施放技能后会再次施放普攻（再次施放的普攻不会增加怒气）', 3,
    { enemyHp: 1, allies: 2 });
  assert.equal(f.rec.result, 1); assert.equal(f.rec.round_list.length, 1);
  assert.equal(f.rec.round_list[0].skill_action_list.length, 1);
  const stats = f.rec.hero_stat.filter((s: any) => s.id && !(s.group === 1 && s.id === 10));
  assert.ok(stats.every((s: any) => s.add_anger === 0 && s.dec_anger === 0));
});

test('starting anger follows BWXX fifth-stage talent, not fourth-stage hardcoding', () => {
  const desc = '攻击敌方单体，对其造成100%物理伤害';
  const four = fight(desc, 1, { stage: 4 }); const five = fight(desc, 1, { stage: 5 });
  assert.equal(four.rec.role_list[0].hero_list[0].anger, 2);
  assert.equal(five.rec.role_list[0].hero_list[0].anger, 4);
  assert.equal(four.skills()[0].skill_id, four.base.normal_skill);
  assert.equal(five.skills()[0].skill_id, five.base.anger_skill);
});

test('paralysis blocks normal attacks but permits an available anger skill', () => {
  const desc = '攻击敌方全体，对其造成100%物理伤害，并有100%概率为其添加麻痹状态，持续1回合';
  const low = fight(desc, 2, { foeAnger: 2 }); const full = fight(desc, 2, { foeAnger: 4 });
  assert.ok(low.skills().filter((p: any) => p.self_group === 2).every((p: any) => p.skill_id === 0));
  assert.ok(full.skills().filter((p: any) => p.self_group === 2).every((p: any) => p.skill_id === 4030102));
  const status = full.buffs().filter((p: any) => type(p) === 5 && p.action_type === 1);
  assert.equal(status.length, 2);
  assert.ok(status.every((p: any) => p.order < full.skills().find((s: any) => s.self_group === 2 && s.self_id === p.target_id).order));
});

test('confusion deals friendly normal damage and does not turn into a skipped turn', () => {
  const f = fight('攻击敌方全体，对其造成100%物理伤害，并有100%概率为其添加混乱状态，持续1回合');
  const confused = f.skills().filter((p: any) => p.self_group === 2);
  assert.equal(confused.length, 2);
  assert.ok(confused.every((p: any) => p.skill_id === 4030101 && p.target_group === 2 && p.target_id !== p.self_id));
});

test('target anger reduction is reflected in both playback and the affected unit statistics', () => {
  const f = fight('攻击敌方单体，对其造成100%物理伤害，使其怒气减少2点', 1);
  const hit = f.skills().find((p: any) => p.self_group === 1);
  assert.ok(hit.target_change_effs.some((e: any) => e.key === 4 && e.val === -2));
  for (const stat of f.rec.hero_stat.filter((s: any) => s.id)) {
    const total = f.rec.round_list.flatMap((r: any) => r.skill_action_list).flatMap((a: any) => a.skill_play_list)
      .filter((p: any) => p.target_id === stat.id && p.target_group === stat.group)
      .flatMap((p: any) => p.target_change_effs).filter((e: any) => e.key === 4 && e.val < 0)
      .reduce((n: number, e: any) => n - e.val, 0);
    assert.equal(stat.dec_anger, total);
  }
});

test('extra normal attack has its own consecutive action and grants no basic anger', () => {
  const f = fight('攻击敌方单体，对其造成100%物理伤害，施放技能后会再次施放普攻（再次施放的普攻不会增加怒气）', 1);
  const ours = f.skills().filter((p: any) => p.self_group === 1);
  assert.equal(ours.length, 2); assert.equal(ours[0].skill_id, f.base.anger_skill); assert.equal(ours[1].skill_id, f.base.normal_skill);
  assert.equal(ours[1].self_change_effs.some((e: any) => e.key === 9), false);
  for (const r of f.rec.round_list) {
    const orders = [...r.skill_action_list, ...r.buff_action_list].map(a => a.order).sort((a, b) => a - b);
    assert.deepEqual(orders, orders.map((_, i) => i + 1));
  }
});

test('poison uses the skill-specific eighty-percent tick; tearing ticks at round end', () => {
  const poison = fight('攻击敌方全体，对其造成100%物理伤害，并有100%概率为其添加中毒状态，持续2回合\n【中毒】：每回合受到施放者攻击力80%的伤害');
  const added = poison.buffs().find((p: any) => type(p) === 2 && p.action_type === 1);
  assert.ok(added);
  const atk = poison.rec.role_list[0].hero_list[0].atk;
  const tick = poison.buffs(2).find((p: any) => p.auto_id === added.auto_id && p.action_type === 2);
  assert.equal(tick.target_change_effs[0].val, -Math.round(atk * 0.8));
  const tear = fight('攻击敌方全体，对其造成100%物理伤害，并有100%概率为其添加撕裂状态，持续2回合');
  const tick42 = tear.buffs().filter((p: any) => type(p) === 42 && p.action_type === 2);
  assert.equal(tick42.length, 2);
  assert.ok(tick42.every((p: any) => p.order > Math.max(...tear.skills().map((s: any) => s.order))));
});

test('link damage is split across linked allies and fatigue applies after acting', () => {
  const link = fight('攻击敌方生命最少的1名单位，对其造成100%物理伤害，并为其添加链接符状态，持续2回合', 2,
    { normal: '攻击敌方全体，对其造成100%物理伤害' });
  const linked = link.buffs().find((p: any) => type(p) === 24 && p.action_type === 1);
  const transferred = link.buffs(2).find((p: any) => type(p) === 24 && p.action_type === 2);
  assert.ok(linked && transferred); assert.equal(transferred.target_id, linked.target_id);
  const direct = link.skills(2).find((p: any) => p.self_group === 1 && p.target_id !== linked.target_id);
  const directLoss = -direct.target_change_effs.find((e: any) => e.key === 2 || e.key === 3).val;
  assert.equal(transferred.target_change_effs[0].val, -Math.round(directLoss * 0.4));
  const fatigue = fight('攻击敌方全体，对其造成100%物理伤害，并为其添加疲劳状态，持续1回合');
  const afterAct = fatigue.buffs().filter((p: any) => type(p) === 33 && p.action_type === 2 &&
    p.target_change_effs.some((e: any) => e.key === 27 && e.val < 0));
  assert.equal(afterAct.length, 2);
  const atk = fatigue.rec.role_list[0].hero_list[0].atk;
  for (const tick of afterAct) {
    assert.equal(tick.target_change_effs[0].val, -Math.round(atk * 1.6));
    assert.ok(tick.order > fatigue.skills().find((s: any) => s.self_id === tick.target_id).order);
  }
});

test('gender fallback has independent damage and does not contaminate the primary branch', () => {
  const row = data.record<any>('skill_data', 'skillData', 1051402)!;
  const info = parseSkillForTest(row.desc, row.act_type);
  assert.equal(info.rate, 27800); assert.equal(info.fewerTargetBonus, 0);
  assert.equal(info.fallback!.rate, 17800); assert.equal(info.fallback!.fewerTargetBonus, 24);
  const f = fight(row.desc, 2, { hero: 105140 }); // All enemies are male.
  assert.equal(f.buffs().some((p: any) => type(p) === 26 && p.action_type === 1), false);
  assert.equal(f.skills().filter((p: any) => p.self_group === 1).length, 2);
});

test('sleep is removed only after three subsequent direct attacks', () => {
  const desc = '攻击敌方全体，对其造成100%物理伤害，并有100%概率为其添加沉睡状态，持续1回合';
  const two = fight(desc, 1, { allies: 2 }); const three = fight(desc, 1, { allies: 3 });
  assert.equal(two.skills().find((p: any) => p.self_group === 2).skill_id, 0);
  const clear = three.buffs().find((p: any) => type(p) === 38 && p.action_type === 0);
  assert.ok(clear); assert.equal(three.skills().find((p: any) => p.self_group === 2).skill_id, 4030101);
  assert.equal(three.skills().filter((p: any) => p.self_group === 1 && p.order < clear.order).length, 4);
});

test('suppression blocks ally anger gifts while basic anger still works', () => {
  const f = fight('攻击敌方全体，对其造成100%物理伤害，并有100%概率为其添加压制状态，持续1回合', 2,
    { foeAnger: 4, foeSkill: '攻击敌方单体，对其造成100%物理伤害，并使己方其他武将怒气增加1点' });
  assert.equal(f.buffs().filter((p: any) => type(p) === 31 && p.action_type === 1).length, 2);
  assert.equal(f.skills().filter((p: any) => p.self_group === 2).some((p: any) => p.target_group === 2 && p.target_change_effs.some((e: any) => e.key === 4 && e.val > 0)), false);
  assert.ok(f.skills(2).filter((p: any) => p.self_group === 2).every((p: any) => p.self_change_effs.some((e: any) => e.key === 9 && e.val === 2)));
});

test('conditional Sun Luban heal never becomes unconditional and triggers on a burning kill', () => {
  const desc = data.record<any>('skill_data', 'skillData', 3051402)!.desc;
  const fallback = parseSkillForTest(desc).fallback!;
  assert.equal(fallback.burnHealPct, 21); assert.equal(fallback.healTarget, 'none');
  const noBurn = fight(desc, 1, { hero: 305140, enemyBase: 102010 });
  assert.equal(noBurn.skills().some((p: any) => p.target_group === 1 && p.target_change_effs.some((e: any) => e.key === 5)), false);
  const burn = fight(desc, 1, { hero: 305140, enemyBase: 102010, stage: 4, enemyHp: 12000,
    normal: '攻击敌方单体，对其造成95%物理伤害，并为其添加燃烧状态，持续2回合' });
  const healed = burn.skills(2).filter((p: any) => p.self_group === 1 && p.target_group === 1 && p.target_change_effs.some((e: any) => e.key === 5 && e.val > 0));
  assert.equal(healed.length, 1);
  assert.equal(burn.rec.hero_stat.find((p: any) => p.group === 2 && p.id).is_die, 1);
});

test('Cao Pi anger requires more than three targets; all-anger skill consumes overflow', () => {
  const desc = data.record<any>('skill_data', 'skillData', 1051102)!.desc;
  const three = fight(desc, 3, { hero: 105110 }); const four = fight(desc, 6, { hero: 105110, heroPos: 2 });
  assert.equal(three.skills().find((p: any) => p.self_group === 1).self_change_effs.some((e: any) => e.key === 4), false);
  // Position 2's splash has four adjacent targets in a full 3x2 formation.
  const splash = four.skills().filter((p: any) => p.self_group === 1);
  assert.equal(splash.length, 4);
  assert.ok(splash[0].self_change_effs.some((e: any) => e.key === 4 && e.val === 2));
  const demon = fight(data.record<any>('skill_data', 'skillData', 5050102)!.desc, 3,
    { hero: 505010, initialBonus: 7 });
  const start = demon.rec.role_list[0].hero_list[0].anger;
  assert.ok(start > 4);
  assert.ok(demon.skills().find((p: any) => p.self_group === 1).self_change_effs.some((e: any) => e.key === 9 && e.val === -start));
});

test('Lu Su alternate stun spelling applies a real stun buff', () => {
  const desc = '攻击敌方纵排，对其造成212%法术伤害，并有100%的概率为其添加晕眩状态，持续1回合';
  const f = fight(desc, 1, { hero: 305120 });
  assert.equal(f.buffs().filter((p: any) => type(p) === 1 && p.action_type === 1).length, 1);
  assert.equal(f.skills().find((p: any) => p.self_group === 2).skill_id, 0);
});
