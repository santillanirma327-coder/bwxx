import type { GameContext } from '../types.ts';
import type { Player } from '../player.ts';
import type { GameData } from '../../data/configLoader.ts';
import { assertWeaponInstanceProgress } from './weaponProgressValidation.ts';
import { assertSnapupSave } from './snapupValidation.ts';
import { RES_ATTR } from './attrs.ts';
const object = (v: unknown): v is Record<string, any> => !!v && typeof v === 'object' && !Array.isArray(v);
const integer = (v: unknown) => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;
export class WelfareStateError extends Error {}

/** Economic reward postconditions run inside the owning transaction, before SQL or notifications.
 * 12011 uses uint32 resources except exp (int64). Do not retroactively reject an
 * unchanged legacy balance; repeated descriptors/aliases share the final balance.
 */
export function assertEconomicRewardState(ctx: GameContext, previous: Readonly<Record<string, number>>): void {
  const player = ctx.session.player!;
  const wallet = player.peek<{res: Record<string, number>}>('wallet');
  assertDependency('wallet', wallet);
  assertDependency('bag', player.peek('bag'), ctx.world.deps.data);
  for (const [attr, value] of Object.entries(wallet?.res ?? {})) {
    if (value !== (previous[attr] ?? 0) && Number(attr) !== RES_ATTR.exp && value > 0xffffffff)
      throw new WelfareStateError('奖励资源超出上限，请先使用部分资源后重试');
  }
}
type Dependency = 'wallet' | 'bag' | 'recharge';
function assertDependency(key: Dependency, raw: unknown, data?: GameData): void {
  if (raw === undefined) return;
  const fail = () => { throw new WelfareStateError(`福利相关${key}存档异常，请联系管理员修复`); };
  if (!object(raw)) return fail();
  if (key === 'wallet' && (!object(raw.res) || Object.values(raw.res).some(v => !integer(v)))) fail();
  if (key === 'bag') {
    if (!Array.isArray(raw.items) || !integer(raw.next_id) || raw.next_id < 1) return fail();
    const ids = new Set<number>();
    for (const item of raw.items) {
      if (!object(item) || !integer(item.id) || item.id < 1 || item.id >= raw.next_id || ids.has(item.id)
        || !integer(item.base_id) || item.base_id < 1 || !integer(item.num) || item.num < 1 || item.num > 0xffffffff) fail();
      ids.add(item.id);
      if (data?.record<{group?: number}>('item_data', 'get_data', item.base_id)?.group === 11)
        assertWeaponInstanceProgress(item);
    }
  }
  if (key === 'recharge') {
    for (const field of ['total_yuan', 'six_time', 'hundred_time', 'vip_ach_lev']) if (raw[field] !== undefined && !integer(raw[field])) fail();
    if (raw.is_reward_dfc !== undefined && raw.is_reward_dfc !== 0 && raw.is_reward_dfc !== 1) fail();
    if (raw.daily_date !== undefined && typeof raw.daily_date !== 'string') fail();
    for (const field of ['reward_his', 'gift_bought', 'task_taken', 'vip_gift_bought'])
      if (raw[field] !== undefined && (!Array.isArray(raw[field]) || raw[field].some((v: unknown) => !integer(v)))) fail();
    for (const field of ['privilege', 'privilege_bought', 'vip_cum'])
      if (raw[field] !== undefined && (!object(raw[field]) || Object.values(raw[field]).some(v => !integer(v)))) fail();
  }
}
/** Missing legacy fields remain valid; existing malformed claim evidence must never become defaults. */
export function assertWelfareSave(raw: unknown): void {
  if (raw === undefined) return;
  const fail = () => { throw new WelfareStateError('福利存档异常，请联系管理员修复'); };
  if (!object(raw)) return fail();
  // The shared welfare row also owns snap-up weekly quota evidence. Apply the
  // existing domain rule on every save, not just requests and week rollover.
  try { assertSnapupSave(raw); } catch { return fail(); }
  for (const key of ['contDays', 'accDays']) if (raw[key] !== undefined && !integer(raw[key])) fail();
  for (const key of ['contAwardGot', 'accAwardGot', 'crgAwardGot', 'premiumGot', 'fundPurchased'])
    if (raw[key] !== undefined && (!Array.isArray(raw[key]) || raw[key].some((v: unknown) => !integer(v)))) fail();
  for (const key of ['giftBought', 'growGiftBought'])
    if (raw[key] !== undefined && (!object(raw[key]) || Object.values(raw[key]).some(v => !integer(v)))) fail();
  for (const key of ['lastSignDay', 'dailyKey', 'signChargeDay', 'cycleKey'])
    if (raw[key] !== undefined && typeof raw[key] !== 'string') fail();
  if (raw.chargeDays !== undefined && (!Array.isArray(raw.chargeDays) || raw.chargeDays.some((v: unknown) => typeof v !== 'string'))) fail();
  if (raw.cards !== undefined && (!Array.isArray(raw.cards) || raw.cards.some((v: unknown) => !object(v)
    || !integer(v.cardId) || v.cardId === 0 || !integer(v.expire) || !integer(v.charge) || !integer(v.buyTimes)
    || v.isAward !== 0 && v.isAward !== 1 || v.chargeExpire !== undefined && !integer(v.chargeExpire)))) fail();
  if (raw.funds !== undefined && (!object(raw.funds) || Object.values(raw.funds).some(v => !object(v)
    || v.isReach !== 0 && v.isReach !== 1 || v.isReward !== 0 && v.isReward !== 1))) fail();
  if (raw.premiumFunds !== undefined && (!object(raw.premiumFunds) || Object.values(raw.premiumFunds).some(v => !object(v) || !integer(v.buyAt) || !integer(v.term)))) fail();
  if (raw.giftPeriodKeys !== undefined && (!object(raw.giftPeriodKeys) || Object.values(raw.giftPeriodKeys).some(v => typeof v !== 'string'))) fail();
}
/** Inspect SQL independently of a legitimate pending view, before defaults or reward mutations. */
export function assertWelfareState(ctx: GameContext, dependencies: readonly Dependency[] = []): void {
  const p = ctx.session.player!, repo = ctx.world.deps.repo;
  // Register before reading SQL: even a refused login/query must not leave a
  // healthy pending copy able to overwrite malformed evidence on a later tick,
  // disconnect, unrelated transaction or detached-player save.
  // The callback retains no player/session and preserves supported legacy fields.
  repo.setModuleValidator('welfare', assertWelfareSave);
  const durable = repo.loadModule<unknown>(p.rid, 'welfare', undefined);
  if (durable === undefined && repo.listModules(p.rid).includes('welfare')) throw new WelfareStateError('福利持久存档无法读取，请联系管理员修复');
  assertWelfareSave(durable);
  assertWelfareSave(p.read('welfare'));
  assertEconomicState(ctx, dependencies);
}
/** Independent economic-module checks shared by welfare and recharge entry points. */
export function assertEconomicState(ctx: GameContext, dependencies: readonly Dependency[]): void {
  const p = ctx.session.player!, repo = ctx.world.deps.repo, data = ctx.world.deps.data;
  for (const key of new Set(dependencies)) {
    // Keep the exact existing dependency schema on every later save path.
    // Register before reading: a rejected query/login must still protect SQL
    // from healthy pending on timer, disconnect and cross-domain commits.
    // Capture immutable configuration and the key, never a player or session.
    // Every registration retains native weapon evidence checks on bag writes.
    repo.setModuleValidator(key, value => assertDependency(key, value, data));
    const durable = repo.loadModule<unknown>(p.rid, key, undefined);
    if (durable === undefined && repo.listModules(p.rid).includes(key)) throw new WelfareStateError(`福利相关${key}持久存档无法读取`);
    assertDependency(key, durable, data);
    assertDependency(key, p.read(key), data);
  }
}

/** Read actual inventory evidence before achievement defaults or role binding. */
export function assertBagProgressState(player: Player, data: GameData): void {
  player.readValidated('bag', value => assertDependency('bag', value, data));
}
