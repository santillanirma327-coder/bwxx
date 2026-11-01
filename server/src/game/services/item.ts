/** 道具服务: 背包增删改查 */
import type { Player } from '../player.ts';
import type { BagSave, ItemStack } from '../modules/initialSave.ts';

export interface ItemGrant {
  base_id: number;
  quantity?: number;
  num?: number;
  bind?: number;
  exattr?: unknown[];
}

export function getBag(player: Player): BagSave {
  return player.get<BagSave>('bag', () => ({ next_id: 1000, items: [] }));
}

export function findItem(player: Player, baseId: number): ItemStack | undefined {
  return getBag(player).items.find((i) => i.base_id === baseId);
}

export function countItem(player: Player, baseId: number): number {
  return getBag(player).items
    .filter((i) => i.base_id === baseId)
    .reduce((sum, i) => sum + Number(i.num || 0), 0);
}

/* ------------------------------------------------------------------ */
/* ★★ 背包变更通知（客户端背包/仓库自动刷新）                             */
/* ------------------------------------------------------------------ */

/**
 * 背包变化监听器。
 *
 * ## 为什么需要它
 *
 * 改背包的地方有 **50 多处**（发奖 / 消耗 / 抽卡 / 合成 / 商店…），
 * 全靠调用方自己记得调 `bag.pushChange()` 推 `R17001` —— 漏一处，
 * 玩家就要**刷新页面**才看得见拿到的东西。
 *
 * 改成在这里**统一通知**：`item.ts` 只管发通知（它不认识会话），
 * `bag.ts` 订阅后用 `world.getOnline(rid)` 找到会话推包。
 *
 * 这样**新增任何发放点都自动同步**，不用再逐个记得。
 */
export type BagChangeListener = (player: Player) => void;

const bagListeners: BagChangeListener[] = [];

export function onBagChange(fn: BagChangeListener): void {
  bagListeners.push(fn);
}

/**
 * 通知背包变更（推 `R17001`）。
 * ★ 2026-10-04 **改为导出** —— 神兵强化要改**背包道具的 `lev`**（客户端从背包读强化等级），
 *   改完必须让背包模块把新数据推下去，所以 `hero.ts` 也需要调它。
 */
export function notifyBagChange(player: Player): void {
  const notify = () => {
    for (const fn of bagListeners) {
      try {
        fn(player);
      } catch {
        /* 单个监听器出错不影响业务 */
      }
    }
  };
  if (typeof player.afterCommit === 'function') player.afterCommit(notify);
  else notify(); // Compatibility for legacy get/set-only fixtures.
}

/** 发道具（可叠加的合并到已有格） */
export function addItem(player: Player, baseId: number, num = 1, bind = 1): ItemStack {
  const bag = getBag(player);
  // Instances with equipment attributes must not absorb fresh rewards of the same base ID.
  const exist = bag.items.find((i) => i.base_id === baseId && i.bind === bind && !(Array.isArray(i.exattr) && i.exattr.length > 0));
  if (exist) {
    exist.num += num;
    player.markDirty('bag');
    notifyBagChange(player);
    return exist;
  }
  const item: ItemStack = { id: bag.next_id++, base_id: baseId, num, bind };
  bag.items.push(item);
  player.markDirty('bag');
  notifyBagChange(player);
  return item;
}

export function addItems(player: Player, items: ItemGrant[]): void {
  for (const it of items) {
    if (!it || !it.base_id) continue;
    const num = Number(it.quantity ?? it.num ?? 1) || 1;
    addItem(player, Number(it.base_id), num, Number(it.bind ?? 1));
  }
}

export function removeItem(player: Player, baseId: number, num = 1): boolean {
  if (!Number.isSafeInteger(baseId) || baseId <= 0 || !Number.isSafeInteger(num) || num < 0) return false;
  if (num === 0) return true;
  const bag = getBag(player);
  if (countItem(player, baseId) < num) return false;
  let left = num;
  for (let i = bag.items.length - 1; i >= 0 && left > 0; i--) {
    const it = bag.items[i];
    if (it.base_id !== baseId) continue;
    const take = Math.min(it.num, left);
    it.num -= take;
    left -= take;
    if (it.num <= 0) bag.items.splice(i, 1);
  }
  player.markDirty('bag');
  notifyBagChange(player);
  return true;
}

/** 按背包实例 id 删除指定数量 */
export function removeItemById(player: Player, instanceId: number, num = 1): boolean {
  if (!Number.isSafeInteger(instanceId) || instanceId <= 0 || !Number.isSafeInteger(num) || num < 0) return false;
  if (num === 0) return true;
  const bag = getBag(player);
  const idx = bag.items.findIndex((i) => i.id === instanceId);
  if (idx < 0) return false;
  const it = bag.items[idx];
  if (it.num < num) return false;
  it.num -= num;
  if (it.num <= 0) bag.items.splice(idx, 1);
  player.markDirty('bag');
  notifyBagChange(player);
  return true;
}

export function findItemById(player: Player, instanceId: number): ItemStack | undefined {
  return getBag(player).items.find((i) => i.id === instanceId);
}

export function bagUsedSlots(player: Player): number {
  return getBag(player).items.length;
}

/* ------------------------------------------------------------------ */
/* ★★ 装备型道具（带 exattr 的独立实例）                                  */
/* ------------------------------------------------------------------ */

