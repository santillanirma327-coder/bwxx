import type {Player} from '../player.ts';

function fail(): never { throw Error('累计消费存档异常，请联系管理员修复'); }
function object(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}
function count(value: unknown, minimum = 0): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= minimum && value <= 0x7fffffff;
}
/** Consumption has no reset marker: durable totals and claimed tiers cannot disappear. */
export function assertConsumeActivitySave(raw: unknown, previous?: unknown): void {
  for (const value of [raw, previous]) {
    if (value === undefined) continue;
    if (!object(value)) return fail();
    const consume = value.consume;
    if (consume === undefined) continue;
    if (!object(consume) || !count(consume.total) || !Array.isArray(consume.claimed) || !consume.claimed.every(id => count(id, 1))) fail();
  }
  const before = (previous as {consume?: {total: number; claimed: number[]}} | undefined)?.consume;
  if (!before) return;
  const after = (raw as {consume?: {total: number; claimed: number[]}} | undefined)?.consume;
  if ((after?.total ?? 0) < before.total || before.claimed.some(id => !after?.claimed.includes(id))) fail();
}

/** Inspect SQL independently, then reject stale pending state before adding any new spend. */
export function assertConsumeAuthority(player: Player): void {
  const durable = player.repo.loadModule<unknown>(player.rid, 'activity', undefined);
  if (durable === undefined && player.repo.listModules(player.rid).includes('activity')) fail();
  assertConsumeActivitySave(player.read('activity'), durable);
}
