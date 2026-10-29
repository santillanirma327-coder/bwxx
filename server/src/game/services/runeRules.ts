/** Rune configuration, conversion and eligibility rules; mutation transactions stay in RuneModule. */
import { heroLinkEffective } from './heroLinkState.ts';
import type { GameContext } from '../types.ts';
import type { Player } from '../player.ts';
import type { GameData } from '../../data/configLoader.ts';
import { getRuneSave } from './runeState.ts';
import { getHeroes, type HeroEntity } from './heroState.ts';
export const SOUL_POS_MAX = 9;

export interface RuneRow {
rune_id?: unknown;
quality?: unknown;
name?: unknown;
pos_realm_cond?: unknown;
fight?: unknown;
attr?: unknown;
skill?: unknown;
}

export interface SoulRow {
soul_id?: unknown;
group?: unknown;
level?: unknown;
name?: unknown;
quality?: unknown;
attr?: unknown;
realm?: unknown;
power?: unknown;
}

export interface BookRow {
handbook_name?: unknown;
rune_id_list?: unknown;
attr?: unknown;
power?: unknown;
}

export interface ChipRow {
rune_chip?: unknown;
comb_num?: unknown;
return?: unknown;
}

export interface SoulCombRow {
comb_soul_id?: unknown;
comb_num?: unknown;
return?: unknown;
}


/* ==================================================================== */
/* 配置小工具                                                            */
/* ==================================================================== */

export function runeRow(data: GameData, runeId: number): RuneRow | undefined {
  return data.record<RuneRow>('hero_rune_data', '2', runeId);
}

export function soulRow(data: GameData, soulId: number): SoulRow | undefined {
  return data.record<SoulRow>('hero_rune_data', '5', soulId);
}

export function bookRow(data: GameData, bookId: number): BookRow | undefined {
  return data.record<BookRow>('hero_rune_data', '4', bookId);
}

/** `comb_data#11` 按 **`rune_id`** 为键 */
export function chipRow(data: GameData, runeId: number): ChipRow | undefined {
  return data.record<ChipRow>('comb_data', '11', runeId);
}

/** `comb_data#12` 按 **目标魂石 `soul_id`** 为键 */
export function soulCombRow(data: GameData, soulId: number): SoulCombRow | undefined {
  return data.record<SoulCombRow>('comb_data', '12', soulId);
}


/** `pos_realm_cond` → 每槽要求阵营（`0` = 不限）；长度 = **魂石槽数** */
export function slotRealms(data: GameData, runeId: number): number[] {
  const raw = String(runeRow(data, runeId)?.pos_realm_cond ?? '');
  if (!raw) return [];
  return raw
    .split(',')
    .map((s) => Number(s.trim()) || 0)
    .slice(0, SOUL_POS_MAX);
}


/**
 * 一颗魂石的**一级当量** —— 与客户端 `HeroCtrl.gLvOneNum(t)`（`:24425-24428`）同一公式：
 * ```js
 * gLvOneNum(t) = level==1 ? 1
 *              : level==2 ? comb_num(t)
 *              :            comb_num(t) * gLvOneNum(comb_soul_id(t))
 * ```
 * 后两式其实一样（level 1 的下级当量为 1），所以统一写成：
 * `level == 1 ? 1 : comb_num(comb_soul_id 的当量) × comb_num`。
 *
 * 这解释了「8 级魂石 = 2^7 = 128 个 1 级魂石」——`comb_data#12` 全表 `comb_num` 都是 2。
 */
export function lvOneNum(data: GameData, soulId: number, depth = 0): number {
  if (depth > 12) return 1; // 防配置环
  const soul = soulRow(data, soulId);
  if (!soul) return 1;
  if (Number(soul.level ?? 0) <= 1) return 1;
  const comb = soulCombRow(data, soulId);
  const mat = Number(comb?.comb_soul_id ?? 0) || 0;
  const need = Math.max(1, Number(comb?.comb_num ?? 0) || 1);
  if (mat <= 0) return 1;
  return need * lvOneNum(data, mat, depth + 1);
}


/** 武将名（客户端 `R20911/20912` 的 `hero_name`） */
export function heroName(data: GameData, hero: HeroEntity): string {
  const base = data.record<{ name?: unknown }>('hero_data', 'heroBase', hero.base_id);
  return String(base?.name ?? '');
}


/** 兵符 `rune_id` 现在穿在哪个武将身上（0 = 没穿） */
export function wearerOf(player: Player, runeId: number): HeroEntity | undefined {
  if (runeId <= 0) return undefined;
  return getHeroes(player).heroes.find((h) => Number(h.rune_id ?? 0) === runeId);
}


/** 该武将的魂石列表（保证是数组） */
export function soulListOf(hero: HeroEntity): { pos: number; soul_base_id: number }[] {
  if (!Array.isArray(hero.soul_list)) hero.soul_list = [];
  return hero.soul_list as { pos: number; soul_base_id: number }[];
}


/* ==================================================================== */
/* 20903 / 20904 / 20906 / 20908 / 20909 —— 兵符穿戴                      */
/* ==================================================================== */

/** Native rune tab: role open_lev, gIsSBf(max_star > 9), then gBfLock. */
export function checkHeroWearable(ctx: GameContext, hero: HeroEntity): { ok: true } | { ok: false; msg: string } {
  const data = ctx.world.deps.data;
  const openLevel = Number(data.record<{ val?: number }>('hero_rune_data', '1', 'open_lev')?.val ?? 175);
  if (ctx.session.player!.lev < openLevel) return { ok: false, msg: `主角达到 ${openLevel} 级开启兵符` };
  const base = data.record<{ max_star?: number }>('hero_data', 'heroBase', hero.base_id);
  if (Number(base?.max_star ?? 0) <= 9) return { ok: false, msg: '该武将不支持穿戴兵符' };
  const starLimit = Number(data.record<{ val?: number }>('hero_rune_data', '1', 'hero_star_limit')?.val ?? 10);
  if (Number(heroLinkEffective(data,ctx.session.player!,hero).star ?? 0) < starLimit) return { ok: false, msg: `需要 ${starLimit} 星武将才能穿戴兵符` };
  return { ok: true };
}


/** 穿戴公共门槛 + 兵符配置和已合成校验。 */
export function checkWearable(
  ctx: GameContext,
  hero: HeroEntity,
  runeId: number
): { ok: true } | { ok: false; msg: string } {
  const data = ctx.world.deps.data;
  const player = ctx.session.player!;
  const eligible = checkHeroWearable(ctx, hero);
  if (!eligible.ok) return eligible;
  if (!runeRow(data, runeId)) return { ok: false, msg: '没有这个兵符' };
  if (!getRuneSave(player).runes.includes(runeId)) return { ok: false, msg: '还没有合成这个兵符' };
  return { ok: true };
}
