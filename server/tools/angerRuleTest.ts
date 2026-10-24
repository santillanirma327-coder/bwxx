/**
 * Anger rules check (per official behaviour reported by user):
 *   initial anger comes from base 2 plus the hero's configured attr 83 talent.
 *   this five-star hero gains 2 extra pips at stage 5, not stage 4.
 */
import path from 'node:path';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { GameData } from '../src/data/configLoader.ts';
import { makeBattleRecord } from '../src/game/services/battle.ts';
import { createHero } from '../src/game/modules/hero.ts';
import { WORLD_DEPS } from './testEnv.ts';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const data = new GameData(path.join(root, 'data', 'config'));

function run(stage: number, label: string): void {
  const unit = createHero(105020, 1, 80, 5);
  unit.stage = stage;
  const modules: Record<string, unknown> = {
    hero: { next_id: 2, heroes: [unit], max_num: 100, buy_count: 0 },
    formation: { pos: { '1': 1 } },
    role: { exp: 0, create_ts: 0, attrs: {}, looks: [], rename_cnt: 0, province: '', city: '', map_id: 0, map_base_id: 0, xpos: 0, ypos: 0 },
  };
  const player: any = {
    row: { rid: 1, name: 'T', lev: 60, zone_id: 1, sex: 1, career: 0, realm: 0, vip_lev: 0, gold: 0 },
    rid: 1,
    name: 'T',
    get(mod: string, f: () => unknown) {
      if (modules[mod] === undefined) modules[mod] = f();
      return modules[mod];
    },
    markDirty() {},
    updateRole() {},
  };
  const ctx: any = {
    cmd: 14102,
    data: {},
    session: { player, world: { deps: WORLD_DEPS(data) }, send() {}, reply() {} },
    world: { deps: WORLD_DEPS(data), log: { info() {}, warn() {}, error() {}, debug() {} } },
    reply() {},
  };
  const rec = makeBattleRecord(ctx, player, { type: 1, stageId: 0, sceneId: 0,
    foes: [{ base_id: 105080, lev: 100, star: 5, pos: 1 }] });
  const ourHero = (rec.role_list[0] as any).hero_list[0];
  const rounds = rec.round_list as any[];
  const angerSkill = Number(data.record<any>('hero_data', 'heroBase', unit.base_id)?.anger_skill);
  const turns = rounds.flatMap(r => r.skill_action_list)
    .map(a => a.skill_play_list?.[0]).filter(p => p?.self_group === 1 && p.self_id === unit.id)
    .slice(0, 5).map(p => p.skill_id === angerSkill ? 'ULT' : 'atk');
  const seq = turns.join(' ');
  assert.equal(ourHero.anger, stage >= 5 ? 4 : 2, 'Initial anger follows the fifth-stage talent');
  // 怒气技清零后，需要两次普攻各回2点，随后的一手才再次释放。
  assert.deepEqual(turns, stage >= 5 ? ['ULT', 'atk', 'atk', 'ULT', 'atk'] : ['atk', 'ULT', 'atk', 'atk', 'ULT'], 'Release cycle follows actual actor, not first frame in a round');
  console.log(`${label}`);
  console.log(`  initial anger = ${ourHero.anger}   first 5 actions: ${seq}`);
}

run(0, 'stage=0 (not broken through): expect initial 2, ULT on round 2');
run(4, 'stage=4: expect initial 2, ULT on round 2');
run(5, 'stage=5 talent: expect initial 4, ULT on round 1');
