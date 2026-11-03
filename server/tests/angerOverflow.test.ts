import assert from 'node:assert/strict';
import { test } from 'node:test';
import { GameData } from '../src/data/configLoader.ts';
import { makeBattleRecord } from '../src/game/services/battle.ts';
import { createHero } from '../src/game/modules/hero.ts';
import { WORLD_DEPS } from '../tools/testEnv.ts';

test('overflow survives fixed four-point skill cost and extra gains are counted separately', () => {
  const data = new GameData('data/config');
  const hero = createHero(101010, 1, 100, 1);
  const saves: Record<string, any> = { hero: { heroes: [hero] }, formation: { pos: { '1': 1 } } };
  const player: any = {
    row: { rid: 1, name: 'Anger', lev: 100, zone_id: 1, gold: 0 }, rid: 1, name: 'Anger',
    get(name: string, factory: () => any) { return saves[name] ??= factory(); }, readValidated(name: string, validate: (value: unknown) => void) { validate(saves[name]); return saves[name]; }, markDirty() {}, updateRole() {},
  };
  const deps: any = WORLD_DEPS(data);
  deps.config.newbieProtection = { enabled: false };
  deps.data = {
    sheet: data.sheet.bind(data), records: data.records.bind(data),
    record(table: string, sheet: string, key: any) {
      const row = data.record<any>(table, sheet, key);
      return table === 'skill_data' && Number(key) === 1010101
        ? { ...row, desc: '攻击敌方单体，对其造成1%物理伤害，并使自己怒气增加3点' } : row;
    },
  };
  const world: any = { deps };
  const ctx: any = { world, session: { player, world, send() {} } };
  const record: any = makeBattleRecord(ctx, player, { type: 3, stageId: 0, sceneId: 101,
    foes: [{ base_id: 201010, lev: 100, star: 1, pos: 1, anger: 8 }] });
  assert.equal(record.role_list[1].hero_list[0].anger, 8, 'Opening snapshot must retain eight anger');
  const actions = record.round_list.flatMap((r: any) => r.skill_action_list);
  const enemy = actions.filter((a: any) => a.skill_play_list[0].self_group === 2);
  assert.ok(enemy.length >= 2);
  assert.deepEqual(enemy.slice(0, 2).map((a: any) => a.skill_play_list[0].skill_id), [2010102, 2010102]);
  for (const action of enemy.slice(0, 2)) {
    assert.deepEqual(action.skill_play_list[0].self_change_effs, [{ key: 9, val: -4 }]);
  }
  const ours = actions.filter((a: any) => a.skill_play_list[0].self_group === 1);
  assert.equal(ours[0].skill_play_list[0].skill_id, 1010101);
  assert.equal(ours[1].skill_play_list[0].skill_id, 1010102);
  let anger = 2;
  for (const play of ours[0].skill_play_list) {
    for (const effect of play.self_change_effs) if ([4, 9].includes(effect.key)) anger += effect.val;
  }
  assert.equal(anger, 7, 'Normal +2 and extra +3 must not be capped at four');
  for (const play of ours[1].skill_play_list) {
    for (const effect of play.self_change_effs) if ([4, 9].includes(effect.key)) anger += effect.val;
  }
  assert.equal(anger, 3, 'Skill must retain three overflow points');
  const stat = record.hero_stat.find((s: any) => s.group === 1 && s.id === 1);
  const extraGains = ours.flatMap((a: any) => a.skill_play_list).flatMap((p: any) => p.self_change_effs)
    .filter((e: any) => e.key === 4 && e.val > 0).reduce((sum: number, e: any) => sum + e.val, 0);
  assert.ok(extraGains >= 3);
  assert.equal(stat.add_anger, extraGains);
  assert.equal(stat.dec_anger, 0, 'Ordinary skill costs are not extra anger reduction');
});
