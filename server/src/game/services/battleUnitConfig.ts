/** battleUnitConfig: domain helpers extracted from services/battle.ts. */
import { parseSkill, defaultSkillInfo, type SkillInfo } from './battleSkill.ts';
import type { GameContext } from '../types.ts';


/* ------------------------------------------------------------------ */
/* 增益（skill_buff_data.buffData，518 条 / 34 种 eff_type）              */
/* ------------------------------------------------------------------ */

/**
 * `skill_data.desc` 里提到的状态 → buff 名（用于把技能和 buff 配置对上）。
 * 例：「并有30%概率为其添加燃烧状态」→ 燃烧。
 */
const BUFF_NAME_PATTERNS: [number, RegExp][] = [
  [1, /眩晕|晕眩/],
  [5, /麻痹/],
  [6, /沉默/],
  [2, /中毒/],
  [8, /燃烧|灼烧/],
  [3, /伤害降低|减伤/],
  [4, /持续加血|回复.*每回合/],
  [7, /无敌/],
  [23, /放逐/],
  [26, /混乱/],
  [32, /隐身/],
  [33, /疲劳/],
  [42, /撕裂/],
  [24, /链接符/],
  [31, /压制/],
  [38, /沉睡/],
  [43, /虚弱/],
];
/** 基础初始怒气，额外部分来自属性 83。 */
export const ANGER_INIT_BEFORE_BREAK = 2;

/**
 * 按技能 desc 找该技能会施加的增益 id。
 * 例：「攻击敌方纵排…并有30%概率为其添加眩晕状态」→ 找 buffData 里名字含「晕」的第一条。
 */
export function findBuffByDesc(ctx: GameContext, desc: string): number {
  // Conditions, cleansing and explanatory tooltips do not apply a status.
  const d = String(desc ?? '').split(/\n|<font/)[0];
  const applied = [...d.matchAll(/添加([^，。；（]*)/g)].map(m => m[1]).join('，');
  for (const [effType, re] of BUFF_NAME_PATTERNS) {
    if (!re.test(applied)) continue;
    if (effType === 32) continue; // Stealth is applied to a separate allied target.
    /**
     * ★ `skill_buff_data.buffData` 的**每行没有 `id` 字段**（key 就是 buff id，
     *   字段只有 name/eft_group/eff_type/caster_eff/desc）。
     *   所以必须从 `sheet()` 的 key 里取 id —— 用 `records()` 拿不到。
     *   （踩过：`Number(hit.id)` → NaN → 增益永远挂不上）
     */
    const sheet = ctx.world.deps.data.sheet<Record<string, Record<string, unknown>>>('skill_buff_data', 'buffData');
    const power = Number(String(desc).match(/施放者攻击力\s*([\d.]+)%/)?.[1] ?? 0);
    const candidates = Object.entries(sheet).filter(([, row]) => Number(row?.eff_type) === effType && !Number(row.caster_eff));
    const match = power > 0 ? candidates.find(([, row]) => Number(String(row.desc).match(/([\d.]+)%/)?.[1]) === power) : undefined;
    return Number((match ?? candidates[0])?.[0] ?? 0);
  }
  return 0;
}

export function skillInfoOf(ctx: GameContext, skillId: number): SkillInfo {
  if (!skillId) return defaultSkillInfo();
  const row = ctx.world.deps.data.record<Record<string, unknown>>('skill_data', 'skillData', skillId);
  if (!row) return defaultSkillInfo();
  const info = parseSkill(row.desc as string | undefined, Number(row.act_type ?? 3));
  /** 该技能会施加的增益（按 desc 匹配 buffData） */
  const description = String(row.desc ?? '');
  info.buffId = findBuffByDesc(ctx, info.fallback ? description.split('如果敌方场上没有')[0] : description);
  if (info.fallback) info.fallback.buffId = findBuffByDesc(ctx, String(row.desc ?? '').split('改为')[1] ?? '');
  return info;
}

/** 从英雄配置里取技能号；没有配置时返回 0（客户端会退化成无动作推进） */
export function skillOf(base: Record<string, unknown>, key: string): number {
  const v = Number(base[key]);
  return Number.isFinite(v) && v > 0 ? v : 0;
}

export function toNum(v: unknown): number {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
}

/**
 * 从 `heroAttrs()` 的结果里取一个属性，**取不到或为 0 时用兜底值**。
 * `fallback` 只在属性缺失/为 0 时生效（老存档没有 `attr_list` 时也不会变成 0 血 0 攻）。
 */
export function attrOr(attrs: Map<number, number>, key: number, fallback: number): number {
  const v = Math.round(attrs.get(key) ?? 0);
  return v > 0 ? v : fallback;
}
