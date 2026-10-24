/**
 * 临时诊断 4：报告里唯一剩下的差异到底在哪 —— 逐场逐单位，把
 *   `stat.add_anger`、帧内 `key=4` 之和、以及"开场怒气 + 帧内变化"三者对照。
 *   node tools/_probeAnger4.ts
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

for (const stage of [400, 380, 360, 340, 320, 300, 280, 260, 240, 220, 200, 180, 160, 140, 120, 100]) {
  const rec = makeBattleRecord(ctx, player, { type: 1, stageId: stage, sceneId: 0 }) as any;
  const opener = new Map<number, number>();
  for (const side of rec.role_list ?? []) for (const h of side.hero_list ?? []) opener.set(Number(h.id), Number(h.anger ?? 0));
  const net = new Map<number, number>();
  const ult = new Map<number, number>();
  for (const r of rec.round_list ?? []) {
    const plays = [
      ...(r.skill_action_list ?? []).flatMap((a: any) => a.skill_play_list ?? []),
      ...(r.buff_action_list ?? []).flatMap((b: any) => b.buff_play_list ?? []),
    ];
    for (const p of plays as any[]) {
      const sid = Number(p.self_id);
      const tid = Number(p.target_id);
      for (const e of p.self_change_effs ?? []) {
        if (Number(e.key) === 4) net.set(sid, (net.get(sid) ?? 0) + Number(e.val));
        if (Number(e.key) === 12) ult.set(sid, (ult.get(sid) ?? 0) + 1);
      }
      for (const e of p.target_change_effs ?? []) if (Number(e.key) === 4) net.set(tid, (net.get(tid) ?? 0) + Number(e.val));
    }
  }
  for (const s of rec.hero_stat ?? []) {
    const id = Number(s.id);
    if (!id) continue;
    const add = Number(s.add_anger ?? 0);
    const n = net.get(id) ?? 0;
    if (add !== n) {
      console.log(
        `stage=${stage} id=${id} add=${add} net=${n} 差=${add - n} 开场=${opener.get(id)} 大招次数=${ult.get(id) ?? 0} dec=${s.dec_anger} dmg=${s.total_dmg}`
      );
    }
  }
}
process.exit(0);
