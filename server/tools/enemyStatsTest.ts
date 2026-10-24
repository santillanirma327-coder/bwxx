/**
 * ★★★ MIGRATE-1.3 敌人数值融合验证（离线，不需要服务端）。
 *
 *   node server/tools/enemyStatsTest.ts
 *
 * ## 验证目标（任务书 MIGRATE-1.3-敌人数值融合.md）
 *
 *   ① 默认使用配置表真实数值（Python 的正确做法，修复「低伤害秒杀」）
 *   ② 新手保护可选开启（前 maxStageId 关 / 队伍均级 < maxPlayerLevel / 总战力 < maxPlayerPower）
 *   ③ 保护范围可通过 config.json `newbieProtection` 配置
 *   ④ 收敛用 min 保证单调不降（600 级怪永远不弱于 100 级怪）
 *
 * ## 对比 Python 修复（CRITICAL-2）
 *
 *   修复前：敌方血量 = 我方总血量×35%÷敌人数 → 1 个 20 级武将面对 6160 血的怪只遇到 601 血
 *   修复后：敌方血量 = 配置表真值；新手期才按 min 收敛（可关）
 */
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { loadConfig, type ServerConfig } from '../src/core/config.ts';
import { GameData } from '../src/data/configLoader.ts';
import { heroAttrs } from '../src/game/services/fighting.ts';
import {
  generateEnemyUnits,
  enemyUnits,
  enemyUnitsFromBriefs,
  shouldApplyNewbieProtection,
  newbieProtectionOf,
  type NewbieProfile,
} from '../src/game/services/battle.ts';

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

/** 带 config 的 GameContext 替身（离线测试，没有玩家/会话） */
const ctxOf = (over?: Partial<ServerConfig['newbieProtection']>) =>
  ({
    world: { deps: { data, config: { ...cfg, newbieProtection: { ...cfg.newbieProtection, ...over } } } },
  }) as never;

const ctx = ctxOf();

/** 读 main_guard_data 原始 JSON（算「配置表真实数值」的期望值用） */
const stageCfg = JSON.parse(
  fs.readFileSync(path.join(ROOT, 'data/config/config/main_guard_data.json'), 'utf8')
) as { stageData: Record<string, { city_mon?: string; mon_warehouse?: string; mon_dmg?: number }> };

const cityMonIds = (stageNo: number): number[] =>
  String(stageCfg.stageData[String(stageNo)]?.city_mon ?? '')
    .split(';')
    .map((s) => Number(s.split('#')[1]))
    .filter((n) => Number.isFinite(n) && n > 0);

/** 主线第 stageNo 关第 1 个敌人的「配置表真实数值」（与 generateEnemyUnits 同一公式） */
function expectedRealStats(stageNo: number): { hp: number; atk: number; def: number } {
  const baseId = cityMonIds(stageNo)[0];
  const base = data.record<Record<string, unknown>>('hero_data', 'heroBase', baseId) ?? {};
  const foeBaseHp = Number((base.attr as Record<string, unknown> | undefined)?.['11']) || 1600;
  const monDmg = Math.max(100, Number(stageCfg.stageData[String(stageNo)]?.mon_dmg) || 1000);
  const lev = Math.max(1, Math.min(200, Math.round(stageNo * 0.8) + 1));
  const star = Math.max(1, Number(base.star) || 1);
  const lv = heroAttrs(data, { base_id: baseId, lev, star, stage: 0 }, base);
  const rawHp = Math.max(1, Math.round(foeBaseHp * (1 + stageNo * 0.03)));
  const lvHp = lv.get(11) ?? 0;
  return {
    hp: stageNo <= 15 ? rawHp : Math.max(rawHp, lvHp),
    atk: stageNo <= 15 ? Math.round(monDmg * 0.6) : Math.max(monDmg, lv.get(13) ?? 0),
    def:
      stageNo <= 15
        ? Math.round(monDmg * 0.2)
        : Math.max(Math.round(monDmg * 0.2), Math.round(lv.get(29) ?? 0)),
  };
}

