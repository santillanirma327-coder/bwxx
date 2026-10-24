/**
 * 全武将战斗试跑 —— 100 个武将每个都真打一场，验证"按自己的技能"出手。
 *
 *   node server/tools/heroBattleSweep.ts [关卡]
 *
 * 每个武将与 5 个普通敌人对打，检查：
 *   1. 有没有出手（出手 0 次 = 那个技能把 buildAction 弄崩了，客户端会整场不动）
 *   2. 出手次数是否合理（怒气技/治疗技不该让它停手）
 *   3. 是否有治疗/伤害产出（奶妈应有治疗量、输出应有伤害）
 *   4. 异常（抛错）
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
const heroBase = data.sheet<Record<string, unknown>>('hero_data', 'heroBase');
const stageId = Number(process.argv[2] ?? 60);

let ok = 0;
const idle: string[] = [];
const zeroOut: string[] = [];
const errors: string[] = [];
const rows: { name: string; acts: number; dmg: number; heal: number; pos: string; angerActs: number }[] = [];

for (const [baseStr, hero] of Object.entries(heroBase)) {
  const base = Number(baseStr);
  const name = String(hero.name ?? '?');
  try {
    const unit = { ...createHero(base, 1, 30, 4) };
    const modules: Record<string, unknown> = {
      hero: { next_id: 2, heroes: [unit], max_num: 100, buy_count: 0 },
      formation: { pos: { '1': 1 } },
      role: { exp: 0, create_ts: 0, attrs: {}, looks: [], rename_cnt: 0, province: '', city: '', map_id: 0, map_base_id: 0, xpos: 0, ypos: 0 },
    };
    const player: any = {
      row: { rid: 1, name: 'T', lev: 40, zone_id: 1, sex: 1, career: 0, realm: 0, vip_lev: 0, gold: 0 },
      rid: 1, name: 'T',
      get(mod: string, f: () => unknown) { if (modules[mod] === undefined) modules[mod] = f(); return modules[mod]; },
      markDirty() {}, updateRole() {},
    };
    const ctx: any = {
      cmd: 14102, data: {},
      session: { player, world: { deps: WORLD_DEPS(data) }, send() {}, reply() {} },
      world: { deps: WORLD_DEPS(data), log: { info() {}, warn() {}, error() {}, debug() {} } },
      reply() {},
    };
    const rec = makeBattleRecord(ctx, player, { type: 1, stageId, sceneId: 0, forceWin: true });

    let acts = 0;
    let angerActs = 0;
    const angerSkill = Number(hero.anger_skill ?? 0);
    for (const r of rec.round_list as any[]) {
      for (const a of r.skill_action_list) {
        for (const sp of a.skill_play_list) {
          if (sp.self_id !== 1) continue;
          acts++;
          if (sp.skill_id === angerSkill) angerActs++;
        }
      }
    }
    const stat = (rec.hero_stat as any[]).find((s) => s.id === 1 && s.group === 1);
    const dmg = Number(stat?.total_dmg ?? 0);
    const heal = Number(stat?.total_heal ?? 0);
    rows.push({ name, acts, dmg, heal, pos: String(hero.position ?? ''), angerActs });

    if (acts === 0) idle.push(`${name}(${base})`);
    else if (dmg === 0 && heal === 0) zeroOut.push(`${name}(${base}) pos=${hero.position}`);
    else ok++;
  } catch (e) {
    errors.push(`${name}(${base}): ${(e as Error).message}`);
  }
}

console.log(`=== 全武将战斗试跑（第 ${stageId} 关，30 级 4 星，1v5）===`);
console.log(`正常出手: ${ok}   出手0次: ${idle.length}   出手但无伤害无治疗: ${zeroOut.length}   抛错: ${errors.length}`);
if (idle.length) console.log(`\n★ 整场没动（必须修）：\n  ${idle.join('\n  ')}`);
if (zeroOut.length) console.log(`\n出手但没产出：\n  ${zeroOut.join('\n  ')}`);
if (errors.length) console.log(`\n抛错：\n  ${errors.join('\n  ')}`);

const noAnger = rows.filter((r) => r.angerActs === 0 && r.acts > 0);
if (noAnger.length) console.log(`\n从未放出怒气技（怒气攒不满或怒气技缺失）: ${noAnger.length} 个`);
console.log('\n样例（前 12 个）:');
for (const r of rows.slice(0, 12)) {
  console.log(`  ${r.name.padEnd(6)} ${r.pos.padEnd(10)} 出手${String(r.acts).padStart(3)} 怒气技${String(r.angerActs).padStart(2)} 伤害${String(r.dmg).padStart(6)} 治疗${String(r.heal).padStart(6)}`);
}
