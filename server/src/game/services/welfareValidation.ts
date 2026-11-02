import type { GameContext } from '../types.ts';
const object = (v: unknown): v is Record<string, any> => !!v && typeof v === 'object' && !Array.isArray(v);
const integer = (v: unknown) => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;
export class WelfareStateError extends Error {}
/** Missing legacy fields remain valid; existing malformed claim evidence must never become defaults. */
export function assertWelfareSave(raw: unknown): void {
  if (raw === undefined) return;
  const fail = () => { throw new WelfareStateError('福利存档异常，请联系管理员修复'); };
  if (!object(raw)) return fail();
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
export function assertWelfareState(ctx: GameContext): void {
  const p = ctx.session.player!, repo = ctx.world.deps.repo;
  const durable = repo.loadModule<unknown>(p.rid, 'welfare', undefined);
  if (durable === undefined && repo.listModules(p.rid).includes('welfare')) throw new WelfareStateError('福利持久存档无法读取，请联系管理员修复');
  assertWelfareSave(durable);
  assertWelfareSave(p.read('welfare'));
}
