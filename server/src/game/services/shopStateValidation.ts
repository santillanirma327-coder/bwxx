import type { Player } from '../player.ts';

type Row = Record<string, any>;
const object = (value: unknown): value is Row => !!value && typeof value === 'object' && !Array.isArray(value);
const integer = (value: unknown, min = 0, max = 0x7fffffff): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= min && value <= max;
const fail = (): never => { throw Error('商城存档异常，请联系管理员修复'); };

function dateKey(value: unknown): boolean {
  if (value === undefined || value === '') return true;
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(value + 'T00:00:00Z');
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function weekKey(value: unknown): boolean {
  if (value === undefined || value === '') return true;
  if (typeof value !== 'string' || !/^\d{4}-W\d{1,2}$/.test(value)) return false;
  const week = Number(value.slice(value.indexOf('W') + 1));
  return Number.isInteger(week) && week >= 0 && week <= 53;
}

function assertSave(raw: unknown): void {
  if (raw === undefined) return;
  if (!object(raw) || !dateKey(raw.day) || !weekKey(raw.week)) fail();
  if (raw.buy !== undefined) {
    if (!object(raw.buy)) fail();
    for (const [id, count] of Object.entries(raw.buy)) {
      if (!/^\d+$/.test(id) || Number(id) <= 0 || !object(count)
        || !integer(count.today) || !integer(count.total) || !integer(count.week)) fail();
    }
  }
  if (raw.market === undefined) return;
  if (!object(raw.market)) fail();
  for (const [type, state] of Object.entries(raw.market)) {
    if (!/^\d+$/.test(type) || Number(type) <= 0 || !object(state)
      || !integer(state.refresh_used) || !integer(state.free_used, 0, 1)
      || !integer(state.last_refresh_ts) || (state.next_free_refresh_ts !== undefined && !integer(state.next_free_refresh_ts))
      || !integer(state.seed) || (state.poolVersion !== undefined && !integer(state.poolVersion))) fail();
    if (!Array.isArray(state.list) || state.list.length > 6) fail();
    const positions = new Set<number>();
    for (const item of state.list) {
      if (!object(item) || !integer(item.pos, 0, 5) || positions.has(item.pos) || !integer(item.base_id, 1)
        || !integer(item.bind) || !integer(item.num, 1) || !integer(item.price, 1)
        || !integer(item.discount) || !integer(item.is_buy, 0, 1) || typeof item.lable !== 'string') fail();
      positions.add(item.pos);
    }
  }
}

export function assertShopSave(raw: unknown, previous?: unknown): void {
  assertSave(raw); assertSave(previous);
  const before = previous as Row | undefined, after = raw as Row | undefined;
  if (!before) return;
  if (before.poolVersion !== undefined
    && (after?.poolVersion === undefined || after.poolVersion < before.poolVersion)) fail();
  if ((after?.buy === undefined && before.buy !== undefined) || (after?.market === undefined && before.market !== undefined)) fail();
  for (const [id, old] of Object.entries(before.buy ?? {})) {
    const next = after?.buy?.[id];
    if (!next || next.total < old.total || (before.day === after?.day && next.today < old.today)
      || (before.week === after?.week && next.week < old.week)) fail();
  }
  for (const [type, old] of Object.entries(before.market ?? {})) {
    const next = after?.market?.[type];
    if (!next) fail();
    const poolReset = (old.poolVersion ?? 0) < (next.poolVersion ?? 0);
    if (old.poolVersion !== undefined && (next.poolVersion === undefined || next.poolVersion < old.poolVersion)) fail();
    if (!poolReset && next.list.length !== old.list.length) fail();
    const changed = next.list.some((item: Row) => {
      const prior = old.list.find((candidate: Row) => candidate.pos === item.pos);
      return !prior || ['base_id', 'bind', 'num', 'lable', 'price', 'discount'].some(key => prior[key] !== item[key]);
    });
    const refresh = next.refresh_used > old.refresh_used || next.free_used > old.free_used;
    if (!poolReset && changed && !refresh && before.day === after?.day) fail();
    if (before.day === after?.day && !poolReset
      && (next.refresh_used < old.refresh_used || next.free_used < old.free_used)) fail();
    if (!poolReset && !refresh
      && next.list.some((item: Row) => (old.list.find((prior: Row) => prior.pos === item.pos)?.is_buy ?? 0) > item.is_buy)) fail();
  }
}

/** Validate the real SQL row and the pending cache before any mall read can normalize it. */
export function assertShopState(player: Player): void {
  player.repo.setModuleValidator('shop', assertShopSave);
  const durable = player.repo.loadModule<unknown>(player.rid, 'shop', undefined);
  if (durable === undefined && player.repo.listModules(player.rid).includes('shop')) fail();
  assertShopSave(durable);
  assertShopSave(player.read('shop'), durable);
}
