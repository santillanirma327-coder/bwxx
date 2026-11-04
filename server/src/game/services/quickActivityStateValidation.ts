import type {Player} from '../player.ts';

type Progress = {start?: number; times?: number; claimed?: number[]};
function fail(): never { throw Error('速战活动存档异常，请联系管理员修复'); }
function count(value: unknown, minimum = 0): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= minimum && value <= 0x7fffffff;
}
/** Only a later season may reset its own progress; retain safe optional legacy fields. */
export function assertQuickActivitySave(raw: unknown, previous?: unknown): void {
  for (const value of [raw,previous]) {
    if (value === undefined) continue;
    if (!value || typeof value !== 'object' || Array.isArray(value)) return fail();
    const save = value as Progress;
    if ((save.start !== undefined && !count(save.start)) || (save.times !== undefined && !count(save.times))
      || (save.claimed !== undefined && (!Array.isArray(save.claimed) || !save.claimed.every(id=>count(id,1))))) fail();
  }
  if (previous === undefined) return;
  const before = previous as Progress, after = raw as Progress | undefined;
  if ((after?.start ?? 0) < (before.start ?? 0)) return fail();
  if ((after?.start ?? 0) === (before.start ?? 0)
    && ((after?.times ?? 0) < (before.times ?? 0) || before.claimed?.some(id=>!after?.claimed?.includes(id)))) fail();
}

export function assertQuickActivityState(player: Player): void {
  player.repo.setModuleValidator('quickActivity',assertQuickActivitySave);
  const durable = player.repo.loadModule<unknown>(player.rid,'quickActivity',undefined);
  if (durable === undefined && player.repo.listModules(player.rid).includes('quickActivity')) fail();
  assertQuickActivitySave(durable);
  assertQuickActivitySave(player.read('quickActivity'),durable);
}
