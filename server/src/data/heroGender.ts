/**
 * ★★★ 武将性别表（MIGRATE-2.1：技能目标选择移植，Python → TypeScript）。
 *
 * ## 为什么需要它
 * `hero_data.heroBase` **没有标准的性别字段**（Python 审计报告 §边界 4：
 * "配置无标准英雄性别字段，新增 16 个女性 base_id 补充名单"）。
 * 但技能描述里有按性别选目标的规则：
 * ```
 * 孙鲁班：「攻击敌方全体男性武将」
 * 邓艾：  「攻击敌方全体未混乱的女性武将」
 * ```
 * ⇒ 服务端必须知道每个武将的性别才能正确选目标。
 *
 * ## 优先级（与 Python `_is_gender` 一致）
 *   1. **程序输入的显式性别优先**（单位身上的 `sex` / `gender` 字段，1=男 2=女）
 *   2. 没有显式字段时查本表：**默认男性**，命中 `FEMALE_HERO_IDS` 的按女性
 *   3. 新武将既不在表里也没有显式字段 → 按男性处理（与 Python 回退一致）
 *
 * 维护：新增女性武将时往 `FEMALE_HERO_IDS` 里补 base_id 即可
 * （或提供显式 sex/gender 字段，显式值永远优先）。
 */

/**
 * 女性武将补充名单 —— 逐字对照 Python `battle.py: FEMALE_HERO_IDS`。
 * 来源：GPT-4 全量审计（100 名武将 / 200 个技能）时人工整理的 16 个女性 base_id。
 */
export const FEMALE_HERO_IDS: ReadonlySet<number> = new Set([
  102010, 104040, 105120, 105160, 204020, 205060, 205160,
  304020, 304040, 305030, 305050, 305080, 305140,
  404040, 405060, 405150,
]);

/** 性别常量（与 Python `_is_gender` 的取值一致）：1=男 2=女 */
export const GENDER = { male: 1, female: 2 } as const;

/**
 * 读取一个战斗单位的性别。
 *
 * @param unit 战斗单位（`BattleUnit` 或带 `sex/gender` 字段的任意对象）
 * @returns 1=男 2=女
 */
export function genderOf(unit: { base_id: number; sex?: unknown; gender?: unknown }): number {
  /** 程序输入的显式性别优先（Python `_is_gender`：`unit.get('sex', unit.get('gender'))`） */
  const explicit = unit.sex ?? unit.gender;
  const n = Number(explicit);
  if (Number.isFinite(n) && (n === 1 || n === 2)) return n;
  return FEMALE_HERO_IDS.has(unit.base_id) ? GENDER.female : GENDER.male;
}

export function isMale(unit: { base_id: number; sex?: unknown; gender?: unknown }): boolean {
  return genderOf(unit) === GENDER.male;
}

export function isFemale(unit: { base_id: number; sex?: unknown; gender?: unknown }): boolean {
  return genderOf(unit) === GENDER.female;
}
