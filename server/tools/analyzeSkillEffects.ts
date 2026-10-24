/**
 * MIGRATE-2.2 技能效果统计分析工具
 *
 * 1. 概率收敛验证：诸葛亮（205020，必杀 2050202「45%概率眩晕」）打 N 场战斗，
 *    统计「必杀次数 vs 眩晕挂载次数」，命中率应收敛到 45% 附近。
 *    （掷点公式含回合号/站位/武将 id，每场变换 id 获得独立样本）
 * 2. 全量技能效果覆盖盘点：skill_data 里有多少技能带概率状态/吸血/增伤/回怒，
 *    以及每类效果的实现状态。
 *
 * 运行：cd server && node tools/analyzeSkillEffects.ts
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

function makeCtx(heroes: any[]): { ctx: any; player: any } {
  const modules: Record<string, unknown> = {
    hero: { next_id: 1000, heroes, max_num: 100, buy_count: 0 },
    formation: { pos: Object.fromEntries(heroes.map((h, i) => [String(i + 1), h.id])) },
    role: { exp: 0, create_ts: 0, attrs: {}, looks: [], rename_cnt: 0, province: '', city: '', map_id: 0, map_base_id: 0, xpos: 0, ypos: 0 },
  };
  const player: any = {
    row: { rid: 1, name: 'T', lev: 60, zone_id: 1, sex: 1, career: 0, realm: 0, vip_lev: 0, gold: 0 },
    rid: 1, name: 'T',
    get(mod: string, f: () => unknown) {
      if (modules[mod] === undefined) modules[mod] = f();
      return modules[mod];
    },
    markDirty() {}, updateRole() {},
  };
  const ctx: any = {
    cmd: 14102, data: {},
    session: { player, world: { deps: WORLD_DEPS(data) }, send() {}, reply() {} },
    world: { deps: WORLD_DEPS(data), log: { info() {}, warn() {}, error() {}, debug() {} } },
    reply() {},
  };
  return { ctx, player };
}

const buffSheet = data.sheet('skill_buff_data', 'buffData') as Record<string, any>;
const effTypeOf = (buffId: number): number => Number(buffSheet[String(buffId)]?.eff_type ?? -1);

// ---------------------------------------------------------------------------
// 1. 诸葛亮 45% 眩晕收敛验证
// ---------------------------------------------------------------------------
console.log('== 诸葛亮（2050202, 45% 眩晕）概率收敛验证 ==');
const BATTLES = 300;
let casts = 0;
let stuns = 0;
let totalRounds = 0;
for (let i = 0; i < BATTLES; i++) {
  // 6 人 100 级队伍：总战力 > 5 万 → 不触发新手保护，敌方用配置真实数值
  // （单个武将的局会触发新手保护把敌人缩弱，必杀成秒杀、击杀目标不挂 buff，稀释统计）
  const zgl = createHero(205020, 100 + i, 100, 5); // 每场变换 id（掷点含 id）→ 独立样本
  const mates = [101010, 201010, 301010, 401010, 102010]
    .map((b, k) => createHero(b, 500 + k, 100, 5));
  const { ctx, player } = makeCtx([zgl, ...mates]);
  const rec: any = makeBattleRecord(ctx, player, {
    type: 1, stageId: 0, sceneId: 0, forceWin: false,
    // 后排双目标：每次必杀掷 2 次
    // Keep targets alive long enough to measure the configured probability;
    // dead targets correctly cannot receive a new buff and would bias the rate.
    foes: [{ base_id: 403010, lev: 100, star: 5, pos: 4, hpPct: 1000 },
           { base_id: 403020, lev: 100, star: 5, pos: 5, hpPct: 1000 }],
  });
  totalRounds += (rec.round_list as any[]).length;
  for (const r of rec.round_list as any[]) {
    for (const a of r.skill_action_list as any[]) {
      const p = a.skill_play_list[0];
      if (p.self_group === 1 && p.skill_id === 2050202) {
        // 每个伤害目标 = 一次掷点
        casts += a.skill_play_list.filter((x: any) =>
          x.target_change_effs.some((e: any) => e.key === 2 || e.key === 3)).length;
      }
    }
    for (const b of (r.buff_action_list as any[]) ?? []) {
      for (const p of b.buff_play_list as any[]) {
        if (p.caster_group === 1 && effTypeOf(p.buff_id) === 1) stuns += 1;
      }
    }
  }
}
const rate = casts > 0 ? (stuns / casts) * 100 : 0;
console.log(`  场次=${BATTLES} 总回合=${totalRounds} 必杀命中掷点=${casts} 眩晕挂上=${stuns}`);
console.log(`  眩晕率 = ${rate.toFixed(1)}%（配置 45%，容差 ±8%）`);
const ok = Math.abs(rate - 45) <= 8;
console.log(ok ? '  ✅ 收敛到配置概率' : '  ❌ 偏离配置概率！');

// ---------------------------------------------------------------------------
// 2. 全量技能效果覆盖盘点
// ---------------------------------------------------------------------------
console.log('');
console.log('== 全量技能效果覆盖盘点 ==');
const skills = data.sheet('skill_data', 'skillData') as Record<string, any>;
const stats = {
  total: 0,
  withChanceBuff: 0,   // 「并有X%概率为其添加…状态」
  sureBuff: 0,         // 无概率直挂状态
  drain: 0,            // 吸血
  selfDmgUp: 0,        // 自我增伤
  selfAnger: 0,        // 自回怒
  teamAnger: 0,        // 友方回怒
  heal: 0,             // 纯治疗
  conditional: 0,      // 条件增伤（如果目标处于…则…）
};
for (const row of Object.values(skills)) {
  const d = String(row?.desc ?? '');
  if (!d) continue;
  stats.total += 1;
  if (/[\d.]+%概率/.test(d) && /状态/.test(d)) stats.withChanceBuff += 1;
  else if (/添加.*状态/.test(d)) stats.sureBuff += 1;
  if (/其中[\d.]+%.*吸收为生命/.test(d)) stats.drain += 1;
  if (/使自己伤害提升/.test(d)) stats.selfDmgUp += 1;
  if (/自己怒气增加/.test(d)) stats.selfAnger += 1;
  if (/己方.*怒气增加/.test(d)) stats.teamAnger += 1;
  if (/治疗己方|治疗友方/.test(d)) stats.heal += 1;
  if (/如果.*则|若.*则/.test(d)) stats.conditional += 1;
}
console.log(`  技能总数: ${stats.total}`);
console.log(`  概率挂载状态: ${stats.withChanceBuff}  ✅ 已实现（buffChance 掷点）`);
console.log(`  直挂状态:     ${stats.sureBuff}  ✅ 已实现（100% 挂载）`);
console.log(`  吸血:         ${stats.drain}  ✅ 已实现（drainRate，自己/友方最低血）`);
console.log(`  自我增伤:     ${stats.selfDmgUp}  ✅ 已实现（eff_type=16，可叠加）`);
console.log(`  自回怒:       ${stats.selfAnger}  ✅ 已实现（selfAnger）`);
console.log(`  友方回怒:     ${stats.teamAnger}  ✅ 已实现（teamAnger）`);
console.log(`  纯治疗:       ${stats.heal}  ✅ 已实现（healTarget/healRate）`);
console.log(`  条件增伤等:   ${stats.conditional}  ⚠️ 部分实现（燃烧条件伤害/状态已接入；斩杀、被动连锁等高级效果仍待补齐）`);

if (!ok) process.exit(1);
console.log('');
console.log('分析完成');
