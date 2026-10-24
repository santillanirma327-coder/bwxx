/**
 * ★★★ 战斗配置常量（MIGRATE-1.2：伤害公式融合）—— 任务书中的 `config/battle.ts`。
 *
 * 融合方案 = **Python 双防分离 + TypeScript 暴击系统 + 全局伤害旋钮**：
 *
 * | 能力 | 来源 | 实现位置 |
 * |---|---|---|
 * | 物理扣物理防御（attr 29）、法术扣法术防御（attr 30） | Python `battle.py:calculate_damage` | `battle.ts:calcDamage()` |
 * | 每点防御减伤 0.1%、上限 75%、保底 1 点 | Python | 同上 |
 * | 暴击（飘字 key=3）+ 暴击倍率 | TypeScript（Python 没有） | 同上 + `critChanceOf()` |
 * | 全局伤害旋钮 `BATTLE_DAMAGE_SCALE` | TypeScript | `DAMAGE_SCALE` |
 *
 * 运行时可在 config.json 的 `battle` 段覆盖（与 `newbieProtection` 同一套机制，
 * 见 `battleConfigOf()`），改完**必须**跑 `node server/tools/battleBalance.ts` 复测。
 */

/** 战斗数值配置（config.json `battle` 段可逐项覆盖） */
export interface BattleConfig {
  /**
   * 全局伤害缩放系数（整体难度旋钮）。
   * desc 的倍率天然把后期武将放大好几倍（333% vs 90%），用这个系数把整体强度
   * 拉回「能正常推关」的区间。默认 0.45 表示整体伤害 ×45%。
   */
  damageScale: number;
  /** 防御减伤上限（0.75 = 最多减伤 75%） */
  maxDefenseReduction: number;
  /** 每点防御的减伤比例（0.001 = 每点减伤 0.1%，即 750 点防御到上限） */
  defenseReductionPerPoint: number;
  /** 最低伤害保底 */
  minDamage: number;
  /** 暴击率基础值（百分比，0~100）。单位的 attr 77（暴击几率，万分比）会**加**到它上面 */
  critRateBase: number;
  /** 暴击伤害倍率（1.5 = 暴击造成 150% 伤害） */
  critDamageMultiplier: number;
}

/** 默认值：与 2026-10-05 已验证的「能打通」档位一致（伤害旋钮 0.45 / 暴击 15% ×1.5） */
export const DEFAULT_BATTLE_CONFIG: BattleConfig = {
  damageScale: 0.45,
  maxDefenseReduction: 0.75,
  defenseReductionPerPoint: 0.001,
  minDamage: 1,
  critRateBase: 15,
  critDamageMultiplier: 1.5,
};

/**
 * 读生效中的战斗配置（config.json 的 `battle` 段覆盖缺省值）。
 *
 * ⚠️ 每次调用都重新合并 —— 便宜（一个 spread），且 GM 热改 config 后立即生效。
 */
export function battleConfigOf(deps: unknown): BattleConfig {
  const over =
    (deps as { config?: { battle?: Partial<BattleConfig> } } | undefined)?.config?.battle ?? {};
  return { ...DEFAULT_BATTLE_CONFIG, ...over };
}