/** 老练玩家（所有保护条件都不满足） */
const veteran: NewbieProfile = { count: 6, hpTotal: 20_000_000, atkAvg: 200_000, level: 80, power: 999_999_999 };
/** 新手（所有保护条件都满足） */
const newbie = (over: Partial<NewbieProfile> = {}): NewbieProfile => ({
  count: 1, hpTotal: 5000, atkAvg: 500, level: 5, power: 3000, ...over,
});

console.log(`\n配置（config.json newbieProtection）: ${JSON.stringify(cfg.newbieProtection)}`);

console.log('\n=== ① 默认真实数值：老练玩家 / 超出保护范围 → 配置表真值 ===');
{
  const real = expectedRealStats(200);
  const foes = generateEnemyUnits(ctx, 200, veteran);
  console.log(`  第 200 关第 1 敌: 血=${foes[0].hp_max} 攻=${foes[0].atk} 防=${foes[0].def}（期望 真实值 ${real.hp}/${real.atk}/${real.def}）`);
  check('无保护时敌人血量 = 配置表真实值', foes[0].hp_max === real.hp, `${foes[0].hp_max} vs ${real.hp}`);
  check('无保护时敌人攻击 = 配置表真实值', foes[0].atk === real.atk, `${foes[0].atk} vs ${real.atk}`);
  check('无保护时敌人防御 = 配置表真实值', foes[0].def === real.def, `${foes[0].def} vs ${real.def}`);
  check('血量是 Python 审计里「被收敛压扁」的量级之外（> 5000）', foes[0].hp_max > 5000, `${foes[0].hp_max}`);
}

console.log('\n=== ② 新手保护：新手局 → 收敛上限生效 ===');
{
  const foes = generateEnemyUnits(ctx, 10, newbie());
  const hpCap = 5000 * 0.35 * 1 / 2; // = 875
  const atkCap = 5000 * 0.08 * 1 / 2; // = 200
  const defCap = 500 * 0.6; // = 300
  console.log(`  第 10 关（我方 1 人 5000 血）: ${foes.length} 敌，第 1 敌 血=${foes[0].hp_max} 攻=${foes[0].atk} 防=${foes[0].def}（上限 ${hpCap}/${atkCap}/${defCap}）`);
  check('新手局敌人数 = 我方人数+1 = 2', foes.length === 2, `${foes.length}`);
  check('新手局敌人血量 ≤ 875（不被秒杀也不打不死）', foes[0].hp_max <= hpCap, `${foes[0].hp_max}`);
  check('新手局敌人攻击 ≤ 200', foes[0].atk <= atkCap, `${foes[0].atk}`);
  check('新手局敌人防御 ≤ 300', foes[0].def <= defCap, `${foes[0].def}`);
}

console.log('\n=== ③ 保护范围边界（关卡 / 等级 / 战力） ===');
{
  const np = newbieProtectionOf(ctx);
  check('第 maxStageId 关（边界内）触发保护', shouldApplyNewbieProtection(ctx, np.maxStageId, veteran) === true);
  check('第 maxStageId+1 关（老练玩家）不触发', shouldApplyNewbieProtection(ctx, np.maxStageId + 1, veteran) === false);
  check('第 maxStageId+1 关 + 均级 9 → 等级条件触发', shouldApplyNewbieProtection(ctx, np.maxStageId + 1, newbie({ level: 9, power: 0 })) === true);
  check('均级 = maxPlayerLevel（边界）不触发等级条件', shouldApplyNewbieProtection(ctx, np.maxStageId + 1, newbie({ level: np.maxPlayerLevel, power: 0 })) === false);
  check('战力 = maxPlayerPower-1 → 战力条件触发', shouldApplyNewbieProtection(ctx, np.maxStageId + 1, newbie({ level: 0, power: np.maxPlayerPower - 1 })) === true);
  check('战力 = maxPlayerPower（边界）不触发', shouldApplyNewbieProtection(ctx, np.maxStageId + 1, newbie({ level: 0, power: np.maxPlayerPower })) === false);
}

