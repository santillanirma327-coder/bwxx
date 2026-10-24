/**
 * 临时诊断 3：把 stage=240 里 90004 的**逐回合怒气状态**、以及唯一那次怒气技那一手的目标/伤害打出来。
 *   node tools/_probeAnger3.ts
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { GameData } from '../src/data/configLoader.ts';
import { makeBattleRecord } from '../src/game/services/battle.ts';
import { createHero } from '../src/game/modules/hero.ts';
import { WORLD_DEPS } from './testEnv.ts';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const data = new GameData(path.join(root, 'data', 'config'));
const TEAM = [105080, 105070, 105010, 205030, 204020, 103020];
const heroes = TEAM.map((baseId, i) => ({ baseId, hero: createHero(baseId, i + 1, 120, 6), pos: i + 1 }));
const modules: Record<string, unknown> = {
  hero: { next_id: heroes.length + 1, heroes: heroes.map((h) => h.hero), max_num: 100, buy_count: 0 },
  formation: { pos: Object.fromEntries(heroes.map((h, i) => [String(i + 1), String(i + 1)])) },
  role: { exp: 0, create_ts: 0, attrs: {}, looks: [], rename_cnt: 0, province: '', city: '', map_id: 0, map_base_id: 0, xpos: 0, ypos: 0 },
};
const player: any = {
  row: { rid: 1, name: 'T', lev: 120, zone_id: 1, sex: 1, career: 0, realm: 0, vip_lev: 0, gold: 0 },
  rid: 1,
  name: 'T',
  get(m: string, f: () => unknown) {
    if (modules[m] === undefined) modules[m] = f();
    return modules[m];
  },
  peek(m: string) {
    return modules[m];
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

const rec = makeBattleRecord(ctx, player, { type: 1, stageId: 240, sceneId: 0 }) as any;
const T = 90004;
console.log('开场 role_list 我方/敌方（id → anger, hp）：');
for (const side of rec.role_list ?? []) {
  for (const h of side.hero_list ?? []) console.log(`  id=${h.id} g=${side.group} base=${h.base_id} anger=${h.anger} hp=${h.hp}/${h.hp_max}`);
}
for (const r of rec.round_list ?? []) {
  const plays = [
    ...(r.skill_action_list ?? []).flatMap((a: any) => (a.skill_play_list ?? []).map((p: any) => ({ ...p, kind: 'skill' }))),
    ...(r.buff_action_list ?? []).flatMap((b: any) => (b.buff_play_list ?? []).map((p: any) => ({ ...p, kind: 'buff' }))),
  ];
  const mine = plays.filter((p: any) => Number(p.self_id) === T || Number(p.target_id) === T);
  if (mine.length === 0) continue;
  console.log(`--- round ${r.round} ---`);
  for (const p of mine) {
    console.log(
      `  [${p.kind}] order=${p.order} sub=${p.sub_order} self=${p.self_id} target=${p.target_id} skill=${p.skill_id}` +
        ` selfEffs=${JSON.stringify(p.self_change_effs)} targetEffs=${JSON.stringify(p.target_change_effs)}`
    );
  }
}
const stat = (rec.hero_stat ?? []).find((s: any) => Number(s.id) === T);
console.log(`\nhero_stat: add=${stat?.add_anger} dec=${stat?.dec_anger} dmg=${stat?.total_dmg} is_die=${stat?.is_die}`);
process.exit(0);
