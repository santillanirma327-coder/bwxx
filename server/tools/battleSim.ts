/**
 * 直接跑战斗模拟，看新号 vs 第 1 关的实际过程（不经网络）。
 * 用法: node server/tools/battleSim.ts [stageId] [heroLev]
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadConfig } from '../src/core/config.ts';
import { GameData } from '../src/data/configLoader.ts';
import { heroAttrs } from '../src/game/services/fighting.ts';
import { enemyUnits, ourUnits } from '../src/game/services/battle.ts';

const here = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(here, '..');
process.chdir(ROOT);
const cfg = loadConfig();
const data = new GameData(cfg.configDir);

const stageId = Number(process.argv[2] ?? 1);
const heroLev = Number(process.argv[3] ?? 1);

console.log(`=== 第 ${stageId} 关 / 曹休 lv${heroLev} ===`);
const base = data.record<Record<string, unknown>>('hero_data', 'heroBase', 101010) ?? {};
console.log(`  曹休 heroBase: ${JSON.stringify(base.attr)}  star=${base.star} career=${base.career}`);

/** 假 Player 只要能满足 ourUnits 的接口 */
const fakePlayer = {
  rid: 1,
  name: 'T',
  sex: 1,
  get(module: string, factory: () => unknown) {
    if (module === 'hero') {
      return {
        next_id: 2,
        max_num: 100,
        buy_count: 0,
        heroes: [
          {
            id: 1, base_id: 101010, lev: heroLev, star: 1, exp: 0, stage: 0, wake_lev: 0,
            skin_id: 0, lock_status: 0, replace_status: 0, arena_status: 0,
            field_list: [], eqm_list: [], weapon_list: [], jinnang_list: [], seal_list: [],
            jade_list: [], horse_list: [], dragon_eqm_list: [], tactics_list: [], soul_list: [],
            dragon_slot: 0, dragon_weapon_lev: 0, link_id: 0, rune_id: 0,
            brave_soul_lev: 0, brave_soul_status: 0,
          },
        ],
      };
    }
    return factory();
  },
} as never;

try {
  const ours = ourUnits({ world: { deps: { data } } } as never, fakePlayer);
  console.log(`\n  我方单位 ${ours.length} 个:`);
  for (const u of ours) console.log(`    ${u.name} lv${u.lev} 血=${u.hp_max} 攻=${u.atk} 防=${u.def}`);
  const foes = enemyUnits({ world: { deps: { data } } } as never, stageId, 5, ours.length);
  console.log(`\n  敌方单位 ${foes.length} 个:`);
  for (const u of foes) console.log(`    ${u.name} lv${u.lev} 血=${u.hp_max} 攻=${u.atk} 防=${u.def}`);
  const ourDps = ours.reduce((a, u) => a + u.atk, 0) * 0.45;
  const foeHp = foes.reduce((a, u) => a + u.hp_max, 0);
  const foeDps = foes.reduce((a, u) => a + u.atk, 0) * 0.45;
  const ourHp = ours.reduce((a, u) => a + u.hp_max, 0);
  console.log(`\n  ★ 粗略估算（×0.45，忽略防御/技能）:`);
  console.log(`    我方总攻 ${ours.reduce((a, u) => a + u.atk, 0)} → 每回合约 ${ourDps.toFixed(0)} 伤害；敌方总血 ${foeHp} → 需 ${(foeHp / ourDps).toFixed(1)} 回合`);
  console.log(`    敌方总攻 ${foes.reduce((a, u) => a + u.atk, 0)} → 每回合约 ${foeDps.toFixed(0)} 伤害；我方总血 ${ourHp} → 可撑 ${(ourHp / foeDps).toFixed(1)} 回合`);
  console.log(`    → 结论: ${foeHp / ourDps <= ourHp / foeDps ? '✅ 能赢' : '❌ 会输'}`);
} catch (e) {
  console.log('  ⚠️ ourUnits/enemyUnits 调用失败: ' + (e as Error).message);
  /** 退化：只打印配置对比 */
  const stage = data.record<Record<string, unknown>>('main_guard_data', 'stageData', stageId) ?? {};
  console.log(`  第 ${stageId} 关 mon_dmg=${stage.mon_dmg} mon_warehouse=${stage.mon_warehouse}`);
  const ids = String(stage.mon_warehouse ?? '').split(';').filter(Boolean);
  for (const id of ids.slice(0, 3)) {
    const b = data.record<Record<string, unknown>>('hero_data', 'heroBase', Number(id)) ?? {};
    console.log(`    怪 ${id} ${b.name} attr=${JSON.stringify(b.attr)}`);
  }
}
