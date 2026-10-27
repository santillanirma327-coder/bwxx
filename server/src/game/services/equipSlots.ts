/**
 * 武将「装备型子系统」槽位服务 —— **命格 / 玉石 / 锦囊** 的穿戴与脱下。
 *
 * ## 为什么单独抽一个服务
 *
 * 这三套系统的**协议号各不同、槽位数不同**（命格 2 / 玉石 8 / 锦囊 12），
 * 但穿戴流程完全一致：
 * ```
 * 校验道具（分组/等级/星级/位置限制）→ 从背包拿走那**一个实例** →
 * 放进 hero.<xxx>_list（同位置已有就先退回背包）→ 推 R20000 + R17001
 * ```
 * 三份复制粘贴会很快分叉（本项目已经踩过：`onDonate` 里那段"顺手加技能等级"
 * 就是这么长出来的），所以统一在这里实现，模块只负责解析协议字段。
 *
 * ## ⚠️ 关键约定（全是踩过的坑）
 *
 * 1. **穿戴/脱下移动的是「背包实例 id」**（`R17000/R17001.items[].id` 与
 *    `R20000.<xxx>_list[].id` 是同一套 id）—— 脱下时必须**沿用原 id 退回**，
 *    新建 id 客户端会当成"另一件"，出现"穿上了但格子里还是空的"。
 * 2. **带等级的装备不能堆叠**：玉石/命格每件等级不同，发放要走
 *    `item.ts: addEquipItem()`（独立实例）。
 * 3. 位置条件来自配置（玉石 `hero_jade_pos`、锦囊 `hero_jinnang_data#pos`）：
 *    `need_role_lev` / `need_star`。**别自己编条件**，官方表里玉石 8 个孔位
 *    全是 `need_role_lev = 125`。
 * 4. 改完武将**必须** `markSystemDirty(player, 'hero')`（推 R20000），
 *    改完背包 `item.ts` 已自动推 R17001。
 */
import type { Player } from '../player.ts';
import type { GameData } from '../../data/configLoader.ts';
import type { EquipEntry, HeroEntity } from '../modules/hero.ts';
import { findItemById, returnEquipItem, takeEquipItem, type Exattr } from './item.ts';
import { markSystemDirty } from './systemSync.ts';
import {heroLinkEffective} from './heroLinkState.ts';

export type EquipKind = 'seal' | 'jade' | 'jinnang';

export interface EquipKindCfg {
  /** 武将实体上的列表字段 */
  listField: 'seal_list' | 'jade_list' | 'jinnang_list';
  /** 允许的道具分组（`item_data.get_data[].group`，客户端 `EItmGp`） */
  groups: number[];
  /** 槽位数量 */
  maxPos: number;
  /** 中文名（回包文案用） */
  name: string;
  /** 位置条件表（sheet 里的行含 need_role_lev / need_star / need_type） */
  posTable?: { table: string; sheet: string };
  /**
   * 位置是否由**道具自身的 `type`** 决定（命格：type 1/2 = 印/鼓，对应 seal1/seal2）。
   * 玉石/锦囊是客户端在请求里直接给 `pos`。
   */
  posFromItem?: boolean;
}

export const EQUIP_KIND_CFG: Record<EquipKind, EquipKindCfg> = {
  seal: {
    listField: 'seal_list',
    groups: [22],
    maxPos: 2,
    name: '命格',
    /** 客户端 `getHeroEquipType(gp22, 1|2)` → `equipTypeList.seal1|seal2`，pos 就是 1|2 */
    posFromItem: true,
  },
  jade: {
    listField: 'jade_list',
    groups: [25],
    maxPos: 8,
    name: '玉石',
    posTable: { table: 'hero_jade_data', sheet: 'hero_jade_pos' },
    /**
     * ⚠️ 玉石**位置由客户端在请求里给**（`S20050 {pos, item_id}`，一键装备就是按 1..8 逐个发），
     *   服务端只需校验 `hero_jade_pos[pos].need_type == 道具.type`。
     *   一开始写成"按道具 type 推位置"是错的：type1 的玉石发到 pos2 也会被**静默装到 pos1**，
     *   客户端看到的和请求的对不上（实测：穿 pos2 却出现在 pos1、紧接着的 pos1 请求报"没有这件玉石"）。
     */
    posFromItem: false,
  },
  jinnang: {
    listField: 'jinnang_list',
    groups: [5],
    maxPos: 12,
    name: '锦囊',
    posTable: { table: 'hero_jinnang_data', sheet: 'pos' },
  },
};

