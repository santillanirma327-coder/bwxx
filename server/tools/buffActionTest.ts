/** 验证 buff_action_list 已生成，且 order 与 skill_action_list 对齐 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { GameData } from '../src/data/configLoader.ts';
import { makeBattleRecord } from '../src/game/services/battle.ts';
import { createHero } from '../src/game/modules/hero.ts';
import { WORLD_DEPS } from './testEnv.ts';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const data = new GameData(path.join(root, 'data', 'config'));
const unit = createHero(204020, 1, 80, 5); // 祝融：怒气技带 30% 眩晕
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
const rec = makeBattleRecord(ctx, player, { type: 1, stageId: 30, sceneId: 0, forceWin: true });
console.log(`战斗: ${rec.result === 1 ? '胜' : '败'}，${rec.round} 回合`);
let totalBuff = 0;
for (const r of rec.round_list as any[]) {
  const skillOrders = new Set(r.skill_action_list.map((a: any) => a.order));
  const buffOrders = r.buff_action_list.map((b: any) => b.order);
  totalBuff += r.buff_action_list.length;
  if (r.buff_action_list.length > 0) {
    console.log(`\n第 ${r.round} 回合: 技能动作 ${r.skill_action_list.length} 个（order ${[...skillOrders].join(',')}）`);
    for (const b of r.buff_action_list) {
      const inSkill = skillOrders.has(b.order);
      for (const p of b.buff_play_list) {
        const cfg = data.record<Record<string, unknown>>('skill_buff_data', 'buffData', p.buff_id);
        console.log(
          `  buff order=${b.order}${inSkill ? '(与技能动作同 order ✅)' : ' ⚠️ 技能里没有这个 order'} ` +
            `sub=${p.sub_order} action_type=${p.action_type} buff=${p.buff_id}(${cfg?.name}) ` +
            `duration=${p.duration} caster=${p.caster_id}→target=${p.target_id}`
        );
      }
    }
  }
}
console.log(`\n共 ${totalBuff} 个 buff 动作`);
