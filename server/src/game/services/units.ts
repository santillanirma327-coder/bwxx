/**
 * `unit_data`（敌方阵容表）访问器。
 *
 * 表结构（键都是**单位 id**，不是 dungeon_id / 关卡号）：
 * ```
 * unit  { id: 101001, name: "夏侯惇", hero_base_id: 105060 }        —— 单位的守将（关卡节点头像）
 * hero  { id: 101001, pos: 1, hero_base_id: 105060, lev: 20, star: 5, wake_lev: "" }
 *        ↑ 同一个 id 有 6 行 = 该单位的 6 人阵容
 * ```
 *
 * ★ 副本 `dungeon_data.baseConfig[].unit_id` 就指向这里；
 *   而**困难模式的 `hard_tower_data.unit_id_1/2`（1000001+）不在表里**（见 `rgman.ts`）。
 */
import type { GameData } from '../../data/configLoader.ts';

export interface UnitRow {
  id?: unknown;
  name?: unknown;
  hero_base_id?: unknown;
}

export interface UnitHeroRow {
  id?: unknown;
  pos?: unknown;
  hero_base_id?: unknown;
  lev?: unknown;
  star?: unknown;
  wake_lev?: unknown;
}

/**
 * 按单位 id 建索引（34526 行 × 每次查 6 行，逐次线性扫描太浪费）。
 * 缓存 key 是 `GameData` 实例 —— 配置表在进程内是单例。
 */
const heroIndex = new WeakMap<GameData, Map<number, UnitHeroRow[]>>();

export function unitHeroes(data: GameData, unitId: number): UnitHeroRow[] {
  let map = heroIndex.get(data);
  if (!map) {
    map = new Map();
    for (const row of data.records<UnitHeroRow>('unit_data', 'hero')) {
      const id = Number(row.id ?? 0);
      const list = map.get(id);
      if (list) list.push(row);
      else map.set(id, [row]);
    }
    heroIndex.set(data, map);
  }
  return map.get(Number(unitId)) ?? [];
}

/** 单位的守将 `hero_base_id`（关卡节点上的头像就是它）；查不到返回 0 */
export function unitBossId(data: GameData, unitId: number): number {
  const row = data.sheet<UnitRow>('unit_data', 'unit')[String(Number(unitId))];
  return Number(row?.hero_base_id ?? 0);
}

/** 单位的名字（战报里当敌方队伍名用） */
export function unitName(data: GameData, unitId: number): string {
  const row = data.sheet<UnitRow>('unit_data', 'unit')[String(Number(unitId))];
  return String(row?.name ?? '');
}
