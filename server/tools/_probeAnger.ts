/**
 * 临时诊断：找出 `hero_stat.add_anger` 与帧里 `key=4` 之和为何不一致（哪几个单位、差多少）。
 *   node tools/_probeAnger.ts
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
const TEAM = [
  { baseId: 105080 },
  { baseId: 105070 },
  { baseId: 105010 },
  { baseId: 205030 },
  { baseId: 204020 },
  { baseId: 103020 },
];
const heroes = TEAM.map((t, i) => ({ ...t, hero: createHero(t.baseId, i + 1, 120, 6), pos: i + 1 }));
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

const STAGES = [400, 380, 360, 340, 320, 300, 280, 260, 240, 220, 200, 180, 160, 140, 120, 100];
let mismatch = 0;
for (const stage of STAGES) {
  const rec = makeBattleRecord(ctx, player, { type: 1, stageId: stage, sceneId: 0 }) as any;
  const angry = new Map<number, number>();
  let ult = new Set<number>();
  for (const r of rec.round_list ?? []) {
    const plays = [
      ...(r.skill_action_list ?? []).flatMap((a: any) => a.skill_play_list ?? []),
      ...(r.buff_action_list ?? []).flatMap((b: any) => b.buff_play_list ?? []),
    ];
    for (const p of plays as any[]) {
      for (const e of p.self_change_effs ?? []) {
        if (Number(e.key) === 4) angry.set(Number(p.self_id), (angry.get(Number(p.self_id)) ?? 0) + Number(e.val));
        if (Number(e.key) === 12) ult.add(Number(p.self_id));
      }
      for (const e of p.target_change_effs ?? []) if (Number(e.key) === 4) angry.set(Number(p.target_id), (angry.get(Number(p.target_id)) ?? 0) + Number(e.val));
    }
  }
  for (const s of rec.hero_stat ?? []) {
    const id = Number(s.id);
    if (!id) continue;
    const frame = angry.get(id) ?? 0;
    const stat = Number(s.add_anger ?? 0);
    const dec = Number(s.dec_anger ?? 0);
    const isUlt = ult.has(id);
    if (frame !== stat || (isUlt && dec <= 0) || (!isUlt && dec !== 0)) {
      mismatch += 1;
      console.log(
        `  stage=${stage} id=${id} add_anger=${stat} frame=${frame}（差 ${stat - frame}）dec=${dec} ult=${isUlt} dmg=${s.total_dmg}`
      );
    }
  }
}
console.log(`共 ${mismatch} 处不一致`);
process.exit(0);
