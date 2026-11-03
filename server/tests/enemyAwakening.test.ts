import assert from 'node:assert/strict';
import { test } from 'node:test';
import { GameData } from '../src/data/configLoader.ts';
import { enemyUnitsFromBriefs, makeBattleRecord } from '../src/game/services/battle.ts';
import { heroAttrs, teamTalentAuraOf } from '../src/game/services/fighting.ts';
import { battleTalentsOf } from '../src/game/services/battleTalents.ts';
import { createHero } from '../src/game/modules/hero.ts';
import { unitHeroes } from '../src/game/services/units.ts';
import { WORLD_DEPS } from '../tools/testEnv.ts';

const data = new GameData('data/config');
function context() {
  const deps: any = WORLD_DEPS(data); deps.config.newbieProtection = { enabled: false };
  const modules: any = { hero: { heroes: [createHero(101010, 1, 100, 1)] }, formation: { pos: { '3': 1 } } };
  const player: any = { rid: 1, name: 'Enemy awakening', row: { rid: 1, lev: 180 },
    get(key: string, init: () => any) { return modules[key] ??= init(); }, readValidated(key: string, validate: (value: unknown) => void) { validate(modules[key]); return modules[key]; } };
  return { player, world: { deps }, session: { player, send() {} } } as any;
}

test('configured enemy awakening selects empowered attributes, passive talents and playback identity', () => {
  const ctx = context();
  const ordinary = enemyUnitsFromBriefs(ctx, [{ base_id: 205140, lev: 100, star: 10, wake_lev: 0 }])[0];
  const awake = enemyUnitsFromBriefs(ctx, [{ base_id: 205140, lev: 100, star: 10, wake_lev: 1 }])[0];
  assert.equal(ordinary.wake_lev, 0); assert.equal(awake.wake_lev, 1);
  assert.equal(ordinary.combatAttrs!.get(98), 1800); assert.equal(awake.combatAttrs!.get(98), 3600);
  assert.equal(ordinary.talents!.enemyDeathSkill!.hpPct, 0); assert.equal(awake.talents!.enemyDeathSkill!.hpPct, 7.5);
  assert.ok(awake.hp_max > ordinary.hp_max); assert.ok(awake.atk > ordinary.atk);
  const record: any = makeBattleRecord(ctx, ctx.player, { type: 7, stageId: 0, sceneId: 101, foeUnits: [awake] });
  assert.equal(record.role_list[1].hero_list[0].wake_lev, 1);
  assert.equal(record.hero_stat.find((h: any) => h.group === 2 && h.id === awake.id).wake_lev, 1);
});

test('real unit 107001 retains every awakened hero, exact empowered stats and realm aura once', () => {
  const ctx = context(), rows = unitHeroes(data, 107001);
  assert.equal(rows.length, 6); assert.equal(rows.filter(row => Number(row.wake_lev) > 0).length, 5);
  const briefs = rows.map(row => ({ base_id: Number(row.hero_base_id), lev: Number(row.lev), star: Number(row.star),
    pos: Number(row.pos), wake_lev: Number(row.wake_lev) || 0 }));
  const foes = enemyUnitsFromBriefs(ctx, briefs);
  const teamAura = teamTalentAuraOf(data, briefs.map(b => ({ ...b, stage: 0 })));
  assert.equal(foes.length, 6);
  for (const [i, foe] of foes.entries()) {
    const brief = briefs[i], base = data.record<any>('hero_data', 'heroBase', brief.base_id);
    const attrs = heroAttrs(data, { ...brief, stage: 0, teamAura }, base);
    assert.equal(foe.wake_lev, brief.wake_lev);
    assert.equal(foe.hp_max, attrs.get(11)); assert.equal(foe.atk, attrs.get(13));
    assert.deepEqual(foe.combatAttrs, attrs);
    assert.deepEqual(foe.talents, battleTalentsOf(data, { ...brief, stage: 0 }));
  }
  assert.equal(foes[2].combatAttrs!.get(22), (teamAura.flat['22'] ?? 0) + 1200);
});

test('missing, negative and nonfinite awakening stay ordinary; explicit positive level is retained', () => {
  for (const value of [undefined, 0, -1, NaN, Infinity]) {
    const unit = enemyUnitsFromBriefs(context(), [{ base_id: 205140, lev: 100, star: 10, wake_lev: value }])[0];
    assert.equal(unit.wake_lev, 0); assert.equal(unit.talents!.enemyDeathSkill!.hpPct, 0);
  }
  const unit = enemyUnitsFromBriefs(context(), [{ base_id: 205140, lev: 100, star: 10, wake_lev: 3 }])[0];
  assert.equal(unit.wake_lev, 3); assert.equal(unit.talents!.enemyDeathSkill!.hpPct, 7.5);
});
