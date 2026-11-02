import type {GameContext} from '../types.ts';
import type {Player} from '../player.ts';
import {assertLimitedGiftSave, type LimitedGiftSave} from './limitedGifts.ts';
import {assertEconomicState} from './welfareValidation.ts';
import {grantByDesc, parseDescriptors, type GrantResult} from './rewards.ts';
import {RES_ATTR} from './attrs.ts';

export class LuoyangGiftError extends Error {}
type Row = Record<string, any>;
type Save = LimitedGiftSave;
const ready = new WeakSet<Player>();
const object = (v: unknown): v is Record<string, any> => !!v && typeof v === 'object' && !Array.isArray(v);
const int = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;
const fail = (message: string): never => {throw new LuoyangGiftError(message);};
function number(v: unknown): number {
  if (typeof v !== 'number' && (typeof v !== 'string' || !/^\d+$/.test(v))) fail('洛阳礼包条件配置异常');
  const n = Number(v); if (!int(n)) fail('洛阳礼包条件配置异常'); return n;
}
export function assertLuoyangGiftSave(raw: unknown): void {
  try {assertLimitedGiftSave(raw);} catch {fail('洛阳礼包存档异常，请联系管理员修复');}
}
function raw(ctx: GameContext, key: string): unknown {
  const p = ctx.session.player!, repo = ctx.world.deps.repo, value = repo.loadModule<unknown>(p.rid, key, undefined);
  if (value === undefined && repo.listModules(p.rid).includes(key)) fail(`洛阳礼包依赖${key}持久存档无法读取`);
  return value;
}
function read(ctx: GameContext): Save | undefined {
  assertLuoyangGiftSave(raw(ctx, 'luoyangGifts')); const pending = ctx.session.player!.read<Save>('luoyangGifts'); assertLuoyangGiftSave(pending); return pending;
}
function nowOf(ctx: GameContext): number {
  const now = ctx.world.now(); if (!int(now) || now <= 0 || now > 2147483647) fail('洛阳礼包服务器时间异常'); return now;
}
function rows(ctx: GameContext): Row[] {
  const data = ctx.world.deps.data, list = data.records<Row>('luoyang_data', 'luoyang_basic'), ids = new Set<number>(), gifts = new Set<number>();
  for (const r of list) {
    const product = data.record<Row>('charge_data', 'product', r.charge_id), award = parseDescriptors(r.award), c = r.condition;
    if (!int(r.gift_id) || r.gift_id === 0 || r.gift_id > 2147483647 || gifts.has(r.gift_id)
      || !int(r.charge_id) || r.charge_id === 0 || ids.has(r.charge_id) || !int(r.price) || r.price === 0 || r.price * 10 > 0xffffffff
      || !product || product.type !== 19 || product.price !== r.price || !int(r.time) || r.time === 0 || !int(r.limit) || r.limit === 0 || r.limit > 32767
      || !object(c) || Object.keys(c).some(k => !['lev','lev_greater','dungon_tower_pass','charge_sum'].includes(k))
      || !object(c.charge_sum) || number(c.charge_sum[0]) > number(c.charge_sum[1])
      || !['lev','lev_greater','dungon_tower_pass'].some(k => c[k] !== undefined)
      || ['lev','lev_greater','dungon_tower_pass'].some(k => c[k] !== undefined && number(c[k]) <= 0)
      || !object(r.award) || !award.length || award.length !== Object.keys(r.award).length
      || award.some(d => d.type !== 'gain' || d.label !== 'item' || !int(d.base_id) || d.base_id === 0 || d.base_id > 2147483647
        || !int(d.num) || d.num === 0 || d.num > 2147483647 || !data.record('item_data', 'get_data', d.base_id))) fail('洛阳礼包商品、条件或奖励配置异常');
    ids.add(r.charge_id); gifts.add(r.gift_id);
  }
  return list;
}
/** dungon_tower is dungeon_data type1, not hard_tower_data or the independent trial.best. */
function normalFloor(ctx: GameContext): number {
  const inspect = (saved: unknown): number => {
    if (saved === undefined) return 0;
    if (!object(saved) || saved.his !== undefined && !object(saved.his)) fail('洛阳礼包依赖普通塔记录异常');
    let floor = 0;
    for (const [key, h] of Object.entries(saved.his ?? {})) {
      if (!object(h) || !int(h.count) || h.dungeon_id !== undefined && Number(h.dungeon_id) !== Number(key)) fail('洛阳礼包依赖普通塔通关次数异常');
      const row = ctx.world.deps.data.record<Row>('dungeon_data', 'baseConfig', Number(key));
      if (h.count > 0 && row?.type === 1 && int(row.pass)) floor = Math.max(floor, row.pass);
    }
    return floor;
  };
  inspect(raw(ctx, 'dungeon')); return inspect(ctx.session.player!.read('dungeon'));
}
function source(ctx: GameContext): {level: number; cash: number; floor: number} {
  assertEconomicState(ctx, ['wallet','recharge']); const p = ctx.session.player!, level = p.lev;
  if (!int(level) || level === 0) fail('洛阳礼包角色等级异常');
  const cash = p.read<{res: Record<string, number>}>('wallet')?.res[String(RES_ATTR.money)] ?? 0;
  return {level, cash, floor: normalFloor(ctx)};
}
function eligible(r: Row, s: ReturnType<typeof source>): boolean {
  const c = r.condition;
  return s.cash >= number(c.charge_sum[0]) && s.cash <= number(c.charge_sum[1])
    && (c.lev === undefined || s.level >= number(c.lev)) && (c.lev_greater === undefined || s.level > number(c.lev_greater))
    && (c.dungon_tower_pass === undefined || s.floor >= number(c.dungon_tower_pass));
}
function legacy(ctx: GameContext): Map<number, number> {
  const claims = new Map<number, number>();
  for (const saved of [raw(ctx, 'luoyang'), ctx.session.player!.read<unknown>('luoyang')]) {
    if (saved === undefined) continue;
    assertLegacyLuoyangSave(saved);
    for (const [id, count] of Object.entries(saved.bought ?? {})) {
      if (!/^\d+$/.test(id) || !int(count)) fail('洛阳礼包历史购买次数异常');
      claims.set(Number(id), Math.max(count, claims.get(Number(id)) ?? 0));
    }
  }
  return claims;
}
function assertLegacyLuoyangSave(saved: unknown): void {
  if (saved === undefined) return;
  if (!object(saved) || saved.bought !== undefined && !object(saved.bought)) fail('洛阳礼包历史购买记录异常');
  for (const [key, value] of Object.entries(saved.bought ?? {})) if (!/^\d+$/.test(key) || !int(value)) fail('洛阳礼包历史购买次数异常');
}
function prepare(ctx: GameContext): {save: Save; opened: number[]} | undefined {
  const original = read(ctx), saved: Save = original ? structuredClone(original) : {version: 1, offers: {}, legacyReconciled: true};
  const time = nowOf(ctx), s = source(ctx), old = original ? new Map<number, number>() : legacy(ctx), opened: number[] = [];
  for (const r of rows(ctx)) {
    if (saved.offers[r.charge_id]) continue;
    const bought = Math.max(old.get(r.charge_id) ?? 0, old.get(r.gift_id) ?? 0);
    if (!bought && !eligible(r, s)) continue;
    if (!Number.isSafeInteger(time + r.time) || time + r.time > 2147483647) fail('洛阳礼包期限超出范围');
    saved.offers[r.charge_id] = {openedAt: time, expiresAt: time + r.time, bought}; opened.push(r.charge_id);
  }
  return opened.length ? {save: saved, opened} : undefined;
}
/** The native31601 controller displays one entry. Higher reached milestones lead; buying reveals the next eligible offer. */
function selected(ctx: GameContext): Row | undefined {
  const saved = read(ctx), now = nowOf(ctx), s = source(ctx);
  const priority = (r: Row) => Math.max(number(r.condition.lev ?? 0), r.condition.lev_greater === undefined ? 0 : number(r.condition.lev_greater) + 1,
    number(r.condition.dungon_tower_pass ?? 0));
  return rows(ctx).filter(r => {
    const o = saved?.offers[r.charge_id]; return o && o.openedAt <= now && now < o.expiresAt && o.bought < r.limit && eligible(r, s);
  }).sort((a,b) => priority(b) - priority(a) || a.gift_id - b.gift_id)[0];
}
export function luoyangGiftPayload(ctx: GameContext): {gift_list: {gift_id: number; expire: number; buy_times: number}[]} {
  const r = selected(ctx), saved = read(ctx), o = r && saved?.offers[r.charge_id];
  return {gift_list: r && o ? [{gift_id: r.gift_id, expire: o.expiresAt, buy_times: o.bought}] : []};
}
export function bindAndMigrateLuoyangGifts(ctx: GameContext): void {
  const p = ctx.session.player!; ready.add(p); ctx.world.deps.repo.setModuleValidator('luoyangGifts', assertLuoyangGiftSave);
  ctx.world.deps.repo.setModuleValidator('luoyang', assertLegacyLuoyangSave);
  const plan = prepare(ctx); if (plan) p.commitMutation(() => p.set('luoyangGifts', plan.save));
}
export function observeLuoyangGiftProgress(ctx: GameContext): void {
  const p = ctx.session.player; if (!p || !ready.has(p)) return;
  const plan = prepare(ctx); if (!plan) return; p.set('luoyangGifts', plan.save);
  p.afterCommit(() => {
    const payload = luoyangGiftPayload(ctx); ctx.session.send(31601, payload);
    const r = selected(ctx); if (r && plan.opened.includes(r.charge_id) && r.is_pop === 1) ctx.session.send(31602, {gift_id: r.gift_id, expire: plan.save.offers[r.charge_id].expiresAt});
  });
}
export function validateLuoyangGiftPurchase(ctx: GameContext, productId: number, quantity = 1): Row {
  const r = selected(ctx);
  if (!r || r.charge_id !== productId) fail('洛阳商队礼包尚未开放、已过期或不是当前展示商品');
  const o = read(ctx)!.offers[productId];
  if (!int(quantity) || quantity === 0 || !Number.isSafeInteger(o.bought + quantity) || o.bought + quantity > r.limit) fail('洛阳商队礼包已达购买上限');
  return r;
}
export function deliverLuoyangGift(ctx: GameContext, productId: number): GrantResult {
  const r = validateLuoyangGiftPurchase(ctx, productId), p = ctx.session.player!, saved = p.read<Save>('luoyangGifts')!;
  const got = grantByDesc(p, r.award); saved.offers[productId].bought++; p.markDirty('luoyangGifts');
  p.afterCommit(() => ctx.session.send(31601, luoyangGiftPayload(ctx))); return got;
}
