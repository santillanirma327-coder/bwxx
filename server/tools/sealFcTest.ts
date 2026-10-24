/**
 * 命格（`hero_seal_data` + `hero_seal_destiny_data`）**离线 fc 实测**。
 *
 *   node server/tools/sealFcTest.ts
 *
 * 配置事实：
 * - `hero_seal_destiny_data#4`：5 种品质，各 **max_lev 100**；
 * - `#3`：id = `color*10000 + lev`，品质 5 满级（id 50100）单条：
 *   生命 **+660000** / 攻击 +99000 / 物防 +66000 / 法防 +66000 / 生命%+5000 / 攻击%+5000（万分比）;
 * - `hero_seal_data#6`：命格 base_id → color（品质 5 例：`60010105`）；
 * - `hero_seal_data#2`：命格自身等级属性（品质 1 max 10 级 … 品质 5 max 50 级）。
 *
 * fc 权重（客户端 `getAttrCoef`）：攻×1、物防×3、法防×3、生命×0.15。
 */
import path from 'node:path';
import { loadConfig } from '../src/core/config.ts';
import { GameData } from '../src/data/configLoader.ts';
import { heroFightCapacity, heroAttrs, sealAttrOf } from '../src/game/services/fighting.ts';

process.chdir(path.resolve('.'));
const data = new GameData(loadConfig().configDir);

let pass = 0;
let fail = 0;
const check = (n: string, ok: boolean, d = ''): void => {
  if (ok) pass++;
  else fail++;
  console.log(`  ${ok ? '[OK]' : '[NG]'} ${n}${d ? '  ' + d : ''}`);
};

/** 用一个 100 级 / 5 星武将做样本 */
const hero = { base_id: 105010, lev: 100, star: 5, stage: 0 };
const base = data.record<Record<string, unknown>>('hero_data', 'heroBase', hero.base_id);
if (!base) {
  console.log(`heroBase 里没有 ${hero.base_id}`);
  process.exit(1);
}

/* ---------------- ① 配置自检 ---------------- */
console.log('=== ① 配置事实 ===');
const row50100 = data.record<Record<string, unknown>>('hero_seal_destiny_data', '3', 50100);
const attr50100 = (row50100?.attr ?? {}) as Record<string, unknown>;
check('品质5 天命满级存在（id 50100）', !!row50100, JSON.stringify(attr50100).slice(0, 80));
check('★ 单条生命 = 660000（目标里说的那个大额）', Number(attr50100['11'] ?? 0) === 660000, `${attr50100['11']}`);
const colorRow = data.record<{ color?: unknown }>('hero_seal_data', '6', 60010105);
check('`60010105` 的品质 = 5', Number(colorRow?.color ?? 0) === 5, `color=${colorRow?.color}`);

/* ---------------- ② sealAttrOf 行为 ---------------- */
console.log('\n=== ② sealAttrOf 解析 ===');
const none = sealAttrOf(data, [], []);
check('没有命格时 flat 为空、per 为 0', Object.keys(none.flat).length === 0 && none.hpPer === 0, JSON.stringify(none));

const full = sealAttrOf(data, [{ pos: 1, base_id: 60010105 }], [{ pos: 1, dragon_seal_lev: 100, dragon_destiny_lev: 100 }]);
console.log(`   品质5 天命100 级：flat=${JSON.stringify(full.flat)} hpPer=${full.hpPer} dmgPer=${full.dmgPer}`);
check('生命绝对值 = 660000', Number(full.flat['11'] ?? 0) === 660000, `${full.flat['11']}`);
check('攻击绝对值 = 99000', Number(full.flat['13'] ?? 0) === 99000, `${full.flat['13']}`);
check('★ 万分比 51/53 走 per 通道（+5000 = +50%）', full.hpPer >= 5000 && full.dmgPer >= 5000, `hpPer=${full.hpPer} dmgPer=${full.dmgPer}`);

const fallback = sealAttrOf(data, [], [{ pos: 1, dragon_seal_lev: 0, dragon_destiny_lev: 10 }]);
const r10010 = data.record<Record<string, unknown>>('hero_seal_destiny_data', '3', 10010);
check(
  '★ 没有穿戴命格时退化为品质 1（仍按 id 10010 给属性）',
  Number(fallback.flat['11'] ?? 0) === Number((r10010?.attr as Record<string, unknown>)?.['11'] ?? -1),
  `flat11=${fallback.flat['11']} 期望=${(r10010?.attr as Record<string, unknown>)?.['11']}`
);

/* ---------------- ③ fc 前后对比 ---------------- */
console.log('\n=== ③ fc 前后对比（100级/5星样本）===');
const fcNo = heroFightCapacity(data, { ...hero, seal_list: [], dragon_seal_list: [] }, base);
const fcSeal = heroFightCapacity(
  data,
  { ...hero, seal_list: [{ pos: 1, base_id: 60010105 }], dragon_seal_list: [{ pos: 1, dragon_seal_lev: 100, dragon_destiny_lev: 100 }] },
  base
);
console.log(`   无命格 fc=${fcNo} → 品质5 天命100 fc=${fcSeal}（+${fcSeal - fcNo}）`);
check('★★ 命格让 fc 明显上升（+10 万以上）', fcSeal - fcNo > 100000, `+${fcSeal - fcNo}`);

/** 手算校验：生命 660000×0.15 + 攻击 99000×1 + 双防 66000×3×2 = 99,000+99,000+396,000 = 594,000（未含 per 放大） */
console.log(`   手算下限（不含 per 放大）= 660000*0.15 + 99000 + 66000*3*2 = ${660000 * 0.15 + 99000 + 66000 * 3 * 2}`);
check('增幅 ≥ 手算下限（per 只会更大）', fcSeal - fcNo >= 594000, `+${fcSeal - fcNo}`);

/* ---------------- ④ 与 heroAttrs 的 per 放大一致性 ---------------- */
console.log('\n=== ④ per 放大确实生效 ===');
/** ⚠️ `heroAttrs` 返回的是 **Map<属性id, 值>**（不是数组），直接 .get() */
const a1 = heroAttrs(data, { ...hero, seal_list: [], dragon_seal_list: [] }, base);
const a2 = heroAttrs(
  data,
  { ...hero, seal_list: [{ pos: 1, base_id: 60010105 }], dragon_seal_list: [{ pos: 1, dragon_seal_lev: 100, dragon_destiny_lev: 100 }] },
  base
);
const hpNo = a1.get(11) ?? 0;
const hpYes = a2.get(11) ?? 0;
check(
  '生命 = (基础 + 660000) × (1 + 50%)（per 放大生效）',
  hpYes > (hpNo + 660000) * 1.4,
  `${hpNo} → ${hpYes}，期望 > ${Math.round((hpNo + 660000) * 1.4)}`
);

console.log(`\n===== 结果: ${pass} 通过 / ${fail} 失败 =====`);
process.exit(fail === 0 ? 0 : 1);
