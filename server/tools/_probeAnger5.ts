/**
 * 临时诊断 5：那一场里 90004 的**每一手**（含被跳过/治疗/无目标）的怒气变化与落帧情况。
 *   node tools/_probeAnger5.ts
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

const stage = Number(process.argv[2] ?? 380);
const T = Number(process.argv[3] ?? 90003);
const rec = makeBattleRecord(ctx, player, { type: 1, stageId: stage, sceneId: 0 }) as any;
console.log(`stage=${stage} 观察单位 id=${T}`);
for (const side of rec.role_list ?? []) {
  for (const h of side.hero_list ?? []) if (Number(h.id) === T) console.log(`  开场 anger=${h.anger} hp=${h.hp}/${h.hp_max}`);
}
for (const r of rec.round_list ?? []) {
  const plays = [
    ...(r.skill_action_list ?? []).flatMap((a: any) => a.skill_play_list ?? []),
    ...(r.buff_action_list ?? []).flatMap((b: any) => b.buff_play_list ?? []),
  ] as any[];
  const mine = plays.filter((p) => Number(p.self_id) === T || Number(p.target_id) === T);
  const asSelf = plays.some((p) => Number(p.self_id) === T);
  console.log(`--- round ${r.round}：${asSelf ? '该单位有出手帧' : '★ 该单位这一回合没有任何帧（被跳过/没目标？）'}`);
  for (const p of mine) {
    console.log(
      `    self=${p.self_id} target=${p.target_id} skill=${p.skill_id} selfEffs=${JSON.stringify(p.self_change_effs)} targetEffs=${JSON.stringify(p.target_change_effs)}`
    );
  }
}
const stat = (rec.hero_stat ?? []).find((s: any) => Number(s.id) === T);
console.log(`\nhero_stat: add=${stat?.add_anger} dec=${stat?.dec_anger} dmg=${stat?.total_dmg}`);
process.exit(0);
