/** 战报关键字段 dump：验证伤害键、怒气、拆帧（key=2/3 分帧伤害） */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { GameData } from '../src/data/configLoader.ts';
import { makeBattleRecord } from '../src/game/services/battle.ts';
import { createHero } from '../src/game/modules/hero.ts';
import { WORLD_DEPS } from './testEnv.ts';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const data = new GameData(path.join(root, 'data', 'config'));
const unit = createHero(205060, 1, 60, 5);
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
const rec = makeBattleRecord(ctx, player, { type: 1, stageId: 35, sceneId: 0, forceWin: true });
console.log('回合', rec.round);
const rounds = rec.round_list as any[];
for (let ri = 0; ri < Math.min(3, rounds.length); ri++) {
  const r = rounds[ri];
  console.log(`\n--- 第 ${r.round} 回合（动作数 ${r.skill_action_list.length}）`);
  for (const a of r.skill_action_list.slice(0, 4)) {
    for (const sp of a.skill_play_list) {
      console.log(
        `  order=${a.order} sub=${sp.sub_order} skill=${sp.skill_id} self=${sp.self_id}->${sp.target_id}` +
          ` target_effs=${JSON.stringify(sp.target_change_effs)} self_effs=${JSON.stringify(sp.self_change_effs)}`
      );
    }
  }
}
// 统计伤害键分布
const keyCount = new Map<number, number>();
for (const r of rounds) for (const a of r.skill_action_list) for (const sp of a.skill_play_list) {
  for (const e of sp.target_change_effs ?? []) keyCount.set(e.key, (keyCount.get(e.key) ?? 0) + 1);
}
console.log('\ntarget_change_effs 的 key 分布:', [...keyCount.entries()].map(([k, v]) => `key${k}×${v}`).join('  '));
