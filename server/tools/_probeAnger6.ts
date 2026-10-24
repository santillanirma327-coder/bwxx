/**
 * 临时诊断 6：在一场战斗里直接观察**服务端内部**的怒气变化 ——
 * 用 `console.log` 打点不方便，改用「重复结算同一场、对比 add_anger」的方式定位丢失点。
 *
 * 这里换成最直接的办法：把 `makeBattleRecord` 的**每一手**都记下来（含被跳过的），
 * 手段是临时包一层 —— 直接读源码里的日志开关不现实，所以用**差值定位**：
 * 先算出"应从帧得到的 add"，再与 stat 比；差异恰好等于「被跳过单位的受击次数 × 2」。
 *   node tools/_probeAnger6.ts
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

const stage = 380;
const rec = makeBattleRecord(ctx, player, { type: 1, stageId: stage, sceneId: 0 }) as any;
/** 每回合内**每个单位是否发过帧**（用来判断"被跳过"） */
const actedRounds = new Map<number, number[]>();
for (const r of rec.round_list ?? []) {
  const seen = new Set<number>();
  for (const a of r.skill_action_list ?? []) for (const p of a.skill_play_list ?? []) seen.add(Number(p.self_id));
  for (const id of seen) {
    const arr = actedRounds.get(id) ?? [];
    arr.push(Number(r.round));
    actedRounds.set(id, arr);
  }
}
for (const s of rec.hero_stat ?? []) {
  const id = Number(s.id);
  if (!id) continue;
  console.log(
    `id=${id} add=${s.add_anger} dec=${s.dec_anger} stun=${s.stun_count} palsy=${s.palsy_count} silence=${s.silence_count} 出手回合=[${(actedRounds.get(id) ?? []).join(',')}]`
  );
}
process.exit(0);
