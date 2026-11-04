import type {Player} from '../player.ts';

type Weekend = {date: string; ids: number[]};
function fail(): never { throw Error('周末礼包存档异常，请联系管理员修复'); }
function day(value: unknown): value is string {
  if (value === '') return true;
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const stamp = Date.parse(value + 'T00:00:00Z');
  return Number.isFinite(stamp) && new Date(stamp).toISOString().slice(0,10) === value;
}
/** A later day may reset claims; the same day's durable claims must survive. */
export function assertWeekendActivitySave(raw: unknown, previous?: unknown): void {
  for (const value of [raw, previous]) {
    if (value === undefined) continue;
    if (!value || typeof value !== 'object' || Array.isArray(value)) return fail();
    const weekend = (value as {weekend?: Weekend}).weekend;
    if (weekend !== undefined && (!weekend || typeof weekend !== 'object' || Array.isArray(weekend)
      || !day(weekend.date) || !Array.isArray(weekend.ids)
      || !weekend.ids.every(id => typeof id === 'number' && Number.isInteger(id) && id >= 1 && id <= 3))) fail();
  }
  const before = (previous as {weekend?: Weekend} | undefined)?.weekend;
  if (!before) return;
  const after = (raw as {weekend?: Weekend} | undefined)?.weekend;
  if (!after || after.date < before.date || (after.date === before.date && before.ids.some(id=>!after.ids.includes(id)))) fail();
}

export function assertWeekendAuthority(player: Player): void {
  const durable = player.repo.loadModule<unknown>(player.rid,'activity',undefined);
  if (durable === undefined && player.repo.listModules(player.rid).includes('activity')) fail();
  assertWeekendActivitySave(durable);
  assertWeekendActivitySave(player.read('activity'),durable);
}