console.log('\n=== ④ 配置开关：enabled=false → 永远真实数值 ===');
{
  const off = ctxOf({ enabled: false });
  const real = expectedRealStats(10);
  const foes = generateEnemyUnits(off, 10, newbie());
  console.log(`  关闭保护后第 10 关第 1 敌: 血=${foes[0].hp_max}（真实值 ${real.hp}）`);
  check('关闭新手保护后敌人血量 = 配置表真实值', foes[0].hp_max === real.hp, `${foes[0].hp_max} vs ${real.hp}`);
}

console.log('\n=== ⑤ Python 案例 A 对比（1 个 20 级武将，总血 5160） ===');
{
  // Python 审计报告：修复前敌方血量被收敛到 601（我方总血 35% ÷ 6）；
  // 修复后真实值 6160。融合版：新手范围内收敛上限 = 5160×0.35×1/2 = 903。
  const player: NewbieProfile = { count: 1, hpTotal: 5160, atkAvg: 1000, level: 20, power: 0 };
  const on = generateEnemyUnits(ctx, 10, player);
  const off = generateEnemyUnits(ctxOf({ enabled: false }), 10, player);
  const cap = Math.round(5160 * 0.35 * 1 / 2);
  console.log(`  保护开: 血=${on[0].hp_max}（≤ ${cap}）  保护关: 血=${off[0].hp_max}（真实值）`);
  check('保护开：不再出现「601 血被秒杀」式的过度收敛（>600）', on[0].hp_max > 600, `${on[0].hp_max}`);
  check('保护开：血量 ≤ 收敛上限 903', on[0].hp_max <= cap, `${on[0].hp_max}`);
  check('保护关：血量 = 配置表真实值', off[0].hp_max === expectedRealStats(10).hp, `${off[0].hp_max}`);
}

console.log('\n=== ⑥ 副本侧 enemyUnitsFromBriefs：新手收敛 / 老练真实值 / 单调性 ===');
{
  const BASE = 101010; // 曹休
  const lvAttrs = (lev: number) => heroAttrs(data, { base_id: BASE, lev, star: 1, stage: 0 }, data.record('hero_data', 'heroBase', BASE));
  const real100 = lvAttrs(100).get(11) ?? 0;
  const real600 = lvAttrs(600).get(11) ?? 0;
  const foes = (lev: number, profile: NewbieProfile, c = ctx) =>
    enemyUnitsFromBriefs(c, [{ base_id: BASE, lev, star: 1, pos: 1 }], profile.count, profile.hpTotal, profile.atkAvg, { level: profile.level, power: profile.power });

  const n100 = foes(100, newbie());
  const n600 = foes(600, newbie());
  const v100 = foes(100, veteran);
  console.log(`  新手 100 级怪: 血=${n100[0].hp_max}（真实 ${real100}，上限 875）`);
  console.log(`  老练 100 级怪: 血=${v100[0].hp_max}（真实 ${real100}）`);
  check('新手：副本怪血量被收敛 ≤ 875', n100[0].hp_max <= 875, `${n100[0].hp_max}`);
  check('老练：副本怪血量 = heroAttrs 真实值', v100[0].hp_max === real100, `${v100[0].hp_max} vs ${real100}`);
  check('新手收敛下 600 级怪 ≥ 100 级怪（min 单调不降）', n600[0].hp_max >= n100[0].hp_max, `${n100[0].hp_max} → ${n600[0].hp_max}`);
  check('600 级怪真实值显著高于 100 级怪（越级会失败）', real600 > real100 * 10, `×${(real600 / Math.max(1, real100)).toFixed(1)}`);
}

console.log('\n=== ⑦ 兼容性：老签名 enemyUnits（不传我方信息）行为不变 ===');
{
  const real = expectedRealStats(10);
  const foes = enemyUnits(ctx, 10, 5, 0, 0);
  console.log(`  enemyUnits(ctx, 10) 第 1 敌: 血=${foes[0].hp_max}（真实值 ${real.hp}）`);
  check('不传 ourHpTotal → 不收敛，等于配置曲线值', foes[0].hp_max === real.hp, `${foes[0].hp_max} vs ${real.hp}`);
}

console.log(`\n===== 结果: ${pass} 通过 / ${fail} 失败 =====`);
process.exit(fail === 0 ? 0 : 1);
