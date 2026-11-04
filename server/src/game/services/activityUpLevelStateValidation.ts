import type {Player} from '../player.ts';

function fail(): never { throw Error('冲级有礼存档异常，请联系管理员修复'); }
/** Upgrade rewards are permanent even when the display window changes. */
export function assertUpLevelActivitySave(raw: unknown, previous?: unknown): void {
  for (const value of [raw, previous]) {
    if (value === undefined) continue;
    if (!value || typeof value !== 'object' || Array.isArray(value)) return fail();
    const history = (value as Record<string, unknown>).up_level;
    if (history !== undefined && (!Array.isArray(history) || history.some(id => typeof id !== 'number' || !Number.isSafeInteger(id) || id < 1 || id > 0x7fffffff))) fail();
  }
  const before = (previous as {up_level?: number[]} | undefined)?.up_level;
  const after = (raw as {up_level?: number[]} | undefined)?.up_level;
  if (before?.some(id => !after?.includes(id))) fail();
}

export function assertUpLevelAuthority(player: Player): void {
  const durable = player.repo.loadModule<unknown>(player.rid, 'activity', undefined);
  if (durable === undefined && player.repo.listModules(player.rid).includes('activity')) fail();
  assertUpLevelActivitySave(durable);
  assertUpLevelActivitySave(player.read('activity'), durable);
}
