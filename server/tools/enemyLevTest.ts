/**
 * ★★★ **敌人等级必须真的影响属性** —— 回归「100 级打死 600 级怪」（离线，不需要服务端）。
 *
 *   node server/tools/enemyLevTest.ts
 *
 * ## 用户原话
 * > 「100 级能打死 600 级的怪，战力显示也非常低，这不合理」
 *
 * ## 改之前的病根（`battle.ts: enemyUnitsFromBriefs`）
 * ```
 * const lev = Math.max(1, Math.min(600, ...));       // 读进来了
 * const rawHp  = base_hp  * (1 + lev * 0.03);        // 600 级只有 19 倍
 * const rawAtk = base_atk * 1.2;                     // ★ 与 lev 完全无关！
 * const def    = base_def * (1 + lev * 0.01);
 * ```
 * ⇒ 配置里 100 级和 600 级的怪被压成同一只，「越级屠杀」成立。
 *
 * ## 现在（2026-10-04 修）
 * 敌我双方共用 `fighting.ts: heroAttrs()`（= 客户端 `gHAttrSum`），
 * 怪的 `lev` 直接查 `hero_data#lev[10000*career+lev]`（600 级攻击 425277 / 100 级 4074，差约 104 倍），
 * 「按我方强度收敛」的 `hpCap/atkCap/defCap` 是 `min` 且与怪等级无关 ⇒ **对等级单调不降**。
 *
 * 本测试断言的就是这条单调性：**600 级怪永远不弱于 100 级怪**（raw 与收敛后都成立）。
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadConfig } from '../src/core/config.ts';
import { GameData } from '../src/data/configLoader.ts';
import { heroAttrs } from '../src/game/services/fighting.ts';
import { enemyUnitsFromBriefs } from '../src/game/services/battle.ts';

const here = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(here, '..');
process.chdir(ROOT);
const cfg = loadConfig();
const data = new GameData(cfg.configDir);

let pass = 0;
let fail = 0;
/** ★ 用 ASCII [OK]/[NG] —— emoji 过 PowerShell 管道会被吃掉（见 HANDOFF §4 第 8 条） */
function check(name: string, ok: boolean, detail = ''): void {
  if (ok) pass++;
  else fail++;
  console.log(`  ${ok ? '[OK]' : '[NG]'} ${name}${detail ? '  ' + detail : ''}`);
}

const ctx = { world: { deps: { data } } } as never;
/** 曹休：career 1，`hero_data#lev` 表覆盖 1~600 级 */
const BASE_ID = 101010;

console.log('\n=== ① raw 属性（不收敛）：等级必须拉开数量级 ===');
const raw100 = heroAttrs(data, { base_id: BASE_ID, lev: 100, star: 1, stage: 0 }, data.record('hero_data', 'heroBase', BASE_ID));
const raw600 = heroAttrs(data, { base_id: BASE_ID, lev: 600, star: 1, stage: 0 }, data.record('hero_data', 'heroBase', BASE_ID));
const atk100 = raw100.get(13) ?? 0;
const atk600 = raw600.get(13) ?? 0;
const hp100 = raw100.get(11) ?? 0;
const hp600 = raw600.get(11) ?? 0;
console.log(`  攻: 100 级=${atk100}  600 级=${atk600}（×${(atk600 / Math.max(1, atk100)).toFixed(1)}）`);
console.log(`  血: 100 级=${hp100}  600 级=${hp600}（×${(hp600 / Math.max(1, hp100)).toFixed(1)}）`);
check('600 级攻击 ≥ 100 级攻击 × 50（等级真的进了公式）', atk600 >= atk100 * 50, `×${(atk600 / Math.max(1, atk100)).toFixed(1)}`);
check('600 级血量 > 100 级血量', hp600 > hp100, `${hp100} → ${hp600}`);

console.log('\n=== ② 收敛后（按我方强度封顶）：仍然对等级单调不降 ===');
/** 我方 6 人 / 总血 30 万 / 平均攻 2 万 —— 就是"100 级玩家"的量级 */
const ourCount = 6;
const ourHpTotal = 300000;
const ourAtkAvg = 20000;
const foes = (lev: number) =>
  enemyUnitsFromBriefs(ctx, [{ base_id: BASE_ID, lev, star: 1, pos: 1 }], ourCount, ourHpTotal, ourAtkAvg);
const f100 = foes(100)[0];
const f600 = foes(600)[0];
console.log(`  100 级怪: 血=${f100.hp_max} 攻=${f100.atk} 防=${f100.def}`);
console.log(`  600 级怪: 血=${f600.hp_max} 攻=${f600.atk} 防=${f600.def}`);
check('600 级怪血量 ≥ 100 级怪血量', f600.hp_max >= f100.hp_max, `${f100.hp_max} → ${f600.hp_max}`);
check('600 级怪攻击 ≥ 100 级怪攻击', f600.atk >= f100.atk, `${f100.atk} → ${f600.atk}`);
check('600 级怪防御 ≥ 100 级怪防御', f600.def >= f100.def, `${f100.def} → ${f600.def}`);

console.log('\n=== ③ 逐级扫描：从头到尾不能出现"高级怪更弱" ===');
let violations = 0;
let prev = foes(1)[0];
for (let lev = 2; lev <= 600; lev++) {
  const cur = foes(lev)[0];
  if (cur.hp_max < prev.hp_max || cur.atk < prev.atk || cur.def < prev.def) {
    violations++;
    if (violations <= 3) console.log(`    ✗ lev ${lev - 1}→${lev}: ${prev.hp_max}/${prev.atk}/${prev.def} → ${cur.hp_max}/${cur.atk}/${cur.def}`);
  }
  prev = cur;
}
check('1~600 级逐级扫描：血/攻/防三项全程单调不降', violations === 0, `违反 ${violations} 处`);

console.log('\n=== ④ 没有收敛上限（我方全 0）时，600 级必须明显强于 100 级 ===');
const bare100 = enemyUnitsFromBriefs(ctx, [{ base_id: BASE_ID, lev: 100, star: 1, pos: 1 }], 0, 0, 0)[0];
const bare600 = enemyUnitsFromBriefs(ctx, [{ base_id: BASE_ID, lev: 600, star: 1, pos: 1 }], 0, 0, 0)[0];
console.log(`  100 级: 血=${bare100.hp_max} 攻=${bare100.atk} 防=${bare100.def}`);
console.log(`  600 级: 血=${bare600.hp_max} 攻=${bare600.atk} 防=${bare600.def}`);
check('无上限时 600 级攻击 > 100 级攻击', bare600.atk > bare100.atk, `${bare100.atk} → ${bare600.atk}`);

console.log(`\n===== 结果: ${pass} 通过 / ${fail} 失败 =====`);
process.exit(fail === 0 ? 0 : 1);
