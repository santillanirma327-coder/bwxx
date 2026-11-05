import type {GameContext} from '../types.ts';
import type {Player} from '../player.ts';
import {grantByDesc, parseDescriptors, type GrantResult} from './rewards.ts';
import {assertEconomicState} from './welfareValidation.ts';
import {markSystemDirty} from './systemSync.ts';

export class LimitedGiftError extends Error {}
type Row = Record<string, any>;
interface Offer {openedAt: number; expiresAt: number; bought: number}
export interface LimitedGiftSave {version: 1; offers: Record<string, Offer>; legacyReconciled: true}
const contexts = new WeakMap<Player, GameContext>();
const object = (v: unknown): v is Record<string, any> => !!v && typeof v === 'object' && !Array.isArray(v);
const integer = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;
const fail = (msg = '限时礼包存档异常，请联系管理员修复'): never => {throw new LimitedGiftError(msg);};

export function assertLimitedGiftSave(raw: unknown, previous?: unknown): void {
  for (const value of [raw, previous]) {
    if (value === undefined) continue;
    if (!object(value) || value.version !== 1 || value.legacyReconciled !== true || !object(value.offers)) fail();
    for (const [key, offer] of Object.entries(value.offers)) {
      if (!/^[1-9]\d*$/.test(key) || !Number.isSafeInteger(Number(key)) || !object(offer)
        || !integer(offer.openedAt) || offer.openedAt <= 0 || !integer(offer.expiresAt) || offer.expiresAt <= offer.openedAt
        || offer.expiresAt > 2147483647 || !integer(offer.bought)) fail();
    }
  }
  const before = previous as LimitedGiftSave | undefined;
  const after = raw as LimitedGiftSave | undefined;
  if (!before) return;
  for (const [key, old] of Object.entries(before.offers)) {
    const next = after?.offers[key];
    if (!next || next.openedAt !== old.openedAt || next.expiresAt !== old.expiresAt || next.bought < old.bought)
      fail('限时礼包保存不能减少或改写已有权益');
  }
}

function rawModule(ctx: GameContext, key: string): unknown {
  const p = ctx.session.player!, repo = ctx.world.deps.repo, raw = repo.loadModule<unknown>(p.rid, key, undefined);
  if (raw === undefined && repo.listModules(p.rid).includes(key)) fail(`限时礼包依赖${key}持久存档无法读取`);
  return raw;
}
function readSave(ctx: GameContext): LimitedGiftSave | undefined {
  const durable = rawModule(ctx, 'limitedGifts');
  assertLimitedGiftSave(durable);
  const pending = ctx.session.player!.read<LimitedGiftSave>('limitedGifts');
  assertLimitedGiftSave(pending, durable);
  return pending;
}
function rows(ctx: GameContext): Row[] {
  const data = ctx.world.deps.data, list = data.records<Row>('charge_time_limit_gift_data', '1'), ids = new Set<number>(), gifts = new Set<number>();
  for (const row of list) {
    const product = data.record<Row>('charge_data', 'product', row.charge_id), award = parseDescriptors(row.award);
    if (![1,2].includes(row.type) || !integer(row.gift_id) || row.gift_id === 0 || gifts.has(row.gift_id)
      || row.gift_id > 2147483647 || !integer(row.charge_id) || row.charge_id === 0 || row.charge_id > 2147483647 || ids.has(row.charge_id)
      || !integer(row.price) || row.price === 0 || row.price * 10 > 0xffffffff
      || !integer(row.active) || row.active === 0 || !integer(row.time) || row.time === 0
      || !integer(row.purchase) || row.purchase === 0 || row.purchase > 2147483647 || !product || product.type !== (row.type === 1 ? 10 : 11) || product.price !== row.price
      || !object(row.award) || !award.length || award.length !== Object.keys(row.award).length
      || award.some(d => d.type !== 'gain' || d.label !== 'item' || !integer(d.base_id) || d.base_id === 0 || d.base_id > 2147483647 || !integer(d.num) || d.num === 0 || d.num > 2147483647
        || !data.record('item_data', 'get_data', d.base_id))) fail('限时礼包商品或奖励配置异常');
    ids.add(row.charge_id); gifts.add(row.gift_id);
  }
  return list;
}
function nowOf(ctx: GameContext): number {
  const now = ctx.world.now(); if (!integer(now) || now <= 0 || now > 2147483647) fail('限时礼包服务器时间异常'); return now;
}
function maxStar(raw: unknown): number {
  if (raw === undefined) return 0;
  if (!object(raw) || !Array.isArray(raw.heroes)) fail('限时礼包依赖武将存档异常');
  let max = 0;
  for (const hero of raw.heroes) {
    if (!object(hero) || !integer(hero.star) || hero.star === 0) fail('限时礼包依赖武将星级异常');
    max = Math.max(max, hero.star);
  }
  return max;
}
function legacyBought(ctx: GameContext, row: Row): number {
  let bought = 0;
  for (const raw of [rawModule(ctx, 'recharge'), ctx.session.player!.read<Row>('recharge')]) {
    for (const key of ['gift_bought','limit_gift']) {
      const list = object(raw) ? raw[key] : undefined; if (list === undefined) continue;
      if (!Array.isArray(list) || list.some(v => !integer(v))) fail('限时礼包历史购买记录异常');
      if (list.includes(row.gift_id) || list.includes(row.charge_id)) bought = Math.max(bought, row.purchase);
    }
  }
  return bought;
}