export interface SlotResult {
  ok: boolean;
  msg?: string;
}

interface ItemRow {
  name?: string;
  group?: number;
  type?: number;
  color?: number;
}

/** 取道具的基础配置行 */
export function itemRow(data: GameData, baseId: number): ItemRow {
  return data.record<ItemRow>('item_data', 'get_data', baseId) ?? {};
}

/** 该道具是否属于某类装备槽 */
export function itemFitsKind(data: GameData, kind: EquipKind, baseId: number): boolean {
  const row = itemRow(data, baseId);
  return EQUIP_KIND_CFG[kind].groups.includes(Number(row.group ?? 0));
}

/**
 * 位置条件（`hero_jade_pos[pos]` / `hero_jinnang_data#pos[pos]`）。
 * 命格没有位置条件表 → 返回 null（它靠道具 type 选位）。
 */
export function posCondition(data: GameData, kind: EquipKind, pos: number): { need_type?: number; need_star?: number; need_role_lev?: number } | null {
  const cfg = EQUIP_KIND_CFG[kind];
  if (!cfg.posTable) return null;
  const row = data.record<{ need_type?: number; need_star?: number; need_role_lev?: number }>(
    cfg.posTable.table,
    cfg.posTable.sheet,
    pos
  );
  return row ?? null;
}

/** 道具应该穿到哪个位置（命格/玉石用道具 `type`；锦囊由调用方给） */
export function posFromItem(data: GameData, kind: EquipKind, baseId: number): number {
  return Math.trunc(Number(itemRow(data, baseId).type ?? 0)) || 0;
}

/** `hero.<listField>` 的读写（TS 上比字符串索引安全） */
export function equipList(hero: HeroEntity, kind: EquipKind): EquipEntry[] {
  const field = EQUIP_KIND_CFG[kind].listField;
  if (!Array.isArray(hero[field])) hero[field] = [];
  return hero[field] as EquipEntry[];
}

export function entryAtPos(hero: HeroEntity, kind: EquipKind, pos: number): EquipEntry | undefined {
  return equipList(hero, kind).find((e) => Number(e.pos) === Number(pos));
}

/**
 * **穿戴**。
 *
 * @param pos 目标槽位；命格传 0 表示"由道具 type 决定"
 * @returns 位置非法 / 条件不满足 / 道具不存在 时 `ok:false` + 中文原因
 */
export function wearEquip(
  player: Player,
  hero: HeroEntity,
  kind: EquipKind,
  pos: number,
  instanceId: number,
  data: GameData
): SlotResult {
  const cfg = EQUIP_KIND_CFG[kind];
  const item = findItemById(player, instanceId);
  if (!item) return { ok: false, msg: `没有这件${cfg.name}` };
  if (!itemFitsKind(data, kind, Number(item.base_id))) return { ok: false, msg: `该道具不是${cfg.name}` };

  const row = itemRow(data, Number(item.base_id));
  const target = cfg.posFromItem ? posFromItem(data, kind, Number(item.base_id)) : Math.trunc(Number(pos) || 0);
  if (target < 1 || target > cfg.maxPos) return { ok: false, msg: `${cfg.name}位置无效` };

  /** 位置条件（等级 / 星级 / 类型） */
  const cond = posCondition(data, kind, target);
  if (cond) {
    const needLev = Math.trunc(Number(cond.need_role_lev ?? 0));
    if (needLev > 0 && player.lev < needLev) return { ok: false, msg: `主角等级需达到 ${needLev} 级` };
    const needStar = Math.trunc(Number(cond.need_star ?? 0));
    if (needStar > 0 && Number(heroLinkEffective(data,player,hero).star) < needStar) return { ok: false, msg: `武将需 ${needStar} 星` };
    const needType = Math.trunc(Number(cond.need_type ?? 0));
    /**
     * 玉石每个孔位只收对应类型的玉石（`hero_jade_pos.need_type`）。
     * ⚠️ 锦囊的 `pos.type` 只有 1/2，而道具 type 有 1/2/4（4 = 特殊锦囊，
     *    配置 `hero_jinnang_data#desc` 里写"仅限 1 名武将佩戴"）
     *    ⇒ 特殊锦囊**不受**位置类型限制。
     */
    if (needType > 0 && Number(row.type ?? 0) !== needType && Number(row.type ?? 0) !== 4) {
      return { ok: false, msg: `${cfg.name}类型与孔位不符` };
    }
  }

  /**
   * ★ 槽位已占用：**先把旧的退回背包再穿新的**。
   *   客户端也有专门的"换"协议（玉石 20052 / 锦囊 20032），那条路会先脱再穿；
   *   但自动装备（`autoYsEq`）是逐个 `send20050` 打上来的，
   *   如果这里直接拒绝，玩家点"一键装备"就会有一半格子装不上。
   */
  const old = entryAtPos(hero, kind, target);
  if (old) {
    returnEquipItem(player, { id: Number(old.id), base_id: Number(old.base_id), exattr: old.exattr, lev: Number(old.lev ?? 0) }, old.bind ?? 1);
    const list = equipList(hero, kind);
    const idx = list.findIndex((e) => Number(e.pos) === Number(target));
    if (idx >= 0) list.splice(idx, 1);
  }

  /** 从背包取走这**一个实例**（保留 id / exattr / lev） */
  const taken = takeEquipItem(player, instanceId);
  if (!taken) return { ok: false, msg: `没有这件${cfg.name}` };

  equipList(hero, kind).push({
    id: Number(taken.id),
    base_id: Number(taken.base_id),
    bind: taken.bind,
    pos: target,
    lev: Number(taken.lev ?? 0),
    exattr: Array.isArray(taken.exattr) ? (taken.exattr as Exattr[]) : [],
  });
  player.markDirty('hero');
  markSystemDirty(player, 'hero');
  return { ok: true };
}

