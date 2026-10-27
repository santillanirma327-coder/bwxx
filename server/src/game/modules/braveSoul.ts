import {mutateBraveSoul} from '../services/braveSoulEconomy.ts';
/**
 * ★★ **英魂**（`20090` 激活 / `20091` 升级）—— 2026-10-05 新增。
 *
 * > ⚠️ 这一对协议在缺口清单里被标成"魂石"，**其实是英魂**（司马懿英魂、低阶游魂…）。
 * > 反查依据：客户端 `send20090`（@23976）/ `send20091`（@23981）用的是
 * > `sendMsg(NProtoNum.**R**20090, …)`（常量名是 R 前缀，只搜 `S20090` 会漏掉）。
 *
 * ## 数据模型
 *
 * - **激活**：`hero_brave_soul_data#soul_data[武将base_id] = {name, is_open, loss, icon}`
 *   （`loss` = 低阶游魂 `1000600` ×50）→ `hero.brave_soul_status = 1`；
 *   前置：`soul_info.unlock_role_lev = 110`（角色等级）、`active_star = 10`（武将星级）、
 *   且 `soul_data[base].is_open === 1`（该武将**有没有**英魂）；
 * - **升级**：`hero_brave_soul_data#soul_str[{career*1000 + brave_soul_lev}]`
 *   —— 见客户端 `heroSoulUpCfg(career, soul_lev)` @81770-81773：
 *   `{career, lev, star, attr, power, loss_hero_num, loss}`；
 *   - `loss` = 游魂道具（`1000600` 低阶 → 后面换成 `1000620`）；
 *   - `loss_hero_num` = **额外要吃的同名武将个数**（客户端 `getSoulCostList` @23962-23975）；
 * - **属性/战力**：`soul_str.attr`（`27/28` 暴击/抗暴、`51/53` 生命/攻击万分比、`77~79`…）
 *   + `soul_str.power` —— 进 `heroAttrs` / `heroFightCapacity`，见 `fighting.ts: soulAttrOf`。
 *
 * ⚠️ `soul_str` 里 `star = 10`（1000~1035）和 `star = 15`（1030~1035）**ID 段重叠**，
 * 同一个 `career*1000 + lev` 只会命中一行；客户端就是按这个键**精确取**的
 * （`heroSoulUpCfg` 里 `i[1e3*t+e]`），所以我们照抄，不做 star 匹配。
 *
 * 同名五星材料按原客户端loss_list的精确实例扣除，培养返还与英魂进度同事务保存。
 */
import type { GameContext, GameModule, ModuleRegistrar } from '../types.ts';
import { NProto } from '../../protocol/consts.ts';
import type { GameData } from '../../data/configLoader.ts';
import { attrFighting } from '../services/fighting.ts';

/** `soul_str` 的一行 */
export interface SoulStrRow {
  career?: number;
  lev?: number;
  star?: number;
  attr?: Record<string, unknown> | string;
  power?: number | string;
  loss_hero_num?: number;
  loss?: unknown;
}

/** `soul_data[base_id]` 的一行 */
export interface SoulDataRow {
  name?: string;
  is_open?: number;
  loss?: unknown;
  icon?: number;
}

/** `hero_brave_soul_data#soul_str[career*1000 + lev]`（客户端 `heroSoulUpCfg` 同口径） */
export function soulStrOf(data: GameData, career: number, soulLev: number): SoulStrRow | null {
  return data.record<SoulStrRow>('hero_brave_soul_data', 'soul_str', career * 1000 + soulLev) ?? null;
}

/** `hero_brave_soul_data#soul_data[武将base_id]` */
export function soulDataOf(data: GameData, heroBaseId: number): SoulDataRow | null {
  return data.record<SoulDataRow>('hero_brave_soul_data', 'soul_data', heroBaseId) ?? null;
}

/** 英魂系统的门槛常量（`soul_info`） */
export function soulInfoOf(data: GameData): {
  unlockRoleLev: number;
  thresholdLev: number;
  thresholdStar: number;
  activeWakeLev: number;
  activeStar: number;
  maxLev: number;
} {
  const g = (key: string, dft: number): number => {
    const row = data.record<{ val?: unknown }>('hero_brave_soul_data', 'soul_info', key);
    const v = Number(row?.val ?? NaN);
    return Number.isFinite(v) ? v : dft;
  };
  return {
    unlockRoleLev: g('unlock_role_lev', 110),
    thresholdLev: g('threshold_lev', 30),
    thresholdStar: g('threshold_star', 15),
    activeWakeLev: g('active_wake_lev', 1),
    activeStar: g('active_star', 10),
    /** 等级上限：`soul_str` 里该职业的最大 `lev`（实测 35） */
    maxLev: maxSoulLev(data),
  };
}

/** `soul_str` 里出现过的最大 `lev`（= 英魂等级上限，实测 35） */
function maxSoulLev(data: GameData): number {
  let max = 0;
  for (const row of data.records<SoulStrRow>('hero_brave_soul_data', 'soul_str')) {
    const lev = Number(row.lev ?? 0);
    if (lev > max) max = lev;
  }
  return max > 0 ? max : 35;
}

/**
 * **英魂属性**（`soul_str.attr`，含 `power`）—— `attrFighting` 把 `power` 之外的键按权重折算，
 * `power` 单独加（客户端面板上的"英魂战力"就是这个数）。
 */
export function soulAttrOf(
  data: GameData,
  hero: { career?: number; brave_soul_status?: unknown; brave_soul_lev?: unknown }
): { flat: Record<string, number>; power: number } {
  const flat: Record<string, number> = {};
  if (Number(hero?.brave_soul_status ?? 0) !== 1) return { flat, power: 0 };
  const row = soulStrOf(data, Number(hero?.career ?? 0), Number(hero?.brave_soul_lev ?? 0));
  if (!row) return { flat, power: 0 };
  const power = Math.max(0, Math.trunc(Number(row.power ?? 0)) || 0);
  if (row.attr && typeof row.attr === 'object') {
    for (const [k, v] of Object.entries(row.attr)) flat[k] = (flat[k] ?? 0) + (Number(v) || 0);
  }
  return { flat, power };
}

export class BraveSoulModule implements GameModule {
  readonly name = 'braveSoul';

  register(reg: ModuleRegistrar): void {
    reg.on(NProto.S20090, (ctx) => mutateBraveSoul(ctx));
    reg.on(NProto.S20091, (ctx) => mutateBraveSoul(ctx));
  }

}

/** 供测试/属性侧复用的权重折算（`attrFighting` 的薄封装） */
export function soulFightingOf(attr: Record<string, number>): number {
  let sum = 0;
  for (const [k, v] of Object.entries(attr)) sum += attrFighting(Number(k), Number(v));
  return Math.floor(sum);
}
