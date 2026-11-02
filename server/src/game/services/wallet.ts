/**
 * 货币/资源服务。
 *
 * 统一用「属性 ID」作为键（见 services/attrs.ts）:
 *   正向 ID = 战斗属性；负向 ID = 玩家资源（-2 铜钱 / -3 元宝 / -45 将魂 ...）
 * 这样配置表里的 award/loss label、协议里的 assets{type,val}、内存存档三者是同一套编号,
 * 不用在每层做转换。
 */
import type { Player } from '../player.ts';
import { RES_ATTR, labelToAttr } from './attrs.ts';

export interface WalletSave {
  /** 属性 id -> 数值 */
  res: Record<string, number>;
}

/** 兼容写法: 与 attrs.RES_ATTR 同源 */
export const ResType = {
  gold: RES_ATTR.gold,
  coin: RES_ATTR.coin,
  exp: RES_ATTR.exp,
  energy: RES_ATTR.energy,
  hero_soul: RES_ATTR.hero_soul,
  contribution: RES_ATTR.contribution,
  prestige: RES_ATTR.prestige,
  jade: RES_ATTR.jade,
  fame: RES_ATTR.exploit,
} as const;

export function getWallet(player: Player): WalletSave {
  return player.get<WalletSave>('wallet', () => ({ res: {} }));
}

/* ------------------------------------------------------------------ */
/* ★★ 资源变更通知（客户端顶部资源栏同步）                                */
/* ------------------------------------------------------------------ */

/**
 * 资源变化监听器。
 *
 * ## 为什么需要它
 *
 * `R12011`（角色全量数据）里带着 `gold` / `coin` / `exp` 等所有资源字段，
 * 客户端顶部的资源栏就读它。但服务端改资源（`addRes`）时**只 `markDirty` 落库、
 * 不通知客户端** → 玩家看到「提示获得了铜钱，顶上还是 0」，**必须刷新页面**才更新。
 *
 * ## 为什么用回调而不是直接 import
 *
 * `wallet.ts` 是底层服务，不能 import `world.ts` / `role.ts`（会绕成循环依赖）。
 * 所以这里只**发通知**，由 `role.ts` 在模块加载时订阅，
 * 再用 `world.getOnline(rid)` 找到会话推包。
 *
 * 回调会**合并**同一 tick 内的多次变更（一次奖励可能改 3 个资源），
 * 避免连推好几个 `R12011`。
 */
export type WalletChangeListener = (player: Player) => void;

const walletListeners: WalletChangeListener[] = [];

type ResourceMutationObserver = (attrId: number, delta: number) => void;
const resourceObservers = new WeakMap<Player, Map<string, ResourceMutationObserver>>();

/** Synchronous domain progress belongs to the caller's transaction; replacing a key makes binding idempotent. */
export function setResourceMutationObserver(player: Player, key: string, observer: ResourceMutationObserver): void {
  let observers = resourceObservers.get(player);
  if (!observers) { observers = new Map(); resourceObservers.set(player, observers); }
  observers.set(key, observer);
}

function observeResourceMutation(player: Player, attrId: number, delta: number): void {
  if (delta === 0) return;
  for (const observer of resourceObservers.get(player)?.values() ?? []) observer(attrId, delta);
}

/** 注册资源变化监听（`role.ts` 用） */
export function onWalletChange(fn: WalletChangeListener): void {
  walletListeners.push(fn);
}

export function notifyWalletChange(player: Player): void {
  const notify = () => {
    for (const fn of walletListeners) {
      try {
        fn(player);
      } catch {
        /* 单个监听器出错不影响业务 */
      }
    }
  };
  if (typeof player.afterCommit === 'function') player.afterCommit(notify);
  else notify();
}

export function getRes(player: Player, attrId: number): number {
  const w = getWallet(player);
  return Math.trunc(Number(w.res[String(attrId)] ?? 0));
}

export function addRes(player: Player, attrId: number, value: number): number {
  const w = getWallet(player);
  const key = String(attrId);
  const delta = Math.trunc(value);
  const cur = Math.trunc(Number(w.res[key] ?? 0)) + delta;
  observeResourceMutation(player, attrId, delta);
  w.res[key] = cur;
  player.markDirty('wallet');
  /** ★ 通知客户端刷新资源栏（否则顶部还显示旧值，要刷新页面才对） */
  notifyWalletChange(player);
  return cur;
}

/** 扣资源，不足返回 false 且不扣 */
export function costRes(player: Player, attrId: number, value: number): boolean {
  if (!Number.isSafeInteger(attrId) || !Object.values(RES_ATTR).includes(attrId as never) ||
      !Number.isSafeInteger(value) || value < 0) return false;
  const w = getWallet(player);
  const key = String(attrId);
  const cur = Math.trunc(Number(w.res[key] ?? 0));
  if (!Number.isSafeInteger(cur) || cur < value) return false;
  if (value === 0) return true;
  observeResourceMutation(player, attrId, -value);
  w.res[key] = cur - value;
  player.markDirty('wallet');
  /** ★ 同 addRes：扣费也要让客户端看到最新余额 */
  notifyWalletChange(player);
  return true;
}

/** 按配置 label 增减资源 */
export function addByLabel(player: Player, label: string, num: number): boolean {
  const id = labelToAttr(label);
  if (id === undefined) return false;
  addRes(player, id, num);
  return true;
}

export function getByLabel(player: Player, label: string): number {
  const id = labelToAttr(label);
  return id === undefined ? 0 : getRes(player, id);
}

/** 批量发放协议里的 assets[{type,val}] */
export function addAssets(player: Player, assets: { type: number | string; val: number }[]): void {
  for (const a of assets) {
    const id = Number(a.type);
    if (!Number.isFinite(id)) continue;
    addRes(player, id, Number(a.val) || 0);
  }
}

/** 导出给客户端使用的 assets 列表 */
export function snapshotAssets(player: Player, onlyNegative = true): { type: number; val: number }[] {
  const w = getWallet(player);
  const out: { type: number; val: number }[] = [];
  for (const [k, v] of Object.entries(w.res)) {
    const id = Number(k);
    if (onlyNegative && id >= 0) continue;
    out.push({ type: id, val: Math.trunc(Number(v)) });
  }
  return out;
}