/** 客户端 `ComCt.IEquipAttrType`（`reference/main.beautified.js:78945`）—— 只列本项目用到的 */
export const EquipAttrType = {
  weaponStren: 2,
  /** 命格强化等级（`hero_seal_data#2` 的 `lev`） */
  sealStren: 3,
  /** 命格精炼等级（`hero_seal_data#3` 的 `refine_lev`） */
  sealRefine: 4,
  /** 玉石等级（`hero_jade_data#hero_jade_data` 的 `lev`，0~10） */
  ysLev: 7,
  /** 玉石当前经验（升级用，客户端的 `ysExp`） */
  ysExp: 8,
  /** 命格天命等级（`hero_seal_destiny_data#3`，0~100） */
  mgLev: 11,
  /** 玉石提炼等级 */
  ysTlLev: 15,
  /** 玉石提炼经验 */
  ysTlExp: 16,
  /** 玉石阶（升阶星级，1~5） */
  ysRankNum: 17,
  /** 玉石生效洗炼属性及其候选，对齐原客户端 IEquipAttrType。 */
  ysAttr1: 20,
  ysAttr2: 21,
  ysAttr3: 22,
  ysAttr4: 23,
  ysAttr5: 24,
  ysAttr1_t: 25,
  ysAttr2_t: 26,
  ysAttr3_t: 27,
  ysAttr4_t: 28,
  ysAttr5_t: 29,
} as const;

export type Exattr = { type: number; target: number; value: number; desc: string };

/**
 * 读一条 `exattr` 的数值（等价客户端 `bagCtrl.getExattrVByK(exattr, type)`）。
 *
 * ★ 客户端读的是**数组里第一个 type 相同的条目**，缺省 0
 *   （`main.beautified.js` 的 `getExattrVByK`：遍历 `exattr` 找 `type == k`，找不到返回 0）。
 */
export function getExattr(exattr: unknown, type: number): number {
  if (!Array.isArray(exattr)) return 0;
  for (const e of exattr) {
    if (e && typeof e === 'object' && Number((e as Exattr).type) === type) return Number((e as Exattr).value) || 0;
  }
  return 0;
}

/** 写一条 `exattr`（存在则改 value，不存在则补），返回同一个数组（就地修改） */
export function setExattr(list: Exattr[], type: number, value: number, target = 0, desc = ''): Exattr[] {
  const hit = list.find((e) => Number(e.type) === type);
  if (hit) {
    hit.value = value;
    if (desc) hit.desc = desc;
  } else {
    list.push({ type, target, value, desc });
  }
  return list;
}

/**
 * ★★ 建一个**独立实例**的装备型道具（玉石/命格/神兵这类带等级的）。
 *
 * 为什么不能用 `addItem()`：那个函数会按 `base_id + bind` **并入已有堆叠**，
 * 而两件玉石等级/经验不同、必须各占一格（客户端也是按实例 id 找装备的）。
 */
export function addEquipItem(
  player: Player,
  baseId: number,
  exattr: Exattr[] = [],
  lev = 0,
  bind = 1
): ItemStack {
  const bag = getBag(player);
  const item: ItemStack = { id: bag.next_id++, base_id: baseId, num: 1, bind, lev, exattr };
  bag.items.push(item);
  player.markDirty('bag');
  notifyBagChange(player);
  return item;
}

/**
 * 把武将身上的装备**退回背包**（脱下 / 替换时用）。
 *
 * 退回的是**同一个实例 id**（客户端就是这么认的：`R20000.xxx_list[].id` 与
 * `R17001.items[].id` 是同一套 id），所以这里**不能**新建 id，
 * 否则客户端的"已穿戴"判断会错位。
 */
export function returnEquipItem(
  player: Player,
  entry: { id: number; base_id: number; exattr?: Exattr[]; lev?: number; num?: number },
  bind = 1
): ItemStack {
  const bag = getBag(player);
  const exist = bag.items.find((i) => i.id === Number(entry.id));
  if (exist) {
    exist.num += 1;
    player.markDirty('bag');
    notifyBagChange(player);
    return exist;
  }
  const item: ItemStack = {
    id: Number(entry.id),
    base_id: Number(entry.base_id),
    num: 1,
    bind,
    lev: Number(entry.lev ?? 0),
    exattr: Array.isArray(entry.exattr) ? entry.exattr : [],
  };
  bag.items.push(item);
  player.markDirty('bag');
  notifyBagChange(player);
  return item;
}

/** 从背包**按实例 id 整件拿走**（穿戴时用；返回被拿走的实例） */
export function takeEquipItem(player: Player, instanceId: number): ItemStack | undefined {
  const bag = getBag(player);
  const idx = bag.items.findIndex((i) => i.id === instanceId);
  if (idx < 0) return undefined;
  const it = bag.items[idx];
  if (it.num > 1) {
    /** 理论上装备型道具 num 恒为 1；万一被堆叠了，只拆一件出来 */
    it.num -= 1;
    const copy: ItemStack = { ...it, num: 1, id: bag.next_id++ };
    player.markDirty('bag');
    notifyBagChange(player);
    return copy;
  }
  bag.items.splice(idx, 1);
  player.markDirty('bag');
  notifyBagChange(player);
  return it;
}
