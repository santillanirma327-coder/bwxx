import assert from 'node:assert/strict';
import { test } from 'node:test';
import { GameData } from '../src/data/configLoader.ts';
import { createHero } from '../src/game/modules/hero.ts';
import { heroAttrs, teamTalentAuraOf } from '../src/game/services/fighting.ts';
import { calcDamage, enemyUnitsFromBriefs, ourUnits, parseSkillForTest } from '../src/game/services/battle.ts';
import { WORLD_DEPS } from '../tools/testEnv.ts';

const data = new GameData('data/config');
const targets = [105010, 205010, 305010, 405010];
const source = (baseId: number, star: number, wake = 1) => ({ ...createHero(baseId, 10, 1, star), wake_lev: wake });

test('awakened realm damage and mitigation auras reach only their configured allies', () => {
  for (const [baseId, star, realm, attr, generic] of [
    [105040, 9, 1, 22, 0], [105130, 7, 1, 22, 0],
    [205050, 10, 2, 23, 0], [205130, 7, 2, 23, 0],
    [405060, 9, 4, 22, 0],
  ]) {
    const aura = teamTalentAuraOf(data, [source(baseId, star)]);
    for (const id of targets) {
      const h = createHero(id, 1, 1, 1);
      const base = data.record<any>('hero_data', 'heroBase', id)!;
      const before = heroAttrs(data, h, base);
      const after = heroAttrs(data, { ...h, teamAura: aura }, base);
      assert.equal((after.get(attr) ?? 0) - (before.get(attr) ?? 0),
        generic + (Number(base.realm) === realm ? 1200 : 0), `source=${baseId}, target=${id}, attr=${attr}`);
    }
  }
});

test('realm talent auras respect star unlocks and their real ordinary and awakened percentages', () => {
  for (const [baseId, star, targetId, attr, ordinary] of [[105040, 9, 105010, 22, 0], [105130, 7, 105010, 22, 1000],
    [205050, 10, 205010, 23, 0], [205130, 7, 205010, 23, 1000], [405060, 9, 405010, 22, 0]]) {
    const h = createHero(targetId, 1, 1, 1);
    const base = data.record<any>('hero_data', 'heroBase', targetId)!;
    const before = heroAttrs(data, h, base);
    for (const [s, expected] of [[source(baseId, star, 0), ordinary], [source(baseId, star - 1, 1), 0]] as const) {
      const aura = teamTalentAuraOf(data, [s]);
      const after = heroAttrs(data, { ...h, teamAura: aura }, base);
      assert.equal((after.get(attr) ?? 0) - (before.get(attr) ?? 0),
        expected + (aura.flat[String(attr)] ?? 0), `source=${baseId}, star=${s.star}, wake=${s.wake_lev}`);
    }
  }
});

test('realm auras from distinct deployed sources add once while ordinary team auras remain intact', () => {
  const sources = [source(105040, 9), source(105130, 7), source(205050, 10), source(405060, 9)];
  const aura = teamTalentAuraOf(data, sources);
  assert.equal(aura.flat['22'], 2000);
  for (const id of targets) {
    const h = createHero(id, 1, 1, 1);
    const base = data.record<any>('hero_data', 'heroBase', id)!;
    const before = heroAttrs(data, h, base);
    const after = heroAttrs(data, { ...h, teamAura: aura }, base);
    assert.equal((after.get(22) ?? 0) - (before.get(22) ?? 0), 2000 + (base.realm === 1 ? 2400 : base.realm === 4 ? 1200 : 0));
    assert.equal((after.get(23) ?? 0) - (before.get(23) ?? 0), 700 + (base.realm === 2 ? 1200 : 0));
  }
  assert.deepEqual(teamTalentAuraOf(data, sources), aura);
});

test('real deployed teams and PvE briefs consume realm auras in both damage directions, excluding bench heroes', () => {
  const team = [createHero(105010, 1, 100, 5), source(105130, 7, 0), source(205130, 7, 0)];
  team[1].id = 2; team[2].id = 3;
  const modules: any = { hero: { heroes: team, next_id: 20, max_num: 100, buy_count: 0 }, formation: { pos: { '1': 1 } } };
  const player: any = { rid: 1, row: { rid: 1, lev: 150 }, get(key: string, init: () => any) { return modules[key] ??= init(); }, readValidated(key: string, validate: (value: unknown) => void) { validate(modules[key]); return modules[key]; } };
  const deps: any = WORLD_DEPS(data); deps.config.newbieProtection = { enabled: false };
  const ctx: any = { world: { deps }, session: { player, world: { deps } } };
  const bench = ourUnits(ctx, player)[0];
  modules.formation.pos['2'] = 2;
  const active = ourUnits(ctx, player)[0];
  assert.equal((active.combatAttrs!.get(22) ?? 0) - (bench.combatAttrs!.get(22) ?? 0), 1000);
  const defender = enemyUnitsFromBriefs(ctx, [{ base_id: 205010, lev: 100, star: 5 }])[0];
  const info = parseSkillForTest('攻击敌方单体，对其造成100%物理伤害');
  assert.ok(calcDamage(active, defender, info, 1, false) > calcDamage(bench, defender, info, 1, false));
  const defended = enemyUnitsFromBriefs(ctx, [{ base_id: 205010, lev: 100, star: 5, pos: 1 },
    { base_id: 205130, lev: 1, star: 7, pos: 2 }, { base_id: 105010, lev: 100, star: 5, pos: 3 }]);
  assert.equal((defended[0].combatAttrs!.get(23) ?? 0) - (defender.combatAttrs!.get(23) ?? 0), 1000);
  assert.ok(calcDamage(active, defended[0], info, 1, false) < calcDamage(active, defender, info, 1, false));
  assert.equal(defended[2].combatAttrs!.get(23), bench.combatAttrs!.get(23));
  assert.equal(team[0].wake_lev, 0);
});