/** Prepare on detached data; login and successful gameplay own persistence. Queries never call this. */
function prepare(ctx: GameContext, acquiredStar = 0): LimitedGiftSave | undefined {
  const p = ctx.session.player!, original = readSave(ctx), now = nowOf(ctx), list = rows(ctx);
  assertEconomicState(ctx, ['recharge']);
  const durableHero = rawModule(ctx, 'hero'); maxStar(durableHero);
  const star = Math.max(maxStar(p.read('hero')), acquiredStar);
  if (!integer(p.lev) || p.lev <= 0 || !integer(acquiredStar)) fail('限时礼包触发条件异常');
  const next: LimitedGiftSave = original ? structuredClone(original) : {version: 1, offers: {}, legacyReconciled: true}; let changed = false;
  for (const row of list) {
    if (next.offers[row.charge_id]) continue;
    const bought = original ? 0 : legacyBought(ctx, row);
    if (!bought && (row.type === 1 ? star : p.lev) < row.active) continue;
    if (!Number.isSafeInteger(now + row.time) || now + row.time > 2147483647) fail('限时礼包期限超出范围');
    next.offers[row.charge_id] = {openedAt: now, expiresAt: now + row.time, bought}; changed = true;
  }
  return changed ? next : undefined;
}

export function bindAndMigrateLimitedGifts(ctx: GameContext): void {
  const p = ctx.session.player!; contexts.set(p, ctx);
  ctx.world.deps.repo.setModuleValidator('limitedGifts', assertLimitedGiftSave);
  const next = prepare(ctx); if (next) p.commitMutation(() => p.set('limitedGifts', next));
}
/** Called in the actual upgrade/acquisition transaction; no request can invent an activation time. */
export function observeLimitedGiftProgress(ctx: GameContext, acquiredStar = 0): void {
  const p = ctx.session.player; if (!p || !contexts.has(p)) return;
  const next = prepare(ctx, acquiredStar); if (!next) return;
  p.set('limitedGifts', next); p.afterCommit(() => markSystemDirty(p, 'limitedGifts'));
}
export function recordLimitedGiftHero(player: Player, star: number): void {
  const ctx = contexts.get(player); if (ctx?.session.player === player) observeLimitedGiftProgress(ctx, star);
}

export function limitedGiftPayload(ctx: GameContext): {gift_list: {gift_id: number; left_num: number; expire_time: number}[]} {
  const save = readSave(ctx), now = nowOf(ctx);
  return {gift_list: rows(ctx).flatMap(row => {
    const offer = save?.offers[row.charge_id]; if (!offer) return [];
    return [{gift_id: row.gift_id, left_num: now >= offer.openedAt && now < offer.expiresAt ? Math.max(0, row.purchase - offer.bought) : 0, expire_time: offer.expiresAt}];
  })};
}
export function validateLimitedGiftPurchase(ctx: GameContext, productId: number, quantity = 1): Row {
  const row = rows(ctx).find(row => row.charge_id === productId), save = readSave(ctx), now = nowOf(ctx), offer = save?.offers[productId];
  if (!row || !offer) fail('限时礼包尚未达到开放条件');
  if (!integer(quantity) || quantity === 0 || !Number.isSafeInteger(offer.bought + quantity) || offer.bought + quantity > row.purchase) fail('限时礼包已达购买上限');
  if (now < offer.openedAt) fail('限时礼包尚未开始'); if (now >= offer.expiresAt) fail('限时礼包已过期');
  return row;
}
export function deliverLimitedGift(ctx: GameContext, productId: number): GrantResult {
  const row = validateLimitedGiftPurchase(ctx, productId), p = ctx.session.player!, save = p.read<LimitedGiftSave>('limitedGifts')!;
  const got = grantByDesc(p, row.award); save.offers[productId].bought++; p.markDirty('limitedGifts');
  p.afterCommit(() => {
    ctx.session.send(12307, {res: 1, msg: '', gift_id: row.gift_id, left_num: Math.max(0, row.purchase - save.offers[productId].bought)});
    markSystemDirty(p, 'limitedGifts');
  });
  return got;
}
