/**
 * 临时诊断 2：把 stage=240 里每个单位**逐帧**的怒气变化与统计打出来，定位那"多出来的 2"。
 *   node tools/_probeAnger2.ts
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
const TARGET = 90004;
const trail: string[] = [];
let sum = 0;
for (const r of rec.round_list ?? []) {
  const plays = [
    ...(r.skill_action_list ?? []).flatMap((a: any) => a.skill_play_list ?? []),
    ...(r.buff_action_list ?? []).flatMap((b: any) => b.buff_play_list ?? []),
  ];
  for (const p of plays as any[]) {
    const tag = `round${r.round} order${p.order}/sub${p.sub_order} self=${p.self_id} target=${p.target_id}`;
    for (const e of p.self_change_effs ?? []) {
      if (Number(p.self_id) === TARGET) {
        const k = Number(e.key);
        trail.push(`  [self ] ${tag} key=${k} val=${e.val}`);
        if (k === 4) sum += Number(e.val);
        if (k === 12) trail.push('         ↑ 清零帧');
      }
    }
    for (const e of p.target_change_effs ?? []) {
      if (Number(p.target_id) === TARGET) {
        trail.push(`  [target] ${tag} key=${Number(e.key)} val=${e.val}`);
        if (Number(e.key) === 4) sum += Number(e.val);
      }
    }
  }
}
const stat = (rec.hero_stat ?? []).find((s: any) => Number(s.id) === TARGET);
console.log(trail.join('\n'));
console.log(`\n帧内 key=4 之和 = ${sum}；hero_stat.add_anger = ${stat?.add_anger}；dec_anger = ${stat?.dec_anger}`);
process.exit(0);
