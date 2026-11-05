import type { GameData } from '../../data/configLoader.ts';

export interface MingzhaoQuotaLimits { fightTimes: number; buyTimes: number }
type QuotaSave = { dayKey?: string; fightTimes?: number; buyTimes?: number };
function fail(): never { throw Error('冥沼次数存档异常，请联系管理员修复'); }
const limitsByRepo = new WeakMap<object, MingzhaoQuotaLimits>();

/** Keep module-only readers compatible, then retain the actual world's configured limits. */
export function mingzhaoQuotaLimitsFor(repo: object, limits?: MingzhaoQuotaLimits): MingzhaoQuotaLimits | undefined {
  if (limits) limitsByRepo.set(repo, { ...limits });
  return limitsByRepo.get(repo);
}

export function mingzhaoQuotaLimits(data: GameData): MingzhaoQuotaLimits {
  const config = data.sheet<any>('dungeon_rune_data', 'baseCfg');
  const read = (key: string, fallback: number): number => {
    const raw = config[key], n = raw === undefined ? fallback : Number(typeof raw === 'object' && raw !== null ? raw.val : raw);
    if (!Number.isSafeInteger(n) || n < 0 || n > 255) throw Error('冥沼次数配置异常');
    return n;
  };
  const limits = { fightTimes: read('fight_times', 2), buyTimes: read('buy_times', 3) };
  if (limits.fightTimes + limits.buyTimes > 255) throw Error('冥沼次数配置异常');
  return limits;
}

/** Native11150/11153 use uint8; -1 is the original uninitialized sentinel. */
export function assertMingzhaoQuotaSave(raw: unknown, previous?: unknown, limits?: MingzhaoQuotaLimits): void {
  for (const value of [raw, previous]) {
    if (value === undefined) continue;
    if (!value || typeof value !== 'object' || Array.isArray(value)) return fail();
    const save = value as QuotaSave;
    for (const key of ['fightTimes', 'buyTimes'] as const) {
      const n = save[key], maximum = limits ? key === 'buyTimes' ? limits.buyTimes : limits.fightTimes + limits.buyTimes : 255;
      if (n !== undefined && (typeof n !== 'number' || !Number.isSafeInteger(n) || n < -1 || n > maximum)) fail();
    }
    const day = save.dayKey;
    if (day !== undefined && day !== '') {
      if (typeof day !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(day)) return fail();
      const date = new Date(day + 'T00:00:00Z');
      if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== day) fail();
    }
  }
  const before = previous as QuotaSave | undefined, after = raw as QuotaSave | undefined;
  const oldDay = before?.dayKey ?? '', newDay = after?.dayKey ?? '';
  if (newDay < oldDay) fail();
  if (oldDay && oldDay === newDay) {
    // Purchases move one credit from buyTimes to fightTimes; victories only consume it.
    if (before?.buyTimes !== undefined && before.buyTimes >= 0
      && (after?.buyTimes === undefined || after.buyTimes < 0 || after.buyTimes > before.buyTimes)) fail();
    if (before?.fightTimes !== undefined && before.fightTimes >= 0
      && (after?.fightTimes === undefined || after.fightTimes < 0)) fail();
    if ([before?.fightTimes, before?.buyTimes, after?.fightTimes, after?.buyTimes]
      .every(n => typeof n === 'number' && n >= 0)
      && after!.fightTimes! + after!.buyTimes! > before!.fightTimes! + before!.buyTimes!) fail();
  }
}
