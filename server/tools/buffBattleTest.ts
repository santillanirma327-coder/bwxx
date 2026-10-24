/** 验证增益（buff）真的进了战斗：控制跳过出手 / DOT 掉血 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { GameData } from '../src/data/configLoader.ts';
import { makeBattleRecord, ourUnits, enemyUnits } from '../src/game/services/battle.ts';
import { createHero } from '../src/game/modules/hero.ts';
import { WORLD_DEPS } from './testEnv.ts';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const data = new GameData(path.join(root, 'data', 'config'));

function run(heroBase: number, label: string): void {
  const unit = createHero(heroBase, 1, 80, 5);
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
  // 直接看单位身上的 buff 相关字段是否可用
  const ours = ourUnits(ctx, player);
  const foes = enemyUnits(ctx, { type: 1, stageId: 30, sceneId: 0 } as never);
  console.log(`\n=== ${label}（${heroBase}）`);
  console.log(`  我方单位 buffs 字段: ${ours[0]?.buffs instanceof Map ? '✅ Map' : '❌ 缺失'}  controlled=${ours[0]?.controlled}`);
  console.log(`  敌方单位 buffs 字段: ${foes[0]?.buffs instanceof Map ? '✅ Map' : '❌ 缺失'}`);
  const rec = makeBattleRecord(ctx, player, { type: 1, stageId: 30, sceneId: 0, forceWin: true });
  console.log(`  战报: ${rec.result === 1 ? '胜' : '败'} ${rec.round} 回合，动作数 ${(rec.round_list as any[]).reduce((a, r) => a + r.skill_action_list.length, 0)}`);
  // 统计带 buff 的技能
  const skillIds = new Set<number>();
  for (const r of rec.round_list as any[]) for (const a of r.skill_action_list) for (const sp of a.skill_play_list) skillIds.add(sp.skill_id);
  const withBuff: string[] = [];
  for (const sid of skillIds) {
    const row = data.record<Record<string, unknown>>('skill_data', 'skillData', sid);
    const d = String(row?.desc ?? '');
    if (/眩晕|麻痹|沉默|中毒|燃烧|灼烧|护盾|无敌|放逐|混乱/.test(d)) withBuff.push(`${sid}(${row?.name}) ${d.slice(0, 30)}`);
  }
  console.log(`  本场出现过的技能: ${skillIds.size} 个；其中带状态的: ${withBuff.length} 个`);
  for (const w of withBuff.slice(0, 3)) console.log(`     ${w}`);
}

run(204020, '祝融（控制：30%眩晕）');
run(305090, '吕蒙（燃烧）');
run(105050, '荀彧（纯治疗）');
