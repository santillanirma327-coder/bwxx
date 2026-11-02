import type { GameContext } from '../types.ts';
import type { GameData } from '../../data/configLoader.ts';
const DAY = 86400;
type Row = Record<string, unknown>;
const object = (v: unknown): v is Record<string, any> => !!v && typeof v === 'object' && !Array.isArray(v);
export function snapupWeekStart(now: number): number {
  const day = Math.floor((now + 28800) / DAY), weekday = (new Date(day * DAY * 1000).getUTCDay() + 6) % 7;
  return (day - weekday) * DAY - 28800;
}
/** Matches NetMgr.getTheServerDay and the client's last matching band/level filter. */
export function snapupOfferRows(data: GameData, level: number, opened: number, now: number): Row[] {
  if (!Number.isSafeInteger(opened) || opened <= 0) return [];
  const day = Math.floor((now - opened) / DAY) + 1;
  const band = data.records<Row>('activity_gift_snap_up_data', '1')
    .filter(r => Number(r.activity_id) === 5 && day >= Number(r.lower) && day <= Number(r.upper)).at(-1);
  if (!band) return [];
  const ids = String(band.gift_id_list ?? '').split(',').map(Number);
  const rows = ids.map(id => data.record<Row>('activity_gift_snap_up_data', '2', id));
  if (ids.some(id => !Number.isSafeInteger(id) || id <= 0) || rows.some(r => !r
    || !Number.isSafeInteger(r.gift_id) || Number(r.gift_id) <= 0 || !Number.isSafeInteger(r.price) || Number(r.price) <= 0
    || !Number.isSafeInteger(r.lev) || Number(r.lev) < 0 || !Number.isSafeInteger(r.purchase_time) || Number(r.purchase_time) <= 0)) throw Error('礼包抢购商品配置异常');
  return rows.filter((r): r is Row => !!r && level >= Number(r.lev));
}
export function assertSnapupSave(raw: unknown): void {
  if (raw === undefined) return;
  if (!object(raw) || raw.giftBought !== undefined && (!object(raw.giftBought)
    || Object.values(raw.giftBought).some(v => typeof v !== 'number' || !Number.isSafeInteger(v) || v < 0))
    || raw.snapupWeek !== undefined && (!Number.isSafeInteger(raw.snapupWeek) || raw.snapupWeek < 0 || snapupWeekStart(raw.snapupWeek) !== raw.snapupWeek))
    throw Error('礼包购买记录异常');
}
/** Retain the pending view while refusing unreadable existing SQL; no factories or dirty marks. */
export function readSnapupState(ctx: GameContext): Record<string, any> {
  const p = ctx.session.player!, repo = ctx.world.deps.repo, durable = repo.loadModule<unknown>(p.rid, 'welfare', undefined);
  if (durable === undefined && repo.listModules(p.rid).includes('welfare')) throw Error('礼包持久存档无法读取');
  assertSnapupSave(durable); const pending = p.read('welfare'); assertSnapupSave(pending); return pending ?? {};
}
export function snapupPanel(ctx: GameContext, activityId: number) {
  const empty = { activity_id: activityId, start_time: 0, end_time: 0, buy_list: [] as { shop_id: number; num: number }[] };
  if (activityId !== 5 || !ctx.session.player) return empty;
  const now = ctx.world.now(), start = snapupWeekStart(now), rows = snapupOfferRows(ctx.world.deps.data, ctx.session.player.lev, Number(ctx.world.deps.config.openTime), now);
  if (!rows.length) return empty;
  const save = readSnapupState(ctx);
  if (save.snapupWeek !== undefined && save.snapupWeek > start) return empty;
  return { activity_id: 5, start_time: start, end_time: start + 7 * DAY - 1,
    buy_list: rows.map(r => ({ shop_id: Number(r.gift_id), num: save.snapupWeek !== undefined && save.snapupWeek < start ? 0 : save.giftBought?.[String(r.gift_id)] ?? 0 })) };
}
/** Supply only this verified family; malformed offers never hide unrelated activities. */
export function snapupActivityEntries(ctx: GameContext) {
  try { const panel = snapupPanel(ctx, 5); return panel.end_time ? [{ activity_id: 5, start_time: panel.start_time, end_time: panel.end_time, close_time: 0, status: 1, entrance: 0 }] : []; }
  catch { return []; }
}