/** **脱下**：把该位置的装备按**原实例 id** 退回背包 */
export function takeOffEquip(player: Player, hero: HeroEntity, kind: EquipKind, pos: number): SlotResult {
  const cfg = EQUIP_KIND_CFG[kind];
  const list = equipList(hero, kind);
  const idx = list.findIndex((e) => Number(e.pos) === Number(pos));
  if (idx < 0) return { ok: false, msg: `该位置没有${cfg.name}` };
  const [entry] = list.splice(idx, 1);
  returnEquipItem(player, {
    id: Number(entry.id),
    base_id: Number(entry.base_id),
    exattr: Array.isArray(entry.exattr) ? (entry.exattr as Exattr[]) : [],
    lev: Number(entry.lev ?? 0),
  }, entry.bind ?? 1);
  player.markDirty('hero');
  markSystemDirty(player, 'hero');
  return { ok: true };
}

/**
 * 「同位置可替换列表」—— `R20053`（玉石）/ `R20033`（锦囊）用。
 *
 * 客户端 `on20053` 会按 `pos` 过滤，然后列出**别的武将**在该位置上的同类装备，
 * 让玩家选一个替换过来（`S20052/S20032` 是交换协议）。
 */
export function samePosEntries(
  heroes: HeroEntity[],
  kind: EquipKind,
  pos: number,
  excludeHeroId: number
): { id: number; base_id: number; pos: number; hero_id: number; hero_name: string; exattr: Exattr[] }[] {
  const out: { id: number; base_id: number; pos: number; hero_id: number; hero_name: string; exattr: Exattr[] }[] = [];
  for (const hero of heroes) {
    if (Number(hero.id) === Number(excludeHeroId)) continue;
    const e = entryAtPos(hero, kind, pos);
    if (!e) continue;
    out.push({
      id: Number(e.id),
      base_id: Number(e.base_id),
      pos: Number(e.pos),
      hero_id: Number(hero.id),
      hero_name: '',
      exattr: Array.isArray(e.exattr) ? (e.exattr as Exattr[]) : [],
    });
  }
  return out;
}

/** **交换**两件装备（`S20052` / `S20032`：把 A 武将某位置的装备换到 B 武将同位置） */
export function swapEquip(
  player: Player,
  kind: EquipKind,
  srcHero: HeroEntity,
  srcPos: number,
  tarHero: HeroEntity,
  tarPos: number
): SlotResult {
  const srcList = equipList(srcHero, kind);
  const tarList = equipList(tarHero, kind);
  const si = srcList.findIndex((e) => Number(e.pos) === Number(srcPos));
  const ti = tarList.findIndex((e) => Number(e.pos) === Number(tarPos));
  if (si < 0 && ti < 0) return { ok: false, msg: '两边都没有可交换的装备' };
  const sEntry = si >= 0 ? srcList[si] : undefined;
  const tEntry = ti >= 0 ? tarList[ti] : undefined;
  if (si >= 0) srcList.splice(si, 1);
  if (ti >= 0) tarList.splice(ti, 1);
  if (tEntry) srcList.push({ ...tEntry, pos: Number(srcPos) });
  if (sEntry) tarList.push({ ...sEntry, pos: Number(tarPos) });
  player.markDirty('hero');
  markSystemDirty(player, 'hero');
  return { ok: true };
}
