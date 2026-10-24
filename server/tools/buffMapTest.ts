/** 直接验证技能→buff 的映射是否生效 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { GameData } from '../src/data/configLoader.ts';
import { ourUnits } from '../src/game/services/battle.ts';
import { createHero } from '../src/game/modules/hero.ts';
import { WORLD_DEPS } from './testEnv.ts';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const data = new GameData(path.join(root, 'data', 'config'));

for (const baseId of [204020, 305090, 305050]) {
  const unit = createHero(baseId, 1, 80, 5);
  const modules: Record<string, unknown> = {
    hero: { next_id: 2, heroes: [unit], max_num: 100, buy_count: 0 },
    formation: { pos: { '1': 1 } },
    role: { exp: 0, create_ts: 0, attrs: {}, looks: [], rename_cnt: 0, province: '', city: '', map_id: 0, map_base_id: 0, xpos: 0, ypos: 0 },
  };
  const player: any = {
    row: { rid: 1, name: 'T', lev: 80, zone_id: 1, sex: 1, career: 0, realm: 0, vip_lev: 0, gold: 0 },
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
  const u = ourUnits(ctx, player)[0];
  const heroBase = data.record<Record<string, unknown>>('hero_data', 'heroBase', baseId);
  console.log(`\n${heroBase?.name}(${baseId}) normal_skill=${u.normal_skill} anger_skill=${u.anger_skill}`);
  console.log(`  普攻 buffId=${u.normal_info.buffId}  怒气 buffId=${u.anger_info.buffId}`);
  const angerRow = data.record<Record<string, unknown>>('skill_data', 'skillData', u.anger_skill);
  console.log(`  怒气技 desc: ${String(angerRow?.desc).slice(0, 60)}`);
}
